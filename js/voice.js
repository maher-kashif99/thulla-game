/* Voice chat (WebRTC) — split from index.html v12.9. Load order matters: see index.html. */
"use strict";
var voiceOn = false, micOn = true, speakerOn = true, localStream = null, voicePeers = {}, voiceSignalUnsub = null;
var speakingNow = {}, analysers = {}, handledSignals = {}, voiceByeAt = {};
var voiceByeSeq = {}, voiceSeenSeq = {}, earlyIce = {}, voiceRebuildAt = {}, voiceRebuildCount = {};
var _sigSeq = 0, _sigSession = "s" + Math.random().toString(36).slice(2, 10);
var _voiceConnectedToasted = false;
function isIOSVoice() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}
/* Primed mic (iOS gate / room switch): stream kept with track DISABLED so
   nothing is captured, only so the next gesture-less room auto-start can
   reuse it (Safari blocks a fresh getUserMedia without a tap). It always
   expires; in-room listen-only and explicit voice-off stop it at once. */
function armPrimedMicExpiry(stream, ms) {
  if (window._iosMicPrimeTimer) clearTimeout(window._iosMicPrimeTimer);
  window._iosMicPrimeTimer = setTimeout(function () {
    if (!voiceOn && window._iosMicStream === stream) {
      stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
      window._iosMicStream = null;
    }
  }, ms || 180000);
}
function stopPrimedMic(except) {
  if (window._iosMicPrimeTimer) { clearTimeout(window._iosMicPrimeTimer); window._iosMicPrimeTimer = null; }
  if (window._iosMicStream && window._iosMicStream !== except) {
    window._iosMicStream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
    window._iosMicStream = null;
  }
}
window.armPrimedMicExpiry = armPrimedMicExpiry;
window.stopPrimedMic = stopPrimedMic;
/* One rebuild path for every voice error (failed ICE, signal parse error,
   offer failure): throttled per peer so a bad network cannot loop, and
   presence-independent so a lagging heartbeat cannot leave a peer stuck. */
function rebuildVoicePeer(pid) {
  if (!voiceOn || !pid || pid === me.id || botMode || spectating) return false;
  /* Backoff, not a flat 4s: a peer that can never connect (bad network,
     old client answering every offer with a broken one) used to rebuild
     forever at the throttle rate, each rebuild writing a fresh
     offer/answer/ICE signal set to Firestore. Spacing doubles per
     consecutive failure up to 60s; a successful connect resets it. */
  var delay = Math.min(60000, 4000 * Math.pow(2, Math.min(4, voiceRebuildCount[pid] || 0)));
  if (Date.now() - (voiceRebuildAt[pid] || 0) < delay) return false;
  voiceRebuildAt[pid] = Date.now();
  voiceRebuildCount[pid] = (voiceRebuildCount[pid] || 0) + 1;
  closeVoicePeer(pid);
  if (me.id < pid) connectToPeer(pid); else sendSignal(pid, "reoffer", "");
  return true;
}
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
/* A signal is stale only when it is far older than any plausible
   clock skew: new signals carry a Firestore serverTimestamp, but an
   older client (or one whose offset had not calibrated yet) stamps
   its skewed client estimate, so a phone 10min behind sent offers/
   answers/ICE that looked 10min old and were deleted here — that
   direction of voice never connected while the reverse worked.
   15min covers +/-10min skew plus the original 2min freshness;
   replayed leftovers are still contained by seq/sid dedupe, the
   bye tombstone and the answer-state guards in handleSignalInner.
   A pending serverTimestamp reads as null: that is brand new. */
