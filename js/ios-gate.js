/* iOS sound gate — split from index.html v12.9. Load order matters: see index.html. */
(function () {
  var isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!isIOS) return;
  var gate = document.getElementById("sound-gate");
  gate.classList.remove("hidden");
  document.getElementById("sound-gate-btn").onclick = function () {
    // Everything that needs the tap's user-activation must START
    // synchronously in this handler. Safari can refuse getUserMedia /
    // audio play() that only begins after an awaited promise (the old
    // code asked for the mic after the SFX-unlock promise settled, then
    // stopped the stream on the home screen; the later auto-start in a
    // room ran with no gesture at all, Safari blocked the mic, and the
    // iPad ended up listen-only: peer ✅, friends heard, iPad silent).
    try { ensureAudio(); } catch (e) {}
    if (typeof unlockGameSounds === "function") unlockGameSounds();
    if (typeof window.unlockVoiceAudioPool === "function") window.unlockVoiceAudioPool();
    document.querySelectorAll("audio[id^='voice-audio-']").forEach(function (el) { el.play().catch(function () {}); });
    window._iosAudioUnlocked = true;
    gate.classList.add("hidden");
    if (typeof window.getMic !== "function") return;
    window.getMic() // synchronous call inside the gesture; promise settles later
      .then(function (stream) {
        if (document.hidden) return; // late grant already stopped by getMic; do not prime in background
        window._micDeniedAt = 0; // a granted mic must not look denied to startVoice
        if (typeof resumeSfxAfterVoice === "function") resumeSfxAfterVoice();
        if (!roomCode || botMode || spectating) {
          // Keep the gesture-acquired stream primed (track disabled, so
          // nothing is captured or sent) for the room auto-start to reuse
          // via getMic(). Stopping it here forced a second, gesture-less
          // getUserMedia in the room, which Safari blocks. Expire the
          // primed stream if no room/voice starts within 3 minutes.
          stream.getAudioTracks().forEach(function (t) { t.enabled = false; });
          window._iosMicStream = stream;
          if (typeof window.armPrimedMicExpiry === "function") {
            window.armPrimedMicExpiry(stream, 180000);
          } else {
            if (window._iosMicPrimeTimer) clearTimeout(window._iosMicPrimeTimer);
            window._iosMicPrimeTimer = setTimeout(function () {
              if (!voiceOn && window._iosMicStream === stream) {
                stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
                window._iosMicStream = null;
              }
            }, 180000);
          }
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
    toast("Sound enabled. Join a room and tap Mic if voice does not start");
  };
})();
