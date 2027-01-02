/* Wiring, drawer, bot options, shop, boot — split from index.html v12.9. Load order matters: see index.html. */
"use strict";
function validUsername(u) { return /^[a-z0-9_]{3,16}$/.test(u); }
/* Deleting the old username after a rename used to fail silently, leaving
   the old login alive. Retry, remember it across restarts, and report if it
   still cannot be removed. Never deletes the current username. */
function deleteOldUsername(oldUsername, attempt) {
  if (!oldUsername || oldUsername === me.username) {
    try { localStorage.removeItem("thulla-pending-username-delete"); } catch (e) {}
    return;
  }
  attempt = attempt || 0;
  try { localStorage.setItem("thulla-pending-username-delete", oldUsername); } catch (e) {}
  var ref = db.collection("usernames").doc(oldUsername);
  db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) return;
      if (doc.data().playerId !== me.id) return; // not ours any more: leave it
      tx.delete(ref);
    });
  }).then(function () {
    try {
      if (localStorage.getItem("thulla-pending-username-delete") === oldUsername)
        localStorage.removeItem("thulla-pending-username-delete");
    } catch (e) {}
  }).catch(function () {
    if (attempt < 2) setTimeout(function () { deleteOldUsername(oldUsername, attempt + 1); }, 2000 * (attempt + 1));
    else toast("Settings saved, but old username @" + oldUsername + " could not be removed yet. It will be retried automatically.");
  });
}
function retryPendingUsernameDelete() {
  var old = null;
  try { old = localStorage.getItem("thulla-pending-username-delete"); } catch (e) {}
  if (old && me.username && old !== me.username) deleteOldUsername(old, 0);
}
function claimUsername(username, pin, ownerId, ownerUsername) {
  ownerId = ownerId || me.id; ownerUsername = ownerUsername || me.username;
  var hashPromise = pin ? pinHash(pin)
    : db.collection("usernames").doc(ownerUsername).get({ source: "server" })
        .then(function (d) {
          if (!d.exists) throw new Error("Please enter a new password");
          return d.data().pinHash;
        });
  return hashPromise.then(function (hash) {
    var ref = db.collection("usernames").doc(username);
    return db.runTransaction(function (tx) {
      return tx.get(ref).then(function (doc) {
        if (doc.exists && doc.data().playerId !== ownerId) {
          throw new Error("That username is already taken. Please choose another.");
        }
        tx.set(ref, { playerId: ownerId, pinHash: hash, createdAt: serverNow() });
      });
    });
  });
}
function refreshDrawerProfile() {
  var el = $("drawer-profile"); if (!el) return;
  var logged = isLoggedIn();
  el.innerHTML = logged ? "<b>" + esc(me.name) + "</b> · @" + esc(me.username)
    : "<b>Guest</b> — sign in to play online";
  ["menu-home","menu-settings","menu-password","menu-shop","menu-logout"].forEach(function (id) {
    var b = $(id); if (b) b.classList.toggle("hidden", !logged);
  });
}
function clearPasswordFields() {
  ["setup-pin","login-pin","settings-pin","settings-current-pin","settings-pin-confirm"].forEach(function (id) { var el=$(id); if(el) el.value=""; });
}
function finishSetup() {
  resetHeartbeatSig();
  clearPasswordFields(); refreshDrawerProfile();
  if (typeof retryPendingUsernameDelete === "function") retryPendingUsernameDelete();
  saveMe(); heartbeat(); listenLobbyData(); renderMyProfile(); show("home"); pollLobbyData();
  if (typeof loadCloudProfile === "function") loadCloudProfile();
  toast("Welcome! Your ID is @" + me.username);
  var inviteCode = window._pendingRoom; window._pendingRoom = null;
  if (inviteCode) { try { history.replaceState(null, "", location.pathname); } catch (e) {} if (!roomCode) joinRoom(inviteCode); }
}
$("setup-create").onclick = function () {
  if (busy.auth) return;
  var name = $("setup-name").value.trim();
  var username = $("setup-username").value.trim().toLowerCase();
  var pin = $("setup-pin").value.trim();
  if (!name) { toast("Please enter your name"); return; }
  if (/^[A-Za-z0-9]{6}$/.test(name) && /[0-9]/.test(name)) {
    toast("That looks like a room code, not a name. Please enter your name."); return;
  }
  if (!validUsername(username)) {
    toast("Username must be 3–16 characters: lowercase letters, numbers or _"); return;
  }
  if (pin.length < 4) { toast("Password must be at least 4 characters"); return; }
  busy.auth = true; $("setup-create").disabled = true;
  claimUsername(username, pin).then(function () {
    // Migrate guest bot progress into the new account, only if the new
    // account has no stats/shop of its own yet.
    try {
      var guestStats = profileGet("thulla-stats-guest");
      var targetStats = profileGet("thulla-stats-" + username);
      var targetEmpty = true;
      try { var _ts = JSON.parse(targetStats || "{}"); targetEmpty = !(_ts.games || _ts.points || _ts.wins); } catch (e) {}
      if (guestStats && targetEmpty) {
        profileSet("thulla-stats-" + username, guestStats);
        profileRemove("thulla-stats-guest");
      }
      var guestShop = profileGet("thulla-shop-guest");
      var targetShop = profileGet("thulla-shop-" + username);
      var shopEmpty = true;
      try { shopEmpty = !Object.keys(JSON.parse(targetShop || "{}")).filter(function(k){return k!=="updatedAt";}).length; } catch (e) {}
      if (guestShop && shopEmpty) {
        profileSet("thulla-shop-" + username, guestShop);
        profileRemove("thulla-shop-guest");
      }
    } catch (e) {}
    me.name = name;
    if (pendingPhoto) me.photo = pendingPhoto;
    me.username = username; pendingPhoto = "";
    markProfileDirty(); // migrated guest progress syncs to cloud
finishSetup();
  }).catch(function (e) { toast(e.message || "Registration failed. Please check your connection."); })
  .finally(function () { busy.auth = false; $("setup-create").disabled = false; });
};
$("tab-register").onclick = function () {
  $("register-box").classList.remove("hidden");
  $("login-box").classList.add("hidden");
  $("tab-register").classList.remove("secondary");
  $("tab-signin").classList.add("secondary");
};
$("tab-signin").onclick = function () {
  $("login-box").classList.remove("hidden");
  $("register-box").classList.add("hidden");
  $("tab-signin").classList.remove("secondary");
  $("tab-register").classList.add("secondary");
};
$("login-btn").onclick = function () {
  if (busy.auth) return;
  var username = $("login-username").value.trim().toLowerCase();
  var pin = $("login-pin").value.trim();
  if (!validUsername(username) || pin.length < 4) {
    toast("Please enter a valid username and password"); return;
  }
  busy.auth = true; $("login-btn").disabled = true;
  pinHash(pin).then(function (hash) {
    return db.collection("usernames").doc(username).get({ source: "server" })
      .then(function (doc) {
        if (!doc.exists) throw new Error("No account found with that username");
        if (doc.data().pinHash !== hash) throw new Error("Incorrect password");
        me.id = doc.data().playerId; me.username = username;
        return db.collection("players").doc(me.id).get({ source: "server" });
      }).then(function (pdoc) {
        var p = pdoc.exists ? pdoc.data() : {};
        me.name = p.name || username; me.photo = p.photo || "";
        finishSetup();
      });
  }).catch(function (e) { toast(e.message || "Sign-in failed. Please check your connection."); })
  .finally(function () { busy.auth = false; $("login-btn").disabled = false; });
};
$("open-settings").onclick = function () {
  if (!requireLogin()) return;
  pendingPhoto = "";
  $("settings-name").value = me.name;
  $("settings-username").value = me.username;
  $("settings-pin").value = "";
  $("settings-avatar").innerHTML = avatarHtml(me.name, me.photo, true);
  show("settings");
};
$("settings-back").onclick = function () { show(isLoggedIn() ? "home" : "setup"); };
$("settings-save").onclick = function () {
  if (busy.settings) return;
  if (!requireLogin()) return;
  var epoch = sessionEpoch, myId = me.id;
  var name = $("settings-name").value.trim();
  var username = $("settings-username").value.trim().toLowerCase();
  var pin = $("settings-pin").value.trim();
  var pinConfirm = ($("settings-pin-confirm") || {}).value ? $("settings-pin-confirm").value.trim() : "";
  var currentPin = ($("settings-current-pin") || {}).value ? $("settings-current-pin").value.trim() : "";
  if (!name) { toast("Name cannot be empty"); return; }
  if (!validUsername(username)) {
    toast("Username must be 3–16 characters: lowercase letters, numbers or _"); return;
  }
  if (pin && pin.length < 4) { toast("Password must be at least 4 characters"); return; }
  if (pin && pin !== pinConfirm) { toast("New passwords do not match"); return; }
  var oldUsername = me.username;
  busy.settings = true; $("settings-save").disabled = true;
  var settingsDone = function () { busy.settings = false; $("settings-save").disabled = false; };
  var apply = function () {
    if (epoch !== sessionEpoch || me.id !== myId) { settingsDone(); return; }
    if (username !== oldUsername && oldUsername) {
      [["thulla-stats-", oldUsername], ["thulla-shop-", oldUsername]].forEach(function (pair) {
        var val = profileGet(pair[0] + pair[1]);
        if (val && !profileGet(pair[0] + username)) profileSet(pair[0] + username, val);
      });
    }
    me.name = name; me.username = username;
    if (pendingPhoto) me.photo = pendingPhoto;
    pendingPhoto = ""; saveMe(); resetHeartbeatSig(); heartbeat(); renderMyProfile(); refreshDrawerProfile();
    clearPasswordFields(); settingsDone();
    show("home"); toast("Settings saved");
  };
  var proceed = function () {
    if (username !== oldUsername || pin) {
      claimUsername(username, pin || null, myId, oldUsername).then(function () {
        if (epoch !== sessionEpoch || me.id !== myId) { settingsDone(); return; }
        apply();
        if (username !== oldUsername && oldUsername) deleteOldUsername(oldUsername, 0);
      }).catch(function (e) { settingsDone(); if (epoch === sessionEpoch) toast(e.message || "Could not save. Please try again."); });
    } else apply();
  };
  if (pin || username !== oldUsername) {
    if (!currentPin) { settingsDone(); toast("Enter your current password to change password/username"); return; }
    pinHash(currentPin).then(function (hash) {
      return db.collection("usernames").doc(oldUsername).get({ source: "server" }).then(function (doc) {
        if (epoch !== sessionEpoch || me.id !== myId) { settingsDone(); return; }
        if (!doc.exists || doc.data().pinHash !== hash) throw new Error("Current password is incorrect");
        proceed();
      });
    }).catch(function (e) { settingsDone(); if (epoch === sessionEpoch) toast(e.message || "Could not verify current password"); });
  } else proceed();
};
/* Enter key submits register / sign-in / settings / join-code forms. */
[["setup-name","setup-create"],["setup-username","setup-create"],["setup-pin","setup-create"],
 ["login-username","login-btn"],["login-pin","login-btn"],
 ["settings-name","settings-save"],["settings-username","settings-save"],
 ["settings-current-pin","settings-save"],["settings-pin","settings-save"],
 ["settings-pin-confirm","settings-save"],["join-code","join-room"]].forEach(function (pair) {
  var el = $(pair[0]); if (!el) return;
  el.addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); var b = $(pair[1]); if (b && !b.disabled) b.click(); }
  });
});
wirePhotoInput("settings-photo", "settings-avatar");
window.selectedGameType = "thulla"; window.selectedPrivate = false;
function paintCreateOptions() {
  $("game-thulla").className = window.selectedGameType === "thulla" ? "" : "secondary";
  $("game-bluff").className = window.selectedGameType === "bluff" ? "" : "secondary";
  $("room-open").className = !window.selectedPrivate ? "" : "secondary";
  $("room-private").className = window.selectedPrivate ? "" : "secondary";
  $("room-type-note").textContent = window.selectedPrivate
    ? "Private room will NOT show in the list. Only invite code / invite can join."
    : "Open room will show in the Open rooms list.";
  $("create-room").textContent = "Create " + (window.selectedPrivate ? "Private " : "Open ") +
    (window.selectedGameType === "bluff" ? "Bluff" : "Thulla") + " Room";
}
$("game-thulla").onclick = function () { window.selectedGameType = "thulla"; paintCreateOptions(); };
$("game-bluff").onclick = function () { window.selectedGameType = "bluff"; paintCreateOptions(); };
$("room-open").onclick = function () { window.selectedPrivate = false; paintCreateOptions(); };
$("room-private").onclick = function () { window.selectedPrivate = true; paintCreateOptions(); };
paintCreateOptions();
$("create-room").onclick = function () { if (window.primeMicFromGesture) primeMicFromGesture(); createRoom(); };
document.querySelectorAll("[data-cardsize]").forEach(function (b) {
  b.onclick = function () {
    var size = b.getAttribute("data-cardsize");
    document.body.classList.remove("card-size-s", "card-size-l");
    if (size !== "m") document.body.classList.add("card-size-" + size);
    localStorage.setItem("thulla-card-size", size);
  };
});
(function () {
  document.body.classList.remove("card-size-s", "card-size-l"); // Medium is the standard size
})();
/* Notifications are on by default — there is no toggle button. Browsers
   still need one permission grant, so ask on the first tap/click (a user
   gesture Safari/Chrome accept) instead of a settings button. If the user
   already granted or denied, this never prompts again. */