function voiceSignalStale(sig) {
  var created = tsMs(sig && sig.createdAt);
  return !!created && serverNow() - created > 15 * 60 * 1000;
}
function sendSignal(to, type, data) {
  if (!roomCode || botMode || spectating) return;
  // Capture the room: a retry must never land in the NEXT room after a
  // switch. seq+sid order signals from this session even when bye and the
  // reoffer after it share the same createdAt millisecond.
  var code = roomCode;
  // Server-stamped, not serverNow(): the sender's clock skew (or an
  // offset not yet calibrated when voice starts) must never make its
  // own offer/answer/ICE look stale to the receiving phone.
  var payload = { from: me.id, to: to, type: type, data: data,
    createdAt: (typeof serverTimestampOrNow === "function" ? serverTimestampOrNow() : serverNow()),
    seq: ++_sigSeq, sid: _sigSession };
  var attempt = 0;
  (function trySend() {
    var ref;
    try { ref = db.collection("rooms").doc(code).collection("voice"); }
    catch (e) { return; }
    ref.add(payload).catch(function () {
      attempt++;
      if (attempt > 3) {
        if (type !== "ice" && type !== "bye" &&
            Date.now() - (window._sigFailToastAt || 0) > 15000) {
          window._sigFailToastAt = Date.now();
          toast("🎤 Voice signal could not send — check internet");
        }
        return;
      }
      // A stale offer/ICE for a room/voice session we already left is
      // useless; a bye still matters so peers clean up at once.
      if (type !== "bye" && (roomCode !== code || !voiceOn)) return;
      // Retry must not look stale: refresh the server stamp.
      payload.createdAt = (typeof serverTimestampOrNow === "function" ? serverTimestampOrNow() : serverNow());
      setTimeout(trySend, [500, 1500, 4000][attempt - 1]);
    });
  })();
}
function renderVoice() {
  ["lobby", "game"].forEach(function (where) {
    var micBtn = $("mic-btn-" + where);
    var spkBtn = $("speaker-btn-" + where);
    var statusEl = $("voice-status-" + where);
    if (!micBtn) return;
    // Menu button is fixed top-left (z80); the sticky voice bar (z50)
    // sticks at top:8, so the menu covered the mic button's left side.
    // Stick the bar below the menu instead (CSS fix belongs in style.css).
    var _bar = micBtn.closest ? micBtn.closest(".voice-bar") : null;
    if (_bar) _bar.style.top = "calc(68px + env(safe-area-inset-top, 0px))";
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
        // Through rebuildVoicePeer: this used to bypass the throttle and
        // rebuild every 8s tick forever if the peer kept returning recvonly.
        rebuildVoicePeer(pid);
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
          rebuildVoicePeer(pid); // throttled/backoff, never a per-tick loop
        });
      } else if (entry.pc.connectionState === "connected") {
        // Connected but sending nothing: rebuild this peer with the mic.
        rebuildVoicePeer(pid); // throttled/backoff, never a per-tick loop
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
    if (st === "connected" || st === "closed") return;
    if (st === "failed" || entry.pc.signalingState === "closed") {
      // Failed peers were skipped here forever if presence lagged and
      // connectVoicePeers never re-ran for them. Rebuild directly, but
      // give an in-flight ICE restart time to land first.
      if (!(entry.iceRestartAt && Date.now() - entry.iceRestartAt < 20000))
        rebuildVoicePeer(pid);
      return;
    }
    if (st === "disconnected") {
      // Transient disconnects often recover alone; only rebuild a peer
      // that has stayed disconnected, never one still recovering.
      if (entry.disconnectedAt && Date.now() - entry.disconnectedAt > 20000)
        rebuildVoicePeer(pid);
      return;
    }
    if (Date.now() - entry.createdAt < 8000) return;
    if (Date.now() - (entry.lastRetryAt || 0) < 16000) return;
    entry.lastRetryAt = Date.now();
    /* Through rebuildVoicePeer: the initiator path recreated the entry,
       losing lastRetryAt, so an unreachable peer got a fresh offer every
       ~16s forever. The rebuild backoff now spaces retries to 60s. */
    rebuildVoicePeer(pid);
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
  if (analysers[pid] && analysers[pid]._src) {
    try { analysers[pid]._src.disconnect(); } catch (e) {} // else the node graph leaks per peer/session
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
  var entry = { pc: pc, pendingIce: [], remoteSet: false, createdAt: Date.now(), playGen: 0, playTimers: [], everConnected: false };
  // ICE that arrived before the offer (Firestore order is not guaranteed)
  // was buffered instead of dropped; hand it to this peer now.
  var _early = earlyIce[pid]; delete earlyIce[pid];
  if (_early) entry.pendingIce = _early
    .filter(function (x) { return Date.now() - x.at < 60000; })
    .map(function (x) { return x.c; });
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
  function markPeerConnected() {
    entry.everConnected = true; entry.disconnectedAt = 0;
    voiceRebuildCount[pid] = 0; voiceRebuildAt[pid] = 0; // healthy again: next failure rebuilds fast
    entry.voiceMismatchSince = 0; entry.missingSince = 0;
    if (voiceOn && !_voiceConnectedToasted) {
      _voiceConnectedToasted = true; toast("🎙️ Voice connected");
    }
    renderVoice();
  }
  function handlePeerFailed() {
    if (voicePeers[pid] !== entry || !voiceOn) return;
    if (Date.now() - (entry.failedHandledAt || 0) < 5000) return;
    entry.failedHandledAt = Date.now();
    if (Date.now() - (window._voiceErrAt || 0) > 15000) {
      window._voiceErrAt = Date.now(); toast("🎤 Voice connection problem — retrying…");
    }
    if (me.id < pid && !entry.iceRestartTried) {
      entry.iceRestartTried = true; entry.iceRestartAt = Date.now();
      pc.createOffer({ iceRestart: true }).then(function (offer) {
        return pc.setLocalDescription(offer);
      }).then(function () {
        if (voicePeers[pid] && voicePeers[pid].pc === pc) sendSignal(pid, "offer", sigData(pc.localDescription));
      }).catch(function () { rebuildVoicePeer(pid); });
    } else {
      // Non-initiator (or ICE restart already tried): close + reoffer.
      // Previously the non-initiator did nothing here and stayed stuck
      // whenever presence lag kept connectVoicePeers from rebuilding it.
      rebuildVoicePeer(pid);
    }
  }
  pc.onconnectionstatechange = function () {
    if (pc.connectionState === "disconnected") { if (!entry.disconnectedAt) entry.disconnectedAt = Date.now(); }
    else if (pc.connectionState === "connected") markPeerConnected();
    else if (pc.connectionState === "failed") handlePeerFailed();
    renderVoice();
  };
  // Safari reports ICE state more reliably than connectionState; a peer
  // whose ICE failed while connectionState sat at "disconnected"/"checking"
  // previously had no rebuild path at all.
  pc.oniceconnectionstatechange = function () {
    var ice = pc.iceConnectionState;
    if (ice === "connected" || ice === "completed") markPeerConnected();
    else if (ice === "disconnected") { if (!entry.disconnectedAt) entry.disconnectedAt = Date.now(); }
    else if (ice === "failed") handlePeerFailed();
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
    }).catch(function () {
      // A failed offer left a silent zombie peer until the slow retry.
      if (voicePeers[pid] !== entry) return;
      if (!rebuildVoicePeer(pid)) setTimeout(function () {
        if (voicePeers[pid] === entry && entry.pc.connectionState !== "connected")
          rebuildVoicePeer(pid);
      }, 4500);
    });
  }
}
function connectVoicePeers() {
  if (!voiceOn || !room) return;
  Object.keys(voicePeers).forEach(function (pid) {
    var entry = voicePeers[pid];
    if (!entry || !entry.pc) return;
    var found = allPlayers.find(function (x) { return x.id === pid; });
    var member = (room.players || []).some(function (x) { return x.id === pid; });
    var now = Date.now();
    var connected = entry.pc.connectionState === "connected" || entry.everConnected;
    // Presence/room snapshots lag (45s heartbeat, stale poll): a peer that
    // is connected or negotiating must never be killed on ONE lagging
    // snapshot mid-game. Explicit leave arrives as a bye signal; these
    // cleanups only fire after the mismatch is sustained.
    if (!member) {
      if (!entry.missingSince) entry.missingSince = now;
      if (now - entry.missingSince > (connected ? 30000 : 10000)) closeVoicePeer(pid);
      return;
    }
    entry.missingSince = 0;
    if (found && found.online && found.voice !== roomCode && !connected) {
      if (!entry.voiceMismatchSince) entry.voiceMismatchSince = now;
      // Zombie entry for a member who left voice — but only once presence
      // has consistently said so, not while their heartbeat is in flight.
      if (now - entry.voiceMismatchSince > 75000 && now - entry.createdAt > 75000)
        closeVoicePeer(pid);
    } else entry.voiceMismatchSince = 0;
  });
  (room.players || []).forEach(function (p) {
    if (p.id === me.id) return;
    var found = allPlayers.find(function (x) { return x.id === p.id; });
    if (found && found.online && found.voice === roomCode) connectToPeer(p.id);
  });
  renderVoice();
}
function handleSignal(sig) {
  try { return handleSignalInner(sig); } catch (e) {
    if (Date.now() - (window._voiceErrAt || 0) > 15000) { window._voiceErrAt = Date.now(); toast("🎤 Voice signal error — retrying…"); }
    // The signal doc is deleted after this, so "retrying" must be real:
    // rebuild the peer instead of leaving it stuck on a broken signal.
    var pid = sig && sig.from;
    if (pid && pid !== me.id && room &&
        (room.players || []).some(function (p) { return p.id === pid; }))
      rebuildVoicePeer(pid);
    return true;
  }
}
function handleSignalInner(sig) {
  if (!voiceOn || !roomCode || botMode || spectating) return false;
  var pid = sig.from;
  if (!pid || pid === me.id) return true;
  var sigSeq = typeof sig.seq === "number" ? sig.seq : 0, sigSid = sig.sid || "";
  var seen = voiceSeenSeq[pid];
  if (sig.type === "bye") {
    // A retried bye from before a newer reoffer/offer must not kill the
    // rebuilt peer (seq orders same-session signals exactly).
    if (sigSeq && seen && seen.sid === sigSid && sigSeq < seen.seq) return true;
    // Cap the tombstone at our serverNow(): a future-dated bye (sender
    // clock ahead / uncalibrated) otherwise sat minutes in the future
    // and every later real-time signal from that peer read as
    // "before the bye" and was dropped (no-seq clients especially).
    voiceByeAt[pid] = Math.max(voiceByeAt[pid] || 0,
      Math.min(tsMs(sig.createdAt) || serverNow(), serverNow()));
    if (sigSeq) voiceByeSeq[pid] = { sid: sigSid, seq: sigSeq };
    if (sigSeq) voiceSeenSeq[pid] = { sid: sigSid, seq: Math.max(sigSeq, seen && seen.sid === sigSid ? seen.seq : 0) };
    delete earlyIce[pid];
    voiceRebuildCount[pid] = 0; voiceRebuildAt[pid] = 0;
    closeVoicePeer(pid); renderVoice(); return true;
  }
  // Trailing signal from the old session: strictly-before only. The old
  // >= dropped a reoffer sent in the SAME millisecond as the bye before
  // it (listen-only upgrade), leaving voice dead until a slow retry.
  var byeSeq = voiceByeSeq[pid];
  if (sigSeq && byeSeq && byeSeq.sid === sigSid && sigSeq < byeSeq.seq) return true;
  // Clamp at read time too: a tombstone stored while our own clock
  // estimate was still skewed must not outlive the correction.
  if (!sigSeq && tsMs(sig.createdAt) &&
      tsMs(sig.createdAt) < Math.min(voiceByeAt[pid] || 0, serverNow())) return true;
  // Duplicate delivery of an already-handled signal (same session,
  // seq <= seen) must not re-apply an old offer/answer to a working peer.
  if (sigSeq && seen && seen.sid === sigSid && sigSeq <= seen.seq) return true;
  if (sigSeq && (!seen || seen.sid !== sigSid || sigSeq > seen.seq))
    voiceSeenSeq[pid] = { sid: sigSid, seq: sigSeq };
  if (room && !(room.players || []).some(function (p) { return p.id === pid; })) return false; // join race: keep doc, retry via poll
  if (sig.type === "reoffer") {
    if (me.id < pid) rebuildVoicePeer(pid);
    return true;
  }
  if (sig.type === "ice" && !voicePeers[pid]) {
    // ICE can beat the offer through Firestore. Buffer it (capped, 60s)
    // for makePeer instead of dropping it forever; the peer then never
    // connected even though the offer arrived a moment later.
    var buf = earlyIce[pid] = (earlyIce[pid] || [])
      .filter(function (x) { return Date.now() - x.at < 60000; });
    buf.push({ c: new RTCIceCandidate(JSON.parse(sig.data)), at: Date.now() });
    if (buf.length > 30) buf.splice(0, buf.length - 30);
    return true;
  }
  if (sig.type === "answer" && !voicePeers[pid]) return true; // stale answer, never zombie-create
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
        // Throttled: an unthrottled rebuild here ping-ponged offer->fail->
        // reoffer->offer at signal speed with a broken peer.
        if (voicePeers[pid] !== entry || !voiceOn) return;
        rebuildVoicePeer(pid);
      });
  } else if (sig.type === "answer") {
    // Stale/duplicate answer on an already-stable (connected) peer:
    // applying it throws and the catch rebuilt a WORKING connection.
    if (entry.pc.signalingState !== "have-local-offer") return true;
    entry.pc.setRemoteDescription(new RTCSessionDescription(JSON.parse(sig.data)))
      .then(function () {
        entry.remoteSet = true;
        entry.pendingIce.forEach(function (c) { entry.pc.addIceCandidate(c).catch(function () {}); });
        entry.pendingIce = [];
      }).catch(function () {
        if (voicePeers[pid] !== entry || !voiceOn) return;
        rebuildVoicePeer(pid); // throttled: see offer-failure note above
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
      if (document.hidden) {
        // Permission settled after the user switched away (e.g. to
        // WhatsApp): a late grant must not hold the phone mic in the
        // background. Stop it at once; foreground/manual tap re-acquires.
        stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
        if (window._iosMicStream === stream) window._iosMicStream = null;
        return stream;
      }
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
/* iPad: room auto-start runs after async join/create, when Safari's
   tap activation is gone. Capture/refresh the primed mic synchronously
   inside the Create/Join/Accept tap itself, so the later auto-start
   reuses a live stream instead of a blocked gesture-less request
   (native PUBG/Instagram permission does not cover Safari per-site). */
function primeMicFromGesture() {
  if (!isIOSVoice() || document.hidden || botMode || spectating) return;
  if (micStreamLive(localStream) || micStreamLive(window._iosMicStream)) return;
  getMic().then(function (stream) {
    if (document.hidden || voiceOn) return; // background handler already stopped it
    stream.getAudioTracks().forEach(function (t) { t.enabled = false; });
    window._iosMicStream = stream;
    armPrimedMicExpiry(stream, 90000);
  }).catch(function () { /* startVoice/manual Mic will surface the error */ });
}
window.primeMicFromGesture = primeMicFromGesture;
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
    if (window._iosMicPrimeTimer) { clearTimeout(window._iosMicPrimeTimer); window._iosMicPrimeTimer = null; }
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
        rebuildVoicePeer(pid); // initiator recreates+offers / else reoffer, throttled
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
  // Calibrate the server clock before any signaling/presence reads:
  // forces a heartbeat whose server-stamped snapshot fixes serverNow()
  // while the mic is acquired (no-op when recently calibrated).
  if (typeof ensureServerClock === "function") ensureServerClock();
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
  var micRequest = (!manual && window._micDeniedAt && Date.now() - window._micDeniedAt < 60000 &&
      !micStreamLive(window._iosMicStream) && !micStreamLive(localStream))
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
    if (window._iosMicPrimeTimer) { clearTimeout(window._iosMicPrimeTimer); window._iosMicPrimeTimer = null; }
    localStream = stream; voiceOn = true; _voiceConnectedToasted = false;
    window._micDeniedAt = 0; // a granted mic clears any earlier denial window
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
        if (voiceSignalStale(sig)) { doc.ref.delete().catch(function () {}); return; }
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
    // No peer has connected yet at this point; "Voice connected" is only
    // toasted from markPeerConnected when a peer actually connects.
    toast(Object.keys(voicePeers).length ? "🎙️ Voice on — connecting…" : "🎙️ Voice on");
    renderVoice();
  }).catch(function (e) {
    // A superseded attempt (left the room, switched rooms, or a newer
    // attempt started) must not mark the mic denied for the current one.
    if (attempt !== voiceAttempt || roomCode !== voiceRoom || botMode || spectating) {
      if (attempt === voiceAttempt) voiceStarting = false;
      return;
    }
    window._micDeniedAt = Date.now(); window._restoreMicOn = undefined;
    if (wasListenOnly) {
      voiceStarting = false;
      stopPrimedMic(localStream); // listen-only in a room keeps no live mic
      toast("🎧 Still listening only — mic blocked" + (e && e.name ? " (" + e.name + ")" : ""));
      renderVoice(); return;
    }
    // Listen-only mode: join voice without mic so others can still be heard
    voiceStarting = false;
    localStream = null; voiceOn = true; micOn = false; _voiceConnectedToasted = false;
    stopPrimedMic(null); // listen-only in a room keeps no live mic/indicator
    resumeSfxAfterVoice();
    heartbeat();
    var onSignals2 = function (snap) {
      snap.forEach(function (doc) {
        if (Object.keys(handledSignals).length > 500) { var cutoff = Date.now() - 600000; Object.keys(handledSignals).forEach(function (k) { if (handledSignals[k] < cutoff) delete handledSignals[k]; }); }
        if (roomCode !== voiceRoom) return;
        if (handledSignals[doc.id]) return;
        var sig2 = doc.data();
        if (voiceSignalStale(sig2)) { doc.ref.delete().catch(function () {}); return; }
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
function stopVoice(hardStop) {
  // iOS room switch: leaving room A stops voice, then joining room B
  // auto-starts it with no tap — Safari blocks a fresh getUserMedia, so
  // the iPad landed listen-only. Keep the mic stream primed (track
  // disabled, 90s expiry, same as the sound gate) for the next room to
  // reuse. Explicit voice-off, backgrounding, bots/spectating and any
  // stop while voice is already off hard-stop the mic as before.
  var preservePrimed = !hardStop && isIOSVoice() && !botMode && !spectating &&
    voiceOn && micStreamLive(localStream);
  // Tell peers we are leaving voice (leave / listen-only upgrade /
  // background) so they clean up at once instead of waiting for presence.
  if (voiceOn && roomCode && !botMode && !spectating) {
    Object.keys(voicePeers).forEach(function (pid) { sendSignal(pid, "bye", ""); });
  }
  voiceAttempt++; // cancel any pending getUserMedia result
  voiceStarting = false;
  voiceOn = false; _voiceConnectedToasted = false; earlyIce = {};
  voiceRebuildAt = {}; voiceRebuildCount = {};
  if (voiceSignalUnsub) { voiceSignalUnsub(); voiceSignalUnsub = null; }
  if (window._voiceSignalPoll) { clearInterval(window._voiceSignalPoll); window._voiceSignalPoll = null; }
  handledSignals = {};
  Object.keys(voicePeers).forEach(function (pid) { closeVoicePeer(pid); });
  voicePeers = {};
  Object.keys(analysers).forEach(function (pid) { // own-mic analyser included
    if (analysers[pid] && analysers[pid]._src) {
      try { analysers[pid]._src.disconnect(); } catch (e) {}
    }
  });
  analysers = {}; speakingNow = {};
  resumeSfxAfterVoice();
  heartbeat();
  if (localStream) {
    if (preservePrimed) {
      localStream.getAudioTracks().forEach(function (t) { t.enabled = false; });
      window._iosMicStream = localStream;
      window._restoreMicOn = micOn; // a muted user stays muted in the next room
      armPrimedMicExpiry(localStream, 90000);
    } else {
      localStream.getTracks().forEach(function (t) { t.stop(); });
      if (window._iosMicStream === localStream) window._iosMicStream = null;
    }
    localStream = null;
  }
  if (!preservePrimed && window._iosMicStream) { window._iosMicStream.getTracks().forEach(function (t) { t.stop(); }); window._iosMicStream = null; if (window._iosMicPrimeTimer) { clearTimeout(window._iosMicPrimeTimer); window._iosMicPrimeTimer = null; } } // mic must not stay live after leaving voice
  renderVoice();
}
function toggleVoice() { if (voiceOn) { stopVoice(true); toast("Voice disconnected"); } else startVoice(); }
/* Background (Android app, Chrome/Safari link, iPad): mic must not stay
   live or primed, or WhatsApp/other apps cannot record. This used to be
   wired only to Android onPause, and only when voiceOn — a web link in
   the background and a primed gate mic at home kept holding the mic.
   Resume rejoins voice; on iPad a blocked gesture-less restart lands
   listen-only with the Enable Mic toast (tap is the gesture Safari wants). */
window.thullaHasActiveSession = function () { return !!(botMode || spectating || roomCode); };
window.thullaOnBackground = function () {
  if (voiceOn || voiceStarting) {
    window._voiceWasOn = true; window._restoreMicOn = micOn;
  }
  if (voiceOn || voiceStarting || localStream || window._iosMicStream || micPromise)
    stopVoice(true); // hard-stop live + primed mic, cancel pending request
};
window.thullaOnForeground = function () {
  if (document.hidden) return;
  if (window._voiceWasOn) {
    window._voiceWasOn = false;
    if (roomCode && !botMode && !spectating && !voiceOn) startVoice();
    else window._restoreMicOn = undefined;
  }
};
if (!window._voiceBackgroundWired) {
  window._voiceBackgroundWired = true;
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) window.thullaOnBackground();
    else window.thullaOnForeground();
  });
  window.addEventListener("pagehide", function () { window.thullaOnBackground(); });
}


/* iPad foreground recovery: backgrounding can mute/end the mic track
   and pause remote audio; on return, recover automatically instead of
   staying one-way until the user taps Retry Mic. */
if (!window._voiceForegroundWired) {
  window._voiceForegroundWired = true;
  var voiceForeground = function () {
    if (document.hidden || !voiceOn || !roomCode || botMode || spectating) return;
    Object.keys(voicePeers).forEach(function (pid) {
      var a = voicePeers[pid] && voicePeers[pid].audio;
      if (a && a.paused && a.srcObject) a.play().catch(function () {});
    });
    if (localStream && !micStreamLive(localStream)) recoverMic();
    else if (!localStream && micOn) startVoice();
    connectVoicePeers(); renderVoice();
  };
  document.addEventListener("visibilitychange", voiceForeground);
  window.addEventListener("pageshow", voiceForeground);
  window.addEventListener("focus", voiceForeground);
}
