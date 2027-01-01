/* iOS sound gate — split from index.html v12.9. Load order matters: see index.html. */
(function () {
  var isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!isIOS) return;
  var gate = document.getElementById("sound-gate");
  gate.classList.remove("hidden");
  document.getElementById("sound-gate-btn").onclick = function () {
    // Order matters on iPadOS: unlock SFX inside the gesture FIRST, then ask
    // for the mic (playAndRecord session), then re-resume SFX afterwards so
    // getUserMedia does not silence game sounds.
    try { ensureAudio(); } catch (e) {}
    var sfxReady = (typeof unlockGameSounds === "function") ? unlockGameSounds() : Promise.resolve(false);
    document.querySelectorAll("audio[id^='voice-audio-']").forEach(function (el) { el.play().catch(function () {}); });
    window._iosAudioUnlocked = true;
    gate.classList.add("hidden");
    var askMic = function () {
      if (typeof window.getMic !== "function") return;
      window.getMic()
        .then(function (stream) {
          if (typeof resumeSfxAfterVoice === "function") resumeSfxAfterVoice();
          if (!roomCode || botMode || spectating) {
            // No room to talk in: never leave the mic live on the home screen.
            stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
            if (window._iosMicStream === stream) window._iosMicStream = null;
            toast("Sound enabled — join a room to use voice");
            return;
          }
          toast("🎤 Microphone allowed");
          if (typeof startVoice === "function") startVoice();
        }).catch(function (e) {
          if (typeof resumeSfxAfterVoice === "function") resumeSfxAfterVoice();
          window._micDeniedAt = Date.now();
          toast("🎤 Microphone not allowed: " + (e && e.name || e));
          // Denied mic still joins listen-only so friends can be heard.
          if (typeof startVoice === "function" && roomCode && !botMode && !spectating) startVoice();
        });
    };
    // Still inside the tap's activation window; SFX unlock settles first.
    if (sfxReady && sfxReady.then) sfxReady.then(askMic, askMic); else askMic();
    toast("Sound enabled. Join a room and tap Mic if voice does not start");
  };
})();