(function () {
  if (!("Notification" in window) || Notification.permission !== "default") return;
  var asked = false;
  function askNotifyPermission() {
    if (asked) return;
    asked = true;
    document.removeEventListener("pointerdown", askNotifyPermission, true);
    try {
      var req = Notification.requestPermission();
      if (req && req.catch) req.catch(function () {});
    } catch (e) {}
  }
  document.addEventListener("pointerdown", askNotifyPermission, true);
})();
/* ---------- side drawer menu ---------- */
function openDrawer(open) {
  $("drawer").classList.toggle("open", open);
  $("drawer-overlay").classList.toggle("open", open);
  if (open) refreshDrawerProfile();
}
$("menu-btn").onclick = function () { openDrawer(true); };
$("drawer-overlay").onclick = function () { openDrawer(false); };
$("menu-home").onclick = function () { openDrawer(false); if (!requireLogin()) return; if (!roomCode) show("home"); };
$("menu-settings").onclick = function () { openDrawer(false); $("open-settings").click(); };
$("menu-password").onclick = function () {
  openDrawer(false); $("open-settings").click();
  setTimeout(function () { $("settings-current-pin").focus(); }, 150);
  toast("Enter current + new password and tap Save Settings");
};
var pr = $("players-refresh"); if (pr) pr.onclick = function () { heartbeat(); pollLobbyData(); toast("Refreshing players…"); };
$("menu-bots").onclick = function () { openDrawer(false); openBotOptions(); };
var ms = $("menu-shop"); if (ms) ms.onclick = function () { openDrawer(false); if (!requireLogin()) return; renderShop(); $("shop-overlay").classList.remove("hidden"); $("shop-overlay").style.display = "block"; };
var sc = $("shop-close"); if (sc) sc.onclick = function () { $("shop-overlay").style.display = "none"; };
function openHowTo() { var o = $("howto-overlay"); o.classList.remove("hidden"); var c = o.querySelector(".howto-card"); if (c) { c.style.animation = "none"; void c.offsetWidth; c.style.animation = ""; } }
function closeHowTo() { $("howto-overlay").classList.add("hidden"); }
$("menu-howto").onclick = function () { openDrawer(false); openHowTo(); };
$("howto-close").onclick = closeHowTo;
$("howto-ok").onclick = closeHowTo;
$("howto-overlay").onclick = function (e) { if (e.target === $("howto-overlay")) closeHowTo(); };
document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeHowTo(); });
$("mic-btn-lobby").onclick = toggleMic;
$("mic-btn-game").onclick = toggleMic;
$("speaker-btn-lobby").onclick = toggleSpeaker;
$("speaker-btn-game").onclick = toggleSpeaker;
$("join-room").onclick = function () { if (window.primeMicFromGesture) primeMicFromGesture(); joinRoom($("join-code").value); };
$("start-game").onclick = startGame;
function setBluffDecks(n) {
  if (window._creatingRoom) { toast("Room is being created…"); return; }
  if (!roomCode || !isHost() || !room || room.status !== "lobby" || room.gameType !== "bluff") return;
  db.collection("rooms").doc(roomCode).update({ bluffDecks: n, updatedAt: serverNow() })
    .then(function () { toast(n === 2 ? "2 decks (104 cards) selected" : "1 deck (52 cards) selected"); })
    .catch(function () { toast("Could not save deck choice. Check internet."); });
}
$("bluff-deck-1").onclick = function () { setBluffDecks(1); };
$("bluff-deck-2").onclick = function () { setBluffDecks(2); };
$("play-again").onclick = playAgain;
var ga = $("menu-get-apk"); if (ga) ga.onclick = function () { openDrawer(false); toast("Downloading APK…"); window.location.href = "https://github.com/maher-kashif99/thulla-game/raw/main/Thulla-Game.apk"; };
$("menu-logout").onclick = function () {
  openDrawer(false);
  sessionEpoch++; // invalidate in-flight settings/create/join work
  resetHeartbeatSig();
  if (roomCode) leaveRoom(true);
  stopVoice();
  ["thulla-id","thulla-name","thulla-username","thulla-photo","thulla-last-room"]
    .forEach(function (k) { profileRemove(k); });
  me = { id: "p" + Math.random().toString(36).slice(2, 10), name: "", username: "", photo: "" };
  pendingPhoto = ""; selectedCard = null; invitedIds = {}; invitedUntil = {}; requestedRooms = {}; requestCooldownUntil = {}; reservedIds = {}; reservedUntil = {}; joinRequests = [];
  allPlayers = []; onlinePlayers = []; openRooms = []; liveGames = [];
  window.playersDir = {}; playersLoaded = false; lastOnlineKey = "";
  currentInvite = null; window._pendingInvites = {}; $("invite-pop").classList.add("hidden");
  window._handledJoinReq = {}; window._answeringReq = {}; window._joiningCode = null;
  window._createPrev = null; window._acceptRetries = {};
  dmThreads = {}; profileOpenId = ""; closeProfile(); closeChat(); closeInbox(); renderDmBadge();
  clearPasswordFields(); refreshDrawerProfile();
  toast("Logged out");
  show("setup");
};
$("leave-lobby").onclick = function () { leaveRoom(true); };
$("refresh-lobby").onclick = function () { heartbeat(); pollLobbyData(); pollRoom(); toast("Refreshed"); };
$("leave-game").onclick = function () { if (!botMode && !spectating && room && room.status === "playing" && !confirm("Leave this game? You will be removed, your cards will be discarded, and the remaining players will continue. No bot will play for you.")) return; leaveRoom(true); };
$("result-home").onclick = function () { leaveRoom(true); };
$("copy-code").onclick = function () {
  if (!roomCode || window._creatingRoom) { toast("Room is being created…"); return; }
  if (room && room.private && room.hostId !== me.id) { toast("Only the host can share this private room"); return; }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(roomCode).then(function () {
      toast("Code copied: " + roomCode);
    }).catch(function () { toast("Room code: " + roomCode); });
  } else toast("Room code: " + roomCode);
};
$("share-code").onclick = function () {
  if (!roomCode || window._creatingRoom) { toast("Room is being created…"); return; }
  if (room && room.private && room.hostId !== me.id) {
    toast("Only the host can share this private room"); return;
  }
  var text = "Join my " + (room && room.gameType === "bluff" ? "Bluff" : "Thulla") + " game! Open https://maher-kashif99.github.io/thulla-game/?room=" +
    roomCode + " or enter room code: " + roomCode;
  if (navigator.share) navigator.share({ title: "Thulla Game", text: text }).catch(function () {});
  else if (navigator.clipboard) { navigator.clipboard.writeText(text); toast("Invite copied — paste it to friends"); }
};
$("invite-accept").onclick = function () {
  if (window.primeMicFromGesture) primeMicFromGesture();
  if (!currentInvite) return;
  var inv = currentInvite;
  if (serverNow() >= (inv.expiresAt || inv.createdAt + INVITE_TTL_MS)) {
    currentInvite = null; $("invite-pop").classList.add("hidden");
    db.collection("invites").doc(inv.id).update({ status: "expired" }).catch(function () {});
    if (window._pendingInvites) delete window._pendingInvites[inv.id];
    toast("Invite expired"); showNextInvite(); return;
  }
  $("invite-pop").classList.add("hidden");
  currentInvite = null;
  // Accepting must not leave DM/profile/inbox overlays over the room.
  if (typeof closeChat === "function") closeChat();
  if (typeof closeProfile === "function") closeProfile();
  if (typeof closeInbox === "function") closeInbox();
  openDrawer(false);
  ["howto-overlay","shop-overlay"].forEach(function (id) { var o = $(id); if (o) { o.classList.add("hidden"); o.style.display = "none"; } });
  var _bo = document.getElementById("bot-options-overlay"); if (_bo) _bo.remove();
  var done = function (ok) {
    if (ok) {
      db.collection("invites").doc(inv.id).update({ status: "accepted" }).catch(function () {});
      if (window._pendingInvites) delete window._pendingInvites[inv.id];
    } else if (serverNow() < (inv.expiresAt || inv.createdAt + INVITE_TTL_MS) &&
        (busy.join || busy.create)) {
      // Join could not even start (busy): keep the invite and retry
      // showing it shortly instead of consuming it.
      if (window._pendingInvites) window._pendingInvites[inv.id] = inv;
      setTimeout(showNextInvite, 3000);
      return;
    } else {
      // Join failed (full/started/gone): do not pop the same invite
      // straight back up in a loop. Dismiss it locally; the sender
      // sees it expire.
      if (typeof dismissInviteLocally === "function") dismissInviteLocally(inv.id, inv.expiresAt, inv.token || "");
      if (window._pendingInvites) delete window._pendingInvites[inv.id];
    }
    showNextInvite();
  };
  if (inv.type === "reservation" && !inv.roomCode) {
    if (roomCode || botMode || spectating) leaveRoom(true);
    toast(inv.fromName + " is waiting for you"); done(true);
  } else {
    // joinRoom validates the target first and only then leaves the
    // current room: a full/started/deleted target must not strand us.
    joinRoom(inv.roomCode, { skipConfirm: true, viaInvite: true, inviteFromId: inv.fromId }).then(done);
  }
};
$("invite-decline").onclick = function () {
  $("invite-pop").classList.add("hidden");
  if (currentInvite) {
    var inv = currentInvite; currentInvite = null;
    if (inv.type === "reservation" && inv.fromId) {
      var until = serverNow() + RESERVE_IGNORE_MS;
      db.collection("invites").doc(inv.id).update({
        status: "ignored", ignoredAt: serverNow(), ignoreUntil: until
      }).catch(function () {});
      var mineUpd = {}; mineUpd["reserveIgnoreUntil." + inv.fromId] = until;
      db.collection("players").doc(me.id).update(mineUpd).catch(function () {
        var mine = {}; mine[inv.fromId] = until;
        db.collection("players").doc(me.id).set({ reserveIgnoreUntil: mine }, { merge: true }).catch(function () {});
      });
      var theirsUpd = {}; theirsUpd["reserveIgnoredBy." + me.id] = until;
      db.collection("players").doc(inv.fromId).update(theirsUpd).catch(function () {
        var theirs = {}; theirs[me.id] = until;
        db.collection("players").doc(inv.fromId).set({ reserveIgnoredBy: theirs }, { merge: true }).catch(function () {});
      });
      toast("Ignored — this player cannot reserve you for 10 minutes");
    } else {
      db.collection("invites").doc(inv.id).update({ status: "declined" }).catch(function () {});
    }
    if (window._pendingInvites) delete window._pendingInvites[inv.id];
    // Local dismiss too: if the decline write fails, the listener must
    // not pop the same invite straight back up.
    if (typeof dismissInviteLocally === "function") dismissInviteLocally(inv.id, inv.expiresAt, inv.token || "");
    showNextInvite();
  }
};


