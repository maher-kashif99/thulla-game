/* Runtime patches — split from index.html v12.9. Load order matters: see index.html. */
"use strict";
(function () {
  var meta = document.querySelector('meta[name="viewport"]');
  if (meta) meta.content = "width=device-width, initial-scale=1, viewport-fit=cover";

  /* 1. playersDir was never defined: player list, invites and voice crashed */
  window.playersDir = window.playersDir || {};
  var sig = "", oldApply = applyPlayers;
  applyPlayers = function (snap) {
    // Calibrate server clock BEFORE building playersDir (v12.25):
    // dir was built with an uncalibrated clock, so a phone clock a
    // few minutes ahead read every host offline until the next
    // heartbeat snapshot up to a minute later.
    if (isServerSnap(snap)) snap.forEach(function (d) {
      if (d.id === me.id) noteServerTime(tsMs(d.data().onlineAt));
    });
    var dir = {}, parts = [];
    snap.forEach(function (d) {
      var p = d.data();
      if (!p.name || !p.username) return;
      var eff = effectivePresence(p, d.id);
      var cappedAt = eff.onlineAt;
      var fresh = eff.online;
      dir[d.id] = Object.assign({}, p, {
        onlineAt: cappedAt,
        room: fresh ? eff.room : "",
        roomList: fresh ? eff.roomList : [],
        voice: fresh ? eff.voice : ""
      });
      parts.push([d.id, p.name, p.username || "", fresh ? 1 : 0, dir[d.id].room, (dir[d.id].roomList || []).join("/"), dir[d.id].voice,
        JSON.stringify(p.reserveIgnoreUntil || {}), JSON.stringify(p.reserveIgnoredBy || {}),
        (p.photo || "").length, (p.photo || "").slice(-24), p.equipped || ""].join());
    });
    window.playersDir = dir;
    var next = parts.sort().join("|");
    if (next !== sig) { sig = next; lastOnlineKey = ""; }
    oldApply(snap);
  };

  /* 2. Live games list had no place on screen */
  var box = document.createElement("div");
  box.className = "card-box";
  box.innerHTML = '<h2>👀 Live games</h2><div id="live-games-list" class="scroll-list"></div>';
  $("create-room").closest(".card-box").after(box);
  renderLiveGames();

  /* 4. Starting a bot game while in an online room mixed the two games */
  var oldBots = startBotGame;
  startBotGame = function () {
    if (roomCode && !botMode && !spectating && room && room.status === "playing" &&
        !window._botsConfirmed &&
        !confirm("You are in a playing game. Leave it and play with bots?")) return;
    window._botsConfirmed = false;
    if (roomCode && !botMode) leaveRoom(true);
    clearTimeout(botTimer);
    oldBots();
  };
  $("start-bots").onclick = startBotGame;

  /* 5. Bot chat reply crashed if you left quickly */
  var oldChat = sendChat;
  sendChat = function (where) {
    if (!botMode) { oldChat(where); return; }
    var input0 = $("chat-input-" + where);
  if (!input0 || !input0.value.trim()) return; // empty Send must not arm the rate limit
  if (Date.now() - lastChatSentAt < 1000) { toast("Slow down — wait a second between messages"); return; }
    lastChatSentAt = Date.now();
    var input = $("chat-input-" + where), text = input.value.trim().slice(0, 200), here = room;
    if (!text || !here) return;
    input.value = "";
    function add(from, name, t) {
      if (room !== here) return;
      here.chat = (here.chat || []).concat([{ from: from, name: name, text: t, at: Date.now() }]).slice(-30);
      renderChat();
    }
    add(me.id, me.name || "You", text);
    setTimeout(function () { add("bot1", BOT_NAMES[0], "Nice move! 😄"); }, 1200);
  };

  /* 6. A wrong clock on another phone could lock your cards for a long time */
  var oldSounds = gameSounds;
  gameSounds = function (game) {
    oldSounds(game && Object.assign({}, game, { thullaAt: Date.now() }));
  };

  /* 7. Away removal backup if the player chosen to run it was also offline */
  setInterval(function () {
    if (botMode || spectating || !room || room.status !== "playing" || !turnWatch.since) return;
    var g = room.game; if (!g || g.status !== "playing" || !g.players) return;
    var tp = g.players[g.turn]; if (!tp) return;
    if (turnWatch.key !== roomCode + ":" + g.version + ":" + g.turn || tp.id === me.id) return;
    var rank = g.players.findIndex(function (p) { return p.id === me.id; });
    if (rank < 0 || Date.now() < thullaLockUntil || Date.now() - turnWatch.since < 45000 + rank * 5000) return;
    // Recheck at removal time (this backup previously removed blindly):
    // player back online / room just active / voice connected = present.
    var dir2 = (window.playersDir || {})[tp.id];
    var stillOffline = !(room.players || []).some(function (p) { return p.id === tp.id; }) ||
      !dir2 || serverNow() - tsMs(dir2.onlineAt) > ONLINE_WINDOW_MS;
    var _age2 = Date.now() - (room.updatedAt || room.createdAt || 0);
    var recent2 = _age2 >= 0 && _age2 < 60000; // future updatedAt (fast clock) is not activity
    var voice2 = !!(typeof voicePeers !== "undefined" && voicePeers[tp.id] && voicePeers[tp.id].pc &&
      voicePeers[tp.id].pc.connectionState === "connected");
    if (!stillOffline || recent2 || voice2) { turnWatch = { key: "", since: 0 }; return; }
    turnWatch = { key: "", since: 0 };
    removePlayerFromRoom(roomCode, tp.id, g.version).then(function (removed) {
      if (removed) toast("🚪 " + tp.name + " was away — removed, game continues");
    });
  }, 1000);

  /* 8. Settings during a game got overwritten by the next move */
  var oldSettings = $("open-settings").onclick;
  $("open-settings").onclick = function () {
    if (roomCode) { toast("Leave the room first to change settings"); return; }
    oldSettings();
  };
  $("menu-password").onclick = function () {
    openDrawer(false); $("open-settings").click();
    if (!roomCode && isLoggedIn()) setTimeout(function () { $("settings-current-pin").focus(); }, 150);
  };
  $("menu-home").onclick = function () {
    openDrawer(false);
    if (!isLoggedIn()) { show("setup"); return; }
    if (roomCode) toast("Use the Leave button to exit the room"); else show("home");
  };

  /* 9. Logged-out user stayed online and old listeners kept running */
  var oldLogout = $("menu-logout").onclick;
  $("menu-logout").onclick = function () {
    // Confirm BEFORE tearing down listeners: cancelling must change nothing.
    if (!botMode && roomCode && room && room.status === "playing" && !spectating &&
        !confirm("You are in a playing game. Log out and leave the game?")) { openDrawer(false); return; }
    var id = me.id, epochBefore = sessionEpoch;
    lobbyUnsubs.forEach(function (u) { u(); }); lobbyUnsubs = [];
    oldLogout();
    if (sessionEpoch !== epochBefore && me.id !== id)
      markOfflineNow(id); // session-guarded: never zero a newer session of this account
  };

  /* 10. Card size was saved but never restored */
  var size = localStorage.getItem("thulla-card-size");
  if (size === "s" || size === "l") document.body.classList.add("card-size-" + size);

  /* 12. Bug 52: home/lobby list renders ran on every presence snapshot
     even while those screens were hidden (e.g. during a game). Skip the
     DOM rebuild while hidden, mark dirty, flush when the screen shows.
     Presence/voice logic itself (applyPlayers/connectVoicePeers) is
     untouched — only the list painting is deferred. */
  var dirtyRenders = {};
  function screenVisible(name) {
    var el = $("screen-" + name);
    return !!el && !el.classList.contains("hidden");
  }
  function deferRender(name, screens) {
    if (typeof window[name] !== "function") return;
    var orig = window[name];
    window[name] = function () {
      if (!screens.some(screenVisible)) { dirtyRenders[name] = true; return; }
      dirtyRenders[name] = false;
      return orig.apply(this, arguments);
    };
  }
  deferRender("renderOnline", ["home"]);
  deferRender("renderRooms", ["home"]);
  deferRender("renderLiveGames", ["home"]);
  deferRender("renderInviteList", ["lobby"]);
  deferRender("renderVoice", ["lobby", "game"]);
  var oldShow = show;
  show = function (screen) {
    oldShow(screen);
    ["renderOnline", "renderRooms", "renderLiveGames", "renderInviteList", "renderVoice"]
      .forEach(function (name) {
        if (dirtyRenders[name] && typeof window[name] === "function") {
          dirtyRenders[name] = false; window[name]();
        }
      });
  };

  /* 13. Bug 50: on small screens the keyboard covered the chat input.
     Track the visual viewport height into a CSS var (chat overlay
     sizes to it) and scroll the focused chat input into view. */
  if (window.visualViewport) {
    var setVvh = function () {
      document.documentElement.style.setProperty("--vvh", window.visualViewport.height + "px");
    };
    window.visualViewport.addEventListener("resize", setVvh);
    setVvh();
  }
  document.addEventListener("focusin", function (e) {
    var t = e.target;
    if (!t || !/^(dm-input|chat-input-)/.test(t.id || "")) return;
    setTimeout(function () {
      try { t.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (err) {}
    }, 250);
  });

  /* 11. Long messages vanished too fast and toasts cut each other off */
  var timer;
  toast = function (msg) {
    var t = $("toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(timer);
    timer = setTimeout(function () { t.classList.remove("show"); }, Math.max(2600, msg.length * 60));
  };
})();

