/* Voice chat (WebRTC) — split from index.html v12.9. Load order matters: see index.html. */
"use strict";
var voiceOn = false, micOn = true, speakerOn = true, localStream = null, voicePeers = {}, voiceSignalUnsub = null;
var speakingNow = {}, analysers = {}, handledSignals = {}, voiceByeAt = {};
var ICE_SERVERS = [
  { urls: "stun:stun.relay.metered.ca:80" },
  { urls: "turn:global.relay.metered.ca:80", username: "0d6807a2baa5f6866d6aa722", credential: "xU9nd8/evwXIjw7I" },
  { urls: "turn:global.relay.metered.ca:80?transport=tcp", username: "0d6807a2baa5f6866d6aa722", credential: "xU9nd8/evwXIjw7I" },
  { urls: "turn:global.relay.metered.ca:443", username: "0d6807a2baa5f6866d6aa722", credential: "xU9nd8/evwXIjw7I" },
  { urls: "turns:global.relay.metered.ca:443?transport=tcp", username: "0d6807a2baa5f6866d6aa722", credential: "xU9nd8/evwXIjw7I" },
  { urls: "stun:stun1.l.google.com:19302" },
      ];
function voiceSignalRef() {
  return db.collection("rooms").doc(roomCode).collection("voice");
}
function sigData(obj) {
  // Safari: RTCSessionDescription/RTCIceCandidate attributes live on the
  // prototype; explicit toJSON() is the only reliable serialization.
  try { return JSON.stringify(obj && obj.toJSON ? obj.toJSON() : obj); }
  catch (e) { return JSON.stringify(obj); }
}
function sendSignal(to, type, data) {
  if (!roomCode || botMode || spectating) return;
  voiceSignalRef().add({ from: me.id, to: to, type: type, data: data, createdAt: serverNow() })
    .catch(function () {});
}
function renderVoice() {
  ["lobby", "game"].forEach(function (where) {
    var micBtn = $("mic-btn-" + where);
    var spkBtn = $("speaker-btn-" + where);
    var statusEl = $("voice-status-" + where);
    if (!micBtn) return;
    micBtn.classList.remove("hidden"); micBtn.style.display = "block"; micBtn.style.visibility = "visible";
    if (spkBtn) { spkBtn.classList.remove("hidden"); spkBtn.style.display = "block"; }
    micBtn.textContent = !voiceOn ? "🎤 Join Mic" : !localStream ? "🎤 Enable Mic" : !micStreamLive(localStream) ? "🎤 Retry Mic" : (micOn ? "🎤 Mic ON" : "🔇 Mic OFF");
    micBtn.classList.toggle("off", voiceOn && !micOn);
    spkBtn.textContent = speakerOn ? "🔊 Speaker On" : "🔈 Speaker OFF";
    spkBtn.classList.toggle("off", !speakerOn);
    if (!statusEl) return;
    if (!room || botMode) { statusEl.innerHTML = ""; statusEl._vh = ""; return; }
    var inVoice = (room.players || []).filter(function (p) {
      if (p.id === me.id) return voiceOn;
      var found = allPlayers.find(function (x) { return x.id === p.id; });
      return found && found.online && found.voice === roomCode;
    });
    if (!inVoice.length) {
      statusEl.innerHTML = '<div class="empty">No one is in voice yet</div>'; statusEl._vh = "";
      return;
    }
    var _vh = '<div class="voice-people">' + inVoice.map(function (p) {
      var speaking = speakingNow[p.id];
      var conn = "";
      if (p.id !== me.id && voicePeers[p.id]) {
        var st = voicePeers[p.id].pc.connectionState;
        conn = st === "connected" ? " ✅" : " ⏳";
      }
      return '<span class="voice-chip' + (speaking ? " speaking" : "") + '">' +
        (speaking ? "🗣️ " : "🎙️ ") + esc(p.name) + (p.id === me.id ? " (you)" : "") + conn + "</span>";
    }).join("") + "</div>";
    if (statusEl._vh !== _vh) { statusEl._vh = _vh; statusEl.innerHTML = _vh; } // no DOM rebuild when unchanged
  });
}
function toggleMic() {
  // Listen-only mode (mic denied / iOS gate) must be able to retry the mic.
  if (!voiceOn || !localStream) { startVoice(true); return; }
  if (!micStreamLive(localStream)) { recoverMic(); return; } // dead/muted track: retry, do not just toggle it
  micOn = !micOn;
  localStream.getAudioTracks().forEach(function (t) { t.enabled = micOn; });
  toast(micOn ? "🎤 Microphone on" : "🔇 Microphone off");
  renderVoice();
}
function toggleSpeaker() {
  speakerOn = !speakerOn;
  document.querySelectorAll("audio[id^='voice-audio-']").forEach(function (a) {
    a.muted = !speakerOn;
  });
  [window.thullaAudioEl, window.ammiAudioEl].forEach(function (a) { if (a) a.muted = !speakerOn; });
  if (typeof thullaAudioEl !== "undefined" && thullaAudioEl) thullaAudioEl.muted = !speakerOn;
  if (typeof ammiAudioEl !== "undefined" && ammiAudioEl) ammiAudioEl.muted = !speakerOn;
  toast(speakerOn ? "🔊 Speaker On" : "🔈 Speaker off");
  renderVoice();
}
function watchSpeaking(pid, stream) {
  // iOS Safari: feeding ANY WebRTC stream (own mic OR remote) into WebAudio
  // can silence/route that audio (one-way voice). Speaking-chip is cosmetic;
  // skip the analyser entirely on iOS.
  if (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return;
  try {
    var ctx = ensureAudio(); if (!ctx) return;
    var oldA = analysers[pid];
    if (oldA && oldA._src) { try { oldA._src.disconnect(); } catch (e) {} }
    var src = ctx.createMediaStreamSource(stream);
    var analyser = ctx.createAnalyser(); analyser.fftSize = 512; analyser._src = src;
    src.connect(analyser);
    analysers[pid] = analyser;
  } catch (e) {}
}
setInterval(function () {
  if (!voiceOn) return;
  // Self-heal a silent sender (iPad one-way voice: peer ✅ connected and
  // they hear us, but our mic track is missing/disabled/recvonly, so they
  // hear nothing). Verify every peer actually sends the live mic track.
  if (localStream && micStreamLive(localStream)) {
    var myTrack = localStream.getAudioTracks()[0];
    if (myTrack) myTrack.enabled = micOn;
    Object.keys(voicePeers).forEach(function (pid) {
      var entry = voicePeers[pid];
      if (!entry || !entry.pc || entry.pc.connectionState === "closed") return;
      var sender = null, recvonly = false, healthy = false;
      try {
        entry.pc.getTransceivers().forEach(function (tr) {
          if (tr.receiver && tr.receiver.track && tr.receiver.track.kind === "audio") {
            if ((tr.direction === "sendrecv" || tr.direction === "sendonly") &&
                tr.sender && tr.sender.track === myTrack) healthy = true;
            if (tr.direction === "recvonly" || tr.direction === "inactive") recvonly = true;
            if (tr.sender && tr.sender.track && tr.sender.track.kind === "audio") sender = tr.sender;
          }
        });
      } catch (e) {}
      if (healthy) return; // a leftover inactive m-line must not rebuild a healthy peer
      if (recvonly && entry.pc.connectionState === "connected") {
        // recvonly/inactive direction only changes with renegotiation, which
        // replaceTrack+direction alone never triggers: rebuild the peer.
        closeVoicePeer(pid);
        if (me.id < pid) connectToPeer(pid); else sendSignal(pid, "reoffer", "");
        return;
      }
      if (sender && sender.replaceTrack) {
        sender.replaceTrack(myTrack).then(function () {
          try { entry.pc.getTransceivers().forEach(function (tr) {
            if (tr.sender === sender && (tr.direction === "recvonly" || tr.direction === "inactive"))
              tr.direction = "sendrecv";
          }); } catch (e) {}
        }).catch(function () {
          if (voicePeers[pid] !== entry) return;
          closeVoicePeer(pid);
          if (me.id < pid) connectToPeer(pid); else sendSignal(pid, "reoffer", "");
        });
      } else if (entry.pc.connectionState === "connected") {
        // Connected but sending nothing: rebuild this peer with the mic.
        closeVoicePeer(pid);
        if (me.id < pid) connectToPeer(pid); else sendSignal(pid, "reoffer", "");
      }
    });
  }
  // Remote audio element paused by autoplay policy: retry (cheap, 8s).
  if (speakerOn) document.querySelectorAll("audio[id^='voice-audio-']").forEach(function (a) {
    if (a.paused && a.srcObject) a.play().catch(function () {});
  });
  // Lost offer/reoffer retry: unconnected peer older than 8s gets a fresh
  // offer (initiator) or reoffer request (non-initiator), throttled.
  Object.keys(voicePeers).forEach(function (pid) {
    var entry = voicePeers[pid];
    if (!entry || !entry.pc) return;
    var st = entry.pc.connectionState;
    if (st === "connected" || st === "closed" || st === "failed") return;
    if (Date.now() - entry.createdAt < 8000) return;
    if (Date.now() - (entry.lastRetryAt || 0) < 16000) return;
    entry.lastRetryAt = Date.now();
    if (me.id < pid) { closeVoicePeer(pid); connectToPeer(pid); }
    else sendSignal(pid, "reoffer", "");
  });
  connectVoicePeers();
}, 8000);
setInterval(function () {
  var changed = false;
  Object.keys(analysers).forEach(function (pid) {
    var data = new Uint8Array(analysers[pid].frequencyBinCount);
    analysers[pid].getByteTimeDomainData(data);
    var sum = 0;
    for (var i = 0; i < data.length; i++) { var v = (data[i] - 128) / 128; sum += v * v; }
    var level = Math.sqrt(sum / data.length);
    var isSpeaking = level > 0.04 && (pid !== me.id || micOn);
    if (!!speakingNow[pid] !== isSpeaking) { speakingNow[pid] = isSpeaking; changed = true; }
  });
  if (changed && voiceOn) renderVoice();
}, 500);
/* iOS Safari autoplay: a remote <audio> element created inside ontrack
   (no user gesture) is blocked from playing. Pool elements are created and
   play()-unlocked inside the sound-gate tap, then reused for remote peers. */
var SILENT_WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
window._voiceAudioPool = window._voiceAudioPool || [];
function unlockVoiceAudioPool() {
  for (var i = window._voiceAudioPool.length; i < 7; i++) {
    var a = document.createElement("audio");
    a.autoplay = true; a.playsInline = true;
    a.setAttribute("playsinline", ""); a.setAttribute("webkit-playsinline", "");
    a.style.display = "none"; a.src = SILENT_WAV;
    document.body.appendChild(a);
    window._voiceAudioPool.push(a);
    (function (el) {
      var pr; try { pr = el.play(); } catch (e) { pr = null; }
      if (pr && pr.then) pr.then(function () { try { el.pause(); el.removeAttribute("src"); el.load(); } catch (e) {} }).catch(function () {});
    })(a);
  }
}
window.unlockVoiceAudioPool = unlockVoiceAudioPool;
function takeVoiceAudio(pid) {
  var a = document.getElementById("voice-audio-" + pid);
  if (a) return a;
  a = window._voiceAudioPool.pop() || document.createElement("audio");
  a.id = "voice-audio-" + pid; a.autoplay = true; a.playsInline = true;
  a.setAttribute("playsinline", ""); a.setAttribute("webkit-playsinline", "");
  a.style.display = "none"; a.volume = 1;
  if (!document.body.contains(a)) document.body.appendChild(a);
  return a;
}
function closeVoicePeer(pid) {
  var entry = voicePeers[pid];
  if (entry) {
    entry.playGen = (entry.playGen || 0) + 1;
    (entry.playTimers || []).forEach(function (t) { clearTimeout(t); });
    entry.playTimers = [];
    try { entry.pc.close(); } catch (e) {}
    delete voicePeers[pid];
  }
  delete analysers[pid]; delete speakingNow[pid];
  var a = document.getElementById("voice-audio-" + pid);
  if (a) { // return the gesture-unlocked element to the pool for reuse
    try { a.pause(); a.srcObject = null; } catch (e) {}
    a.removeAttribute("id");
    if (window._voiceAudioPool.length < 7) window._voiceAudioPool.push(a); else a.remove();
  }
}
function makePeer(pid) {
  if (voicePeers[pid]) return voicePeers[pid];
  var pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  var entry = { pc: pc, pendingIce: [], remoteSet: false, createdAt: Date.now(), playGen: 0, playTimers: [] };
  voicePeers[pid] = entry;
  if (localStream) localStream.getTracks().forEach(function (t) { pc.addTrack(t, localStream); }); else { try { pc.addTransceiver("audio", { direction: "recvonly" }); } catch (e) {} }
  pc.onicecandidate = function (e) {
    if (e.candidate) sendSignal(pid, "ice", sigData(e.candidate));
  };
  pc.ontrack = function (e) {
    window._remoteAudio = true; renderVoice();
    var audio = takeVoiceAudio(pid);
    var stream = (e.streams && e.streams[0]) || (e.track ? new MediaStream([e.track]) : null);
    if (stream && audio.srcObject !== stream) audio.srcObject = stream;
    audio.muted = !speakerOn; audio.volume = 1;
    if (stream) watchSpeaking(pid, stream);
    if (e.track) e.track.onunmute = function () { tryPlayLater(); };
    function tryPlayLater() { setTimeout(function () {
      if (voiceOn && speakerOn && audio.paused && audio.srcObject) audio.play().catch(function () {});
    }, 300); }
    resumeSfxAfterVoice();
    var gen = ++entry.playGen;
    (entry.playTimers || []).forEach(function (t) { clearTimeout(t); });
    entry.playTimers = [];
    var tryPlay = function () {
      if (!voiceOn || voicePeers[pid] !== entry || entry.playGen !== gen) return; // stale peer/generation
      if (!document.body.contains(audio)) document.body.appendChild(audio);
      audio.muted = !speakerOn;
      var pr; try { pr = audio.play(); } catch (err) { pr = Promise.reject(err); }
      if (pr && pr.catch) pr.catch(function (err) {
        window._playError = err && err.name;
        if (Date.now() - (window._voicePlayToastAt||0) > 15000) {
          window._voicePlayToastAt = Date.now();
          toast("🔊 Tap the screen once to hear voice");
        }
        entry.playTimers.push(setTimeout(function(){
          if (voiceOn && voicePeers[pid] === entry && entry.playGen === gen) audio.play().catch(function(){});
        }, 1000));
      });
    };
    tryPlay();
    entry.playTimers.push(setTimeout(tryPlay, 800));
    entry.playTimers.push(setTimeout(tryPlay, 2000));
  };
  pc.onconnectionstatechange = function () {
    if (pc.connectionState === "disconnected") { if (!entry.disconnectedAt) entry.disconnectedAt = Date.now(); }
    else if (pc.connectionState === "connected") entry.disconnectedAt = 0;
    if (pc.connectionState === "failed" && Date.now() - (window._voiceErrAt||0) > 15000) {
      window._voiceErrAt = Date.now(); toast("🎤 Voice connection problem — retrying…");
    }
    if (pc.connectionState === "failed" && me.id < pid) {
      pc.createOffer({ iceRestart: true }).then(function (offer) {
        return pc.setLocalDescription(offer);
      }).then(function () {
        if (voicePeers[pid] && voicePeers[pid].pc === pc) sendSignal(pid, "offer", sigData(pc.localDescription));
      }).catch(function () {});
    }
    renderVoice();
  };
  return entry;
}
function connectToPeer(pid) {
  if (!voiceOn || pid === me.id) return;
  if (voicePeers[pid]) {
    var st = voicePeers[pid].pc.connectionState;
    var stuck = st !== "connected" && st !== "disconnected" && Date.now() - voicePeers[pid].createdAt > 60000;
    var discLong = st === "disconnected" && voicePeers[pid].disconnectedAt && Date.now() - voicePeers[pid].disconnectedAt > 20000;
    if (st === "failed" || st === "closed" || discLong || stuck) {
      closeVoicePeer(pid);
      if (!(me.id < pid)) sendSignal(pid, "reoffer", ""); // ask initiator for a fresh offer
    } else return;
  }
  var entry = makePeer(pid);
  if (me.id < pid) { // deterministic initiator avoids offer glare
    entry.pc.createOffer().then(function (offer) {
      return entry.pc.setLocalDescription(offer);
    }).then(function () {
      if (voicePeers[pid] === entry) sendSignal(pid, "offer", sigData(entry.pc.localDescription));
    }).catch(function () {});
  }
}
function connectVoicePeers() {
  if (!voiceOn || !room) return;
  Object.keys(voicePeers).forEach(function (pid) {
    var found = allPlayers.find(function (x) { return x.id === pid; });
    var member = (room.players || []).some(function (x) { return x.id === pid; });
    // Presence flap (heartbeat delay) must not cancel a live voice peer:
    // only close when they actually left the room. Failed/disconnected-long
    // peers are rebuilt in connectToPeer.
    if (!member) closeVoicePeer(pid);
    else if (found && found.online && found.voice !== roomCode &&
        voicePeers[pid] && voicePeers[pid].pc.connectionState !== "connected")
      closeVoicePeer(pid); // zombie entry for a member who left voice
  });
  (room.players || []).forEach(function (p) {
    if (p.id === me.id) return;
    var found = allPlayers.find(function (x) { return x.id === p.id; });
    if (found && found.online && found.voice === roomCode) connectToPeer(p.id);
  });
  renderVoice();
}
function handleSignal(sig) {
  try { return handleSignalInner(sig); } catch (e) { if (Date.now() - (window._voiceErrAt||0) > 15000) { window._voiceErrAt = Date.now(); toast("🎤 Voice signal error — retrying…"); } return true; }
}
function handleSignalInner(sig) {
  if (!voiceOn || !roomCode || botMode || spectating) return false;
  var pid = sig.from;
  if (!pid || pid === me.id) return true;
  if (sig.type === "bye") {
    voiceByeAt[pid] = Math.max(voiceByeAt[pid] || 0, tsMs(sig.createdAt) || serverNow());
    closeVoicePeer(pid); renderVoice(); return true;
  }
  if ((voiceByeAt[pid] || 0) >= tsMs(sig.createdAt) && tsMs(sig.createdAt)) return true; // trailing signal from old session
  if (room && !(room.players || []).some(function (p) { return p.id === pid; })) return false; // join race: keep doc, retry via poll
  if (sig.type === "reoffer") {
    if (me.id < pid) { closeVoicePeer(pid); connectToPeer(pid); }
    return true;
  }
  if ((sig.type === "ice" || sig.type === "answer") && !voicePeers[pid]) return true; // never zombie-create
  var entry = makePeer(pid);
  if (sig.type === "offer") {
    var _offerDesc = new RTCSessionDescription(JSON.parse(sig.data));
    var _pre = (entry.pc.signalingState !== "stable" && entry.pc.setLocalDescription)
      ? entry.pc.setLocalDescription({ type: "rollback" }).catch(function () {})
      : Promise.resolve();
    _pre.then(function () { return entry.pc.setRemoteDescription(_offerDesc); })
      .then(function () {
        entry.remoteSet = true;
        entry.pendingIce.forEach(function (c) { entry.pc.addIceCandidate(c).catch(function () {}); });
        entry.pendingIce = [];
        return entry.pc.createAnswer();
      }).then(function (answer) {
        return entry.pc.setLocalDescription(answer);
      }).then(function () {
        if (voicePeers[pid] === entry) sendSignal(pid, "answer", sigData(entry.pc.localDescription));
      }).catch(function () {
        // e.g. Safari rollback unsupported -> setRemoteDescription(offer)
        // failed and the signal doc is already deleted: rebuild + reoffer.
        if (voicePeers[pid] !== entry || !voiceOn) return;
        closeVoicePeer(pid);
        if (me.id < pid) connectToPeer(pid); else sendSignal(pid, "reoffer", "");
      });
  } else if (sig.type === "answer") {
    entry.pc.setRemoteDescription(new RTCSessionDescription(JSON.parse(sig.data)))
      .then(function () {
        entry.remoteSet = true;
        entry.pendingIce.forEach(function (c) { entry.pc.addIceCandidate(c).catch(function () {}); });
        entry.pendingIce = [];
      }).catch(function () {
        if (voicePeers[pid] !== entry || !voiceOn) return;
        closeVoicePeer(pid);
        if (me.id < pid) connectToPeer(pid); else sendSignal(pid, "reoffer", "");
      });
  } else if (sig.type === "ice") {
    var cand = new RTCIceCandidate(JSON.parse(sig.data));
    if (entry.remoteSet) entry.pc.addIceCandidate(cand).catch(function () {});
    else entry.pendingIce.push(cand);
  }
  return true;
}
var voiceStarting = false, voiceAttempt = 0;
/* Single shared mic request: the iOS sound gate (askMic) and startVoice()
   must never run two getUserMedia calls at once — on iPadOS the second
   request can mute/end the first stream, so peers get a silent track.
   Both paths go through getMic(), which caches the in-flight promise and
   reuses a live stream. recoverMic() re-acquires a dead/muted mic and
   swaps the track into existing peer connections. */
var micPromise = null, micRecovering = false;
function micStreamLive(stream) {
  // A muted (system-muted) track is silent: never reuse it as a live mic.
  return !!(stream && stream.getAudioTracks && stream.getAudioTracks().some(function (t) { return t.readyState === "live" && !t.muted; }));
}
function getMic(force) {
  if (micPromise) return micPromise; // never two concurrent requests, even on force/recovery
  if (!force) {
    if (micStreamLive(localStream)) return Promise.resolve(localStream);
    if (micStreamLive(window._iosMicStream)) return Promise.resolve(window._iosMicStream);
    if (micPromise) return micPromise;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)
    return Promise.reject(new Error("Microphone is not supported on this device"));
  var p = navigator.mediaDevices.getUserMedia({ audio: {
    echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    .catch(function (e) {
      // Safari can reject voice-processing constraints on some devices;
      // a plain audio request still gives a working mic. Permission
      // denials (NotAllowedError) are NOT retried.
      if (e && (e.name === "OverconstrainedError" || e.name === "NotReadableError" || e.name === "TypeError"))
        return navigator.mediaDevices.getUserMedia({ audio: true });
      throw e;
    })
    .then(function (stream) {
      window._iosMicStream = stream;
      stream.getAudioTracks().forEach(function (t) {
        t.onended = function () { recoverMic(); };
        t.onmute = function () {
          setTimeout(function () { if (t.muted && t.readyState === "live") recoverMic(); }, 1500);
        };
      });
      return stream;
    });
  micPromise = p;
  var clear = function () { if (micPromise === p) micPromise = null; };
  p.then(clear, clear);
  return p;
}
window.getMic = getMic;
function recoverMic() {
  if (micRecovering || !voiceOn || !roomCode || botMode || spectating) return;
  var tracks = localStream ? localStream.getAudioTracks() : [];
  if (tracks.some(function (t) { return t.readyState === "live" && !t.muted; })) return;
  micRecovering = true;
  var old = localStream;
  if (window._iosMicStream === old) window._iosMicStream = null;
  getMic(true).then(function (stream) {
    micRecovering = false;
    if (!voiceOn || !roomCode) {
      // Do not stop a stream a newer voice attempt is now sharing.
      if (stream !== localStream && !voiceStarting) {
        stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
        if (window._iosMicStream === stream) window._iosMicStream = null;
      }
      return;
    }
    localStream = stream; var newT0 = stream.getAudioTracks()[0]; if (newT0) newT0.enabled = micOn; // recovery must not unmute a muted user
    var newTrack = stream.getAudioTracks()[0];
    var swaps = Object.keys(voicePeers).map(function (pid) {
      var entry = voicePeers[pid], pc = entry.pc, sender = null;
      try {
        pc.getSenders().forEach(function (sd) {
          if (!sender && sd.track && sd.track.kind === "audio") sender = sd;
        });
      } catch (e) {}
      var job = sender ? sender.replaceTrack(newTrack)
        : Promise.reject(new Error("no-audio-sender"));
      return job.catch(function () {
        // Track swap failed: rebuild this peer instead of staying silent.
        if (voicePeers[pid] !== entry) return;
        closeVoicePeer(pid);
        if (me.id < pid) connectToPeer(pid); // initiator recreates + offers
        else sendSignal(pid, "reoffer", ""); // ask initiator to recreate
      });
    });
    Promise.all(swaps).then(function () {
      if (old && old !== stream) old.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
      resumeSfxAfterVoice(); watchSpeaking(me.id, stream); heartbeat();
      toast("🎤 Microphone recovered"); renderVoice(); connectVoicePeers();
    });
  }, function (e) {
    micRecovering = false;
    toast("🎤 Microphone could not restart" + (e && e.name ? " (" + e.name + ")" : "") + " — tap Enable Mic");
    renderVoice();
  });
}
window.recoverMic = recoverMic;
function voiceBackupPoll(onSignals, pollRoomCode) {
  // Backup signal check: every 10s until a peer is connected (a stuck peer
  // resets after 25s, so 60s would miss it), then every 60s to save quota.
  if (window._voiceSignalPoll) clearInterval(window._voiceSignalPoll);
  window._voicePollLast = 0;
  window._voiceSignalPoll = setInterval(function () {
    if (!voiceOn || !roomCode || (pollRoomCode && roomCode !== pollRoomCode)) return;
    var anyConnected = Object.keys(voicePeers).some(function (pid) {
      return voicePeers[pid] && voicePeers[pid].pc && voicePeers[pid].pc.connectionState === "connected";
    });
    if (anyConnected && Date.now() - (window._voicePollLast || 0) < 60000) return;
    window._voicePollLast = Date.now();
    voiceSignalRef().where("to", "==", me.id).get({ source: "server" }).then(onSignals).catch(function () {});
  }, 10000);
}
function startVoice(manual) {
  if (window._creatingRoom) { toast("Room is being created…"); return; }
  if (voiceStarting) return;
  if (manual) { window._micDeniedAt = 0; window._restoreMicOn = undefined; } // explicit tap always retries the mic, unmuted
  if (voiceOn && localStream) { recoverMic(); return; } // live: no-op; dead/muted: re-acquire
  if (spectating) { toast("Spectators cannot join voice"); return; }
  if (botMode) { toast("Voice chat is not available in bot games"); return; }
  if (!roomCode) { toast("Join a room first to use voice"); return; }
  var _gate = document.getElementById("sound-gate");
  if (_gate && !_gate.classList.contains("hidden") && !window._iosAudioUnlocked) return; // gate tap starts voice
  var wasListenOnly = voiceOn && !localStream; // keep hearing until mic is acquired
  var voiceRoom = roomCode;
  var attempt = ++voiceAttempt;
  voiceStarting = true;
  // Watchdog: a getUserMedia promise that never settles (ignored/stuck
  // permission prompt) must not kill the Mic button until reload.
  setTimeout(function () {
    if (attempt === voiceAttempt && voiceStarting && !localStream) {
      voiceAttempt++; // late grant must not join in background / after toast
      voiceStarting = false;
      toast("Mic permission is pending — tap Mic to try again");
      renderVoice();
    }
  }, 20000);
  // No timeout reset: while mic permission is pending this attempt owns the
  // flag, so a second startVoice() cannot run in parallel. It is cleared
  // only when this attempt settles (success, failure, or stopVoice()).
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    voiceStarting = false;
    toast("Microphone is not supported on this device"); return;
  }
  var micRequest = (!manual && window._micDeniedAt && Date.now() - window._micDeniedAt < 60000)
    ? Promise.reject(Object.assign(new Error("Microphone not allowed"), { name: "NotAllowedError" }))
    : getMic();
  micRequest.then(function (stream) {
    if (attempt !== voiceAttempt || roomCode !== voiceRoom || botMode || spectating) {
      if (attempt === voiceAttempt) voiceStarting = false;
      // Stale attempt must not stop a stream shared with the current attempt.
      if (stream !== localStream && !voiceStarting && !voiceOn) {
        stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
        if (window._iosMicStream === stream) window._iosMicStream = null;
      }
      return;
    }
    voiceStarting = false;
    var _upgradePeers = [];
    if (wasListenOnly) {
      _upgradePeers = Object.keys(voicePeers);
      // Tell peers to drop the recvonly connection at once; otherwise the
      // initiator thinks it is still connected and never re-offers, so the
      // upgraded mic stays silent until a slow retry (iPad one-way voice).
      _upgradePeers.forEach(function (pid) { sendSignal(pid, "bye", ""); closeVoicePeer(pid); });
      if (voiceSignalUnsub) { voiceSignalUnsub(); voiceSignalUnsub = null; }
    }
    localStream = stream; voiceOn = true;
    micOn = window._restoreMicOn !== false; window._restoreMicOn = undefined;
    stream.getAudioTracks().forEach(function (t) { t.enabled = micOn; });
    resumeSfxAfterVoice();
    watchSpeaking(me.id, stream); heartbeat();
    var onSignals = function (snap) {
      snap.forEach(function (doc) {
        if (Object.keys(handledSignals).length > 500) { var cutoff = Date.now() - 600000; Object.keys(handledSignals).forEach(function (k) { if (handledSignals[k] < cutoff) delete handledSignals[k]; }); }
        if (roomCode !== voiceRoom) return;
        if (handledSignals[doc.id]) return;
        var sig = doc.data();
        // Old offers/ICE left in the room replayed on rejoin and broke peers.
        if (serverNow() - tsMs(sig.createdAt) > 2 * 60 * 1000) { doc.ref.delete().catch(function () {}); return; }
        if (handleSignal(sig) !== false) {
          handledSignals[doc.id] = Date.now();
          doc.ref.delete().catch(function () {});
        }
      });
    };
    if (voiceSignalUnsub) voiceSignalUnsub();
    voiceSignalUnsub = voiceSignalRef().where("to", "==", me.id)
      .onSnapshot(onSignals, function () {});
    voiceBackupPoll(onSignals, voiceRoom);
    connectVoicePeers();
    _upgradePeers.forEach(function (pid) { if (!(me.id < pid)) sendSignal(pid, "reoffer", ""); });
    toast("🎙️ Voice connected");
    renderVoice();
  }).catch(function (e) {
    window._micDeniedAt = Date.now(); window._restoreMicOn = undefined;
    if (wasListenOnly && attempt === voiceAttempt && roomCode === voiceRoom) {
      voiceStarting = false;
      toast("🎧 Still listening only — mic blocked" + (e && e.name ? " (" + e.name + ")" : ""));
      renderVoice(); return;
    }
    // Listen-only mode: join voice without mic so others can still be heard
    if (attempt !== voiceAttempt || roomCode !== voiceRoom || botMode || spectating) {
      if (attempt === voiceAttempt) voiceStarting = false;
      return;
    }
    voiceStarting = false;
    localStream = null; voiceOn = true; micOn = false;
    resumeSfxAfterVoice();
    heartbeat();
    var onSignals2 = function (snap) {
      snap.forEach(function (doc) {
        if (Object.keys(handledSignals).length > 500) { var cutoff = Date.now() - 600000; Object.keys(handledSignals).forEach(function (k) { if (handledSignals[k] < cutoff) delete handledSignals[k]; }); }
        if (roomCode !== voiceRoom) return;
        if (handledSignals[doc.id]) return;
        var sig2 = doc.data();
        if (serverNow() - tsMs(sig2.createdAt) > 2 * 60 * 1000) { doc.ref.delete().catch(function () {}); return; }
        if (handleSignal(sig2) !== false) {
          handledSignals[doc.id] = Date.now();
          doc.ref.delete().catch(function () {});
        }
      });
    };
    if (voiceSignalUnsub) voiceSignalUnsub();
    voiceSignalUnsub = voiceSignalRef().where("to", "==", me.id).onSnapshot(onSignals2, function () {});
    voiceBackupPoll(onSignals2, voiceRoom);
    connectVoicePeers();
    toast("🎧 Listening only — mic blocked" + (e && e.name ? " (" + e.name + ")" : "") + ". Tap Enable Mic, choose Allow in browser site settings, then retry");
    renderVoice();
  });
}
function stopVoice() {
  // Tell peers we are leaving voice (leave / listen-only upgrade /
  // background) so they clean up at once instead of waiting for presence.
  if (voiceOn && roomCode && !botMode && !spectating) {
    Object.keys(voicePeers).forEach(function (pid) { sendSignal(pid, "bye", ""); });
  }
  voiceAttempt++; // cancel any pending getUserMedia result
  voiceStarting = false;
  voiceOn = false;
  if (voiceSignalUnsub) { voiceSignalUnsub(); voiceSignalUnsub = null; }
  if (window._voiceSignalPoll) { clearInterval(window._voiceSignalPoll); window._voiceSignalPoll = null; }
  handledSignals = {};
  Object.keys(voicePeers).forEach(function (pid) { closeVoicePeer(pid); });
  voicePeers = {}; analysers = {}; speakingNow = {};
  resumeSfxAfterVoice();
  heartbeat();
  if (localStream) { localStream.getTracks().forEach(function (t) { t.stop(); }); if (window._iosMicStream === localStream) window._iosMicStream = null; localStream = null; }
  if (window._iosMicStream) { window._iosMicStream.getTracks().forEach(function (t) { t.stop(); }); window._iosMicStream = null; } // mic must not stay live after leaving voice
  renderVoice();
}
function toggleVoice() { if (voiceOn) { stopVoice(); toast("Voice disconnected"); } else startVoice(); }
/* Android background: mic must not stay live; resume rejoins voice. */
window.thullaHasActiveSession = function () { return !!(botMode || spectating || roomCode); };
window.thullaOnBackground = function () {
  if (voiceOn || voiceStarting) {
    window._voiceWasOn = true; window._restoreMicOn = micOn;
    stopVoice();
  }
};
window.thullaOnForeground = function () {
  if (window._voiceWasOn) {
    window._voiceWasOn = false;
    if (roomCode && !botMode && !spectating && !voiceOn) startVoice();
    else window._restoreMicOn = undefined;
  }
};