/* ---------- bot options (menu) ---------- */
function openBotOptions() {
  var old = $("bot-options-overlay"); if (old) old.remove();
  var ov = document.createElement("div");
  ov.id = "bot-options-overlay";
  ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:97;overflow:auto;padding:18px";
  ov.innerHTML = '<div class="card-box" style="max-width:440px;margin:30px auto">' +
    '<h2>🤖 Play with Bots</h2><div class="empty" style="text-align:left">Choose game:</div>' +
    '<div class="row" style="margin:8px 0"><button id="bo-thulla" style="flex:1">♠ Thulla</button>' +
    '<button id="bo-bluff" class="secondary" style="flex:1">🃏 Bluff</button></div>' +
    '<div class="row hidden" id="bo-deck-row" style="margin:8px 0">' +
    '<button id="bo-deck-1" style="flex:1">1 Deck (52)</button><button id="bo-deck-2" class="secondary" style="flex:1">2 Decks (104)</button></div>' +
    '<div class="empty" style="text-align:left">How many bots?</div><div class="row" id="bo-count" style="margin:8px 0"></div>' +
    '<div class="empty" style="text-align:left">Difficulty:</div><div class="row" id="bo-level" style="margin:8px 0"></div>' +
    '<button id="bo-start">Start Bot Game</button><button id="bo-close" class="secondary">Cancel</button></div>';
  document.body.appendChild(ov);
  function paint() {
    $("bo-thulla").className = window.botGameType === "bluff" ? "secondary" : "";
    $("bo-bluff").className = window.botGameType === "bluff" ? "" : "secondary";
    $("bo-thulla").style.flex = "1"; $("bo-bluff").style.flex = "1";
    $("bo-deck-row").classList.toggle("hidden", window.botGameType !== "bluff");
    $("bo-deck-1").className = window.botBluffDecks === 2 ? "secondary" : "";
    $("bo-deck-2").className = window.botBluffDecks === 2 ? "" : "secondary";
    $("bo-deck-1").style.flex = "1"; $("bo-deck-2").style.flex = "1";
    var ch = ""; for (var n = 1; n <= 7; n++) ch += '<button class="small' + (n === botCount ? "" : " secondary") + '" data-bo-bots="' + n + '" style="flex:1">' + n + "</button>";
    $("bo-count").innerHTML = ch;
    $("bo-count").querySelectorAll("[data-bo-bots]").forEach(function (b) {
      b.onclick = function () { botCount = parseInt(b.getAttribute("data-bo-bots"), 10); paint(); };
    });
    $("bo-level").innerHTML = [["easy","Easy"],["medium","Medium"],["hard","Hard"]].map(function (l) {
      return '<button class="small' + (window.botLevel === l[0] ? "" : " secondary") + '" data-bo-level="' + l[0] + '" style="flex:1">' + l[1] + "</button>";
    }).join("");
    $("bo-level").querySelectorAll("[data-bo-level]").forEach(function (b) {
      b.onclick = function () { window.botLevel = b.getAttribute("data-bo-level"); localStorage.setItem("thulla-bot-level", window.botLevel); paint(); };
    });
  }
  $("bo-thulla").onclick = function () { window.botGameType = "thulla"; localStorage.setItem("thulla-bot-game", "thulla"); paint(); };
  $("bo-bluff").onclick = function () { window.botGameType = "bluff"; localStorage.setItem("thulla-bot-game", "bluff"); paint(); };
  $("bo-deck-1").onclick = function () { window.botBluffDecks = 1; localStorage.setItem("thulla-bot-bluff-decks", "1"); paint(); };
  $("bo-deck-2").onclick = function () { window.botBluffDecks = 2; localStorage.setItem("thulla-bot-bluff-decks", "2"); paint(); };
  $("bo-close").onclick = function () { ov.remove(); };
  ov.onclick = function (e) { if (e.target === ov) ov.remove(); };
  $("bo-start").onclick = function () {
    if (roomCode && !botMode && !spectating && room && room.status === "playing" &&
        !confirm("You are in a playing game. Leave it and play with bots?")) return;
    window._botsConfirmed = true; ov.remove(); startBotGame();
  };
  paint();
}
/* ---------- bot picker ---------- */
(function () {
  var row = $("bot-count-row");
  if (!row) return;
  var html = "";
  for (var n = 1; n <= 7; n++) {
    html += '<button class="small' + (n === botCount ? "" : " secondary") +
      '" data-bots="' + n + '" style="flex:1">' + n + "</button>";
  }
  row.innerHTML = html;
  row.querySelectorAll("[data-bots]").forEach(function (b) {
    b.onclick = function () {
      botCount = parseInt(b.getAttribute("data-bots"), 10);
      row.querySelectorAll("[data-bots]").forEach(function (x) {
        x.classList.toggle("secondary", x !== b);
      });
    };
  });
  var lrow = $("bot-level-row");
  if (lrow) {
    var levels = [["easy", "Easy"], ["medium", "Medium"], ["hard", "Hard"]];
    lrow.innerHTML = levels.map(function (l) {
      return '<button class="small' + (window.botLevel === l[0] ? "" : " secondary") + '" data-level="' + l[0] + '" style="flex:1">' + l[1] + "</button>";
    }).join("");
    lrow.querySelectorAll("[data-level]").forEach(function (b) {
      b.onclick = function () {
        window.botLevel = b.getAttribute("data-level");
        localStorage.setItem("thulla-bot-level", window.botLevel);
        lrow.querySelectorAll("[data-level]").forEach(function (x) { x.classList.toggle("secondary", x !== b); });
      };
    });
  }
  window.botGameType = localStorage.getItem("thulla-bot-game") || "thulla";
window.botBluffDecks = localStorage.getItem("thulla-bot-bluff-decks") === "2" ? 2 : 1;
function renderBotGameSelect() {
  $("bot-game-thulla").className = window.botGameType === "thulla" ? "" : "secondary";
  $("bot-game-bluff").className = window.botGameType === "bluff" ? "" : "secondary";
  $("bot-game-thulla").style.flex = "1"; $("bot-game-bluff").style.flex = "1";
  var dr = $("bot-deck-row");
  if (dr) {
    dr.classList.toggle("hidden", window.botGameType !== "bluff");
    $("bot-deck-1").className = window.botBluffDecks === 1 ? "" : "secondary";
    $("bot-deck-2").className = window.botBluffDecks === 2 ? "" : "secondary";
    $("bot-deck-1").style.flex = "1"; $("bot-deck-2").style.flex = "1";
  }
}
$("bot-deck-1").onclick = function () { window.botBluffDecks = 1; localStorage.setItem("thulla-bot-bluff-decks", "1"); renderBotGameSelect(); };
$("bot-deck-2").onclick = function () { window.botBluffDecks = 2; localStorage.setItem("thulla-bot-bluff-decks", "2"); renderBotGameSelect(); };
$("bot-game-thulla").onclick = function () { window.botGameType = "thulla"; localStorage.setItem("thulla-bot-game", "thulla"); renderBotGameSelect(); };
$("bot-game-bluff").onclick = function () { window.botGameType = "bluff"; localStorage.setItem("thulla-bot-game", "bluff"); renderBotGameSelect(); };
renderBotGameSelect();
$("start-bots").onclick = startBotGame;
})();


/* ---------- shop ---------- */
var SHOP_ITEMS = [
  { id: "frame-royal", name: "Royal Crown Frame", icon: "👑", price: 0, desc: "Golden crown frame around your photo" },
  { id: "frame-gold", name: "Gold Frame", icon: "🖼️", price: 50, desc: "Shiny gold ring around your photo" },
  { id: "frame-neon", name: "Neon Frame", icon: "💜", price: 150, desc: "Purple neon ring around your photo" },
  { id: "avatar-crown", name: "Crown Avatar", icon: "👑", price: 75, desc: "Crown badge on your profile" },
  { id: "avatar-fire", name: "Fire Avatar", icon: "🔥", price: 250, desc: "Fire badge on your profile" },
  { id: "sound-special", name: "Special Thulla Sound", icon: "🔊", price: 100, desc: "Funny special sound on every thulla" },
  { id: "frame-spider", name: "Spider Frame", icon: "🕷️", price: 120, desc: "Red and blue hero web frame" },
  { id: "frame-diamond", name: "Diamond Frame", icon: "💎", price: 200, desc: "Sparkling diamond frame" },
  { id: "avatar-ninja", name: "Ninja Avatar", icon: "🥷", price: 90, desc: "Silent ninja badge" },
  { id: "avatar-dragon", name: "Dragon Avatar", icon: "🐉", price: 180, desc: "Legendary dragon badge" },
  { id: "avatar-king", name: "King Avatar", icon: "🤴", price: 150, desc: "Royal king badge" },
  { id: "avatar-hero", name: "Super Hero Avatar", icon: "🦸", price: 160, desc: "Super hero badge" }
];
function shopKey() { return "thulla-shop-" + (me.username || "guest"); }
function shopState() { try { return JSON.parse(profileGet(shopKey()) || "{}"); } catch (e) { return {}; } }
function shopStateFor(username) { try { return JSON.parse(profileGet("thulla-shop-" + (username || "guest")) || "{}"); } catch (e) { return {}; } }
function saveShop(st) {
  if (st.equipped === "frame-royal" && me.username !== "kashif99") st.equipped = "";
  st.updatedAt = serverNow();
  profileSet(shopKey(), JSON.stringify(st));
  if (me.id && me.username) { var _dk = profileDirtyKey();
    db.collection("players").doc(me.id).set({ shop: st, equipped: st.equipped || "" }, { merge: true }).then(function(){ clearProfileDirty(_dk); }).catch(function(){ markProfileDirty(); }); }
}
function loadCloudProfile() {
  if (!me.id || !me.username) return;
  var _epoch = sessionEpoch, _myId = me.id;
  // Unsynced local progress (bot games / disconnect) wins over stale cloud.
  if (!botMode && isProfileDirty()) { syncProfileToCloud(); return; }
  db.collection("players").doc(_myId).get({ source: "server" }).then(function (doc) {
    if (_epoch !== sessionEpoch || me.id !== _myId) return; // account changed mid-fetch
    if (!doc.exists) return;
    var p = doc.data();
    if (p.stats) {
      var local = botStats();
      var cloudAt = Number(p.stats.updatedAt) || 0, localAt = Number(local.updatedAt) || 0;
      if (cloudAt && localAt && cloudAt !== localAt) {
        // Timestamp decides: spending points lowers the balance, so a stale
        // cloud copy with more points must not refund a purchase.
        if (cloudAt > localAt) profileSet(statsKey(), JSON.stringify(p.stats));
        else markProfileDirty();
      } else {
        var cloudNewer = (p.stats.games || 0) > (local.games || 0) ||
          ((p.stats.games || 0) === (local.games || 0) && (p.stats.points || 0) > (local.points || 0));
        if (cloudNewer || !(local.games || local.points)) {
          profileSet(statsKey(), JSON.stringify(p.stats));
        } else if ((local.games || 0) > (p.stats.games || 0)) markProfileDirty();
      }
    }
    if (p.shop) {
      var shop = shopState(), changed = false;
      Object.keys(p.shop).forEach(function (k) {
        if (k === "equipped" || k === "updatedAt") return;
        if (k === "frame-royal" && me.username !== "kashif99") return;
        if (!shop[k]) { shop[k] = p.shop[k]; changed = true; }
      });
      if (shop["frame-royal"] && me.username !== "kashif99") { delete shop["frame-royal"]; changed = true; }
      if (shop.equipped === "frame-royal" && me.username !== "kashif99") { shop.equipped = ""; changed = true; }
      var cloudShopAt = Number(p.shop.updatedAt) || 0, localShopAt = Number(shop.updatedAt) || 0;
      if (p.shop.equipped && !(p.shop.equipped === "frame-royal" && me.username !== "kashif99") && shop[p.shop.equipped] &&
          (!localShopAt || cloudShopAt >= localShopAt)) {
        if (shop.equipped !== p.shop.equipped) { shop.equipped = p.shop.equipped; changed = true; }
      }
      if (cloudShopAt > localShopAt) { shop.updatedAt = cloudShopAt; changed = true; }
      if (changed) profileSet(shopKey(), JSON.stringify(shop));
    }
    renderStats(); renderMyProfile(); applyShopStyle();
  }).catch(function () {});
}
function renderShop() {
  var el = $("shop-list"); if (!el) return;
  window._shopSig = JSON.stringify(shopState()) + ":" + (botStats().points || 0) + ":" + me.username;
  var st = botStats(), shop = shopState();
  el.innerHTML = '<div class="empty" style="text-align:left">Your points: <b>' + (st.points || 0) + '</b></div>' +
    SHOP_ITEMS.filter(function (it) { return it.id !== "frame-royal" || me.username === "kashif99"; }).map(function (it) {
      var owned = shop[it.id], equipped = shop.equipped === it.id;
      var afford = (st.points || 0) >= it.price;
      var btn = equipped ? "Equipped ✓" : owned ? "Equip" : afford ? "Buy • " + it.price + " ⭐" : "Need " + (it.price - (st.points || 0)) + " more ⭐";
      return '<div style="display:inline-block;width:46%;margin:2%;vertical-align:top;background:linear-gradient(160deg,#3b82f6,#1e3a8a);border:2px solid #fbbf24;border-radius:16px;padding:14px;text-align:center;box-sizing:border-box"><div style="font-size:44px">' + it.icon + '</div><div><b style="color:#fff">' + it.name + '</b><div class="sub" style="color:#dbeafe">' + it.desc + '</div></div>' +
        '<button class="small' + (equipped ? "" : " secondary") + '" data-shop="' + it.id + '"' + (!owned && !afford ? " disabled" : "") + '>' + btn + "</button></div>";
    }).join("");
  var inv = $("inventory-list");
  if (inv) {
    var ownedItems = SHOP_ITEMS.filter(function (it) { return shop[it.id] && (it.id !== "frame-royal" || me.username === "kashif99"); });
    inv.innerHTML = ownedItems.length ? ownedItems.map(function (it) {
      return '<div class="player-row"><div style="font-size:26px">' + it.icon + '</div><div class="grow"><b>' + it.name + '</b></div><button class="small' + (shop.equipped === it.id ? "" : " secondary") + '" data-shop="' + it.id + '">' + (shop.equipped === it.id ? "Equipped ✓" : "Equip") + "</button></div>";
    }).join("") : '<div class="empty">No items yet. Buy something from the shop.</div>';
  }
  document.querySelectorAll("[data-shop]").forEach(function (b) {
    b.onclick = function () {
      if (window._shopBusy) return;
      var it = SHOP_ITEMS.find(function (x) { return x.id === b.getAttribute("data-shop"); });
      var shop2 = shopState(), st2 = botStats();
      if (it.id === "frame-royal" && me.username !== "kashif99") { toast("Royal Crown Frame is exclusive"); return; }
      var buying = !shop2[it.id];
      if (buying && (st2.points || 0) < it.price) { toast("Not enough points. Win more games!"); return; }
      var buyerId = me.id, buyerUsername = me.username;
      var buyerStatsKey = statsKey(), buyerShopKey = shopKey(), buyerDirtyKey = profileDirtyKey();
      var prevStats = profileGet(buyerStatsKey), prevShop = profileGet(buyerShopKey);
      if (buying) { st2.points -= it.price; shop2[it.id] = true; }
      shop2.equipped = it.id;
      st2.updatedAt = serverNow(); shop2.updatedAt = st2.updatedAt;
      saveStats(st2);
      profileSet(buyerShopKey, JSON.stringify(shop2));
      window._lastEquippedSync = it.id; // single write below covers equipped too
      renderStats(); renderShop(); applyShopStyle(); renderMyProfile();
      toast(buying ? "Purchased & Applied: " + it.name + " 🎉" : "Applied: " + it.name + " ✓");
      if (!me.id || !me.username) return;
      window._shopBusy = true;
      // One atomic Firestore write: points + ownership + equipped together.
      db.collection("players").doc(buyerId).set({ stats: st2, shop: shop2, equipped: it.id }, { merge: true })
        .then(function () { window._shopBusy = false; clearProfileDirty(buyerDirtyKey); })
        .catch(function () {
          window._shopBusy = false;
          // Roll back the BUYER's captured keys only: if the account
          // changed meanwhile, never write buyer data into another user.
          if (prevStats === null) profileRemove(buyerStatsKey); else profileSet(buyerStatsKey, prevStats);
          if (prevShop === null) profileRemove(buyerShopKey); else profileSet(buyerShopKey, prevShop);
          if (me.username === buyerUsername) {
            window._lastEquippedSync = shopState().equipped || "";
            renderStats(); renderShop(); applyShopStyle(); renderMyProfile();
            toast("Purchase failed — points restored. Please try again.");
          }
        });
    };
  });
}
function applyShopStyle() {
  try { var _eq = shopState().equipped || ""; if (_eq === "frame-royal" && me.username !== "kashif99") _eq = "";
    /* Backoff on failure: applyShopStyle runs every 3s, and resetting
       _lastEquippedSync on error retried the Firestore write every tick
       forever when it kept failing. */
    if (me.id && me.username && window._lastEquippedSync !== _eq &&
        Date.now() - (window._equippedSyncFailAt || 0) > 60000) {
      window._lastEquippedSync = _eq;
      db.collection("players").doc(me.id).set({ equipped: _eq }, { merge: true })
        .catch(function(){ window._lastEquippedSync = undefined; window._equippedSyncFailAt = Date.now(); });
    } } catch (e) {}
  if (me.username === "kashif99") { var _s = shopState(); if (!_s["frame-royal"]) { _s["frame-royal"] = true; _s.equipped = "frame-royal"; saveShop(_s); } }
  var shop = shopState(), eq = shop.equipped || "";
  if (eq === "frame-royal" && me.username !== "kashif99") eq = "";
  if (eq && !shop[eq]) eq = ""; // equipped item must actually be owned
  var style = document.getElementById("shop-style");
  if (!style) { style = document.createElement("style"); style.id = "shop-style"; document.head.appendChild(style); }
  var _css = eq === "frame-royal" ? "#my-profile .avatar,#screen-settings .avatar{box-shadow:0 0 0 4px #ffd700,0 0 0 7px #b8860b,0 0 24px #ffd700!important;border-radius:50%!important}" :
    eq === "frame-gold" ? "#my-profile .avatar,#screen-settings .avatar{box-shadow:0 0 0 3px #ffd700,0 0 18px #ffd700!important}" :
    eq === "frame-neon" ? "#my-profile .avatar,#screen-settings .avatar{box-shadow:0 0 0 3px #c084fc,0 0 18px #a855f7!important}" :
    eq === "frame-spider" ? "#my-profile .avatar,#screen-settings .avatar{box-shadow:0 0 0 4px #dc2626,0 0 0 7px #1d4ed8,0 0 20px #dc2626!important}" :
    eq === "frame-diamond" ? "#my-profile .avatar,#screen-settings .avatar{box-shadow:0 0 0 4px #67e8f9,0 0 24px #22d3ee!important}" :
    eq.indexOf("avatar-") === 0 ? "#my-profile .avatar,#screen-settings .avatar{box-shadow:0 0 0 3px #f59e0b,0 0 16px #f59e0b!important}" : "";
  if (style.textContent !== _css) style.textContent = _css; // 3s tick must not restyle/reflow when unchanged
  window._specialSound = !!shop["sound-special"] && eq === "sound-special";
}
setInterval(function () {
  if (document.hidden) return;
  // Rebuilding the shop DOM every 3s interrupted scrolling/taps; only
  // re-render while the shop overlay is actually open.
  var overlay = $("shop-overlay");
  if (overlay && overlay.style.display === "block") {
    var shopSig = JSON.stringify(shopState()) + ":" + (botStats().points || 0) + ":" + me.username;
    if (shopSig !== window._shopSig) { window._shopSig = shopSig; renderShop(); }
  } else window._shopSig = "";
  applyShopStyle();
}, 3000);

window.addEventListener("offline", function () {
  toast("Offline — multiplayer needs internet. Bot games are available.");
});
window.addEventListener("online", function () {
  toast("Back online");
  if (!botMode && isProfileDirty()) syncProfileToCloud();
  heartbeat(); pollLobbyData(); pollRoom();
});

/* ---------- boot ---------- */
if (OFFLINE) {
  if (!me.name) { me.name = "Player"; me.username = "offline"; }
  show("home"); renderMyProfile(); renderOnline(); renderRooms();
  toast("Offline mode — bot games available");
} else if (me.username && me.name) { show("home"); heartbeat(); renderMyProfile(); loadCloudProfile(); if (typeof retryPendingUsernameDelete === "function") retryPendingUsernameDelete(); }
else {
  $("setup-name").value = me.name || "";
  show("setup");
}
if (!OFFLINE && isLoggedIn()) listenLobbyData();
refreshDrawerProfile();
(function resumeBotGame() {
  try {
    var saved = JSON.parse(localStorage.getItem("thulla-bot-save") || "null");
    if (!saved || !saved.room || !saved.room.game) return;
    if (Date.now() - (saved.at || 0) > 24 * 60 * 60 * 1000) { localStorage.removeItem("thulla-bot-save"); return; }
    if (saved.meId !== me.id) return;
    if (saved.room.game.status !== "playing") { localStorage.removeItem("thulla-bot-save"); return; }
    if (!saved.room.game.players.some(function (p) { return p.id === me.id; })) return;
    if (typeof stopVoice === "function") stopVoice();
    botMode = true; botCount = saved.botCount || 3;
    window.botGameType = saved.botGameType || "thulla";
    window.botLevel = saved.botLevel || window.botLevel;
    window.botBluffDecks = saved.botBluffDecks === 2 ? 2 : 1;
    roomCode = "BOTS"; room = saved.room; prevGameSnap = null;
    renderRoom(); scheduleBots();
    toast("Bot game resumed");
  } catch (e) {}
})();
var urlCode = new URLSearchParams(location.search).get("room");
window._pendingRoom = urlCode && !me.username ? urlCode : null;
if (urlCode) { try { history.replaceState(null, "", location.pathname); } catch (e) {} }
if (urlCode && me.username) joinRoom(urlCode);
else if (me.username) {
  var lastRoom = localStorage.getItem("thulla-last-room");
  if (lastRoom) {
    db.collection("rooms").doc(lastRoom).get({ source: "server" }).then(function (doc) {
      // Race guard: the user may have created/joined/bot-started meanwhile.
      if (roomCode || botMode || spectating || busy.create || busy.join) return;
      if (localStorage.getItem("thulla-last-room") !== lastRoom) return;
      if (leftRoomCode === lastRoom) return;
      if (!doc.exists) { localStorage.removeItem("thulla-last-room"); return; }
      var r = doc.data();
      var mine = (r.players || []).some(function (p) { return p.id === me.id; });
      var fresh = Date.now() - (r.updatedAt || r.createdAt || 0) < 30 * 60 * 1000;
      if (mine && fresh && r.status !== "finished") { roomCode = lastRoom; enterRoom(); }
      else localStorage.removeItem("thulla-last-room");
    }).catch(function () {});
  }
}

/* ---------- notifications service worker + overlay fixes ---------- */
/* Register sw.js (project root, deployed next to index.html) so
   notifications use registration.showNotification — the page
   Notification constructor is blocked on Android Chrome, which made
   invite/DM notifications silently never appear there. No fetch
   handler in the worker: it must never cache a stale app version. */
(function () {
  if (!("serviceWorker" in navigator) || location.protocol !== "https:") return;
  navigator.serviceWorker.register("sw.js").then(function (reg) {
    window._swReg = reg;
  }).catch(function () {});
  if (navigator.serviceWorker.ready) {
    navigator.serviceWorker.ready.then(function (reg) {
      if (reg) window._swReg = reg;
    }).catch(function () {});
  }
})();
/* Update banner (z-index 150) covered the invite popup (120) and chat
   header (98), blocking their buttons. Keep it under overlays; it is
   still fully visible/dismissible on the home screen. */
(function () {
  var style = document.createElement("style");
  style.textContent = "#update-banner{z-index:90!important}";
  document.head.appendChild(style);
})();
/* Back button: the invite popup is the topmost overlay, so back must
   dismiss it before closing any screen underneath it. back.js loads
   after this file, so wrap window.thullaBack once it exists. */
(function () {
  var tries = 0;
  var timer = setInterval(function () {
    if (typeof window.thullaBack === "function" && !window._thullaBackWrapped) {
      window._thullaBackWrapped = true;
      clearInterval(timer);
      var original = window.thullaBack;
      window.thullaBack = function () {
        var invPop = document.getElementById("invite-pop");
        if (invPop && !invPop.classList.contains("hidden")) {
          invPop.classList.add("hidden");
          if (typeof currentInvite !== "undefined" && currentInvite) {
            if (typeof window.dismissInviteLocally === "function")
              window.dismissInviteLocally(currentInvite.id, currentInvite.expiresAt, currentInvite.token || "");
            if (window._pendingInvites) delete window._pendingInvites[currentInvite.id];
            currentInvite = null;
          }
          if (typeof showNextInvite === "function") showNextInvite();
          return true;
        }
        return original();
      };
    } else if (++tries > 100) clearInterval(timer);
  }, 100);
})();

/* Service worker notification click (DM): open that chat. */
if ("serviceWorker" in navigator && navigator.serviceWorker.addEventListener) {
  navigator.serviceWorker.addEventListener("message", function (event) {
    var data = event.data || {};
    if (data.type === "thulla-open-chat" && data.chatPid &&
        typeof openChat === "function") openChat(data.chatPid);
  });
}
