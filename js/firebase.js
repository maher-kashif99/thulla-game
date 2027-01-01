/* Firebase config, profile, presence, lobby, invites — split from index.html v12.9. Load order matters: see index.html. */
"use strict";
var FIREBASE_CONFIG = {
  apiKey: "AIzaSyCFAzYoN39m4f_ZdI-c5k12S36enTcTWZo",
  authDomain: "thulla-game-11d91.firebaseapp.com",
  projectId: "thulla-game-11d91",
  storageBucket: "thulla-game-11d91.firebasestorage.app",
  messagingSenderId: "858034018049",
  appId: "1:858034018049:web:dd3eeb4717fe724e736d00"
};
var OFFLINE = typeof firebase === "undefined";
var db;
if (OFFLINE) {
  var stubDoc = { get: function () { return Promise.reject(new Error("offline")); },
    set: function () { return Promise.reject(new Error("offline")); },
    update: function () { return Promise.reject(new Error("offline")); },
    delete: function () { return Promise.reject(new Error("offline")); },
    onSnapshot: function () { return function () {}; },
    collection: function () { return stubCol; } };
  var stubCol = { doc: function () { return stubDoc; },
    add: function () { return Promise.reject(new Error("offline")); },
    get: function () { return Promise.reject(new Error("offline")); },
    where: function () { return stubCol; },
    onSnapshot: function () { return function () {}; } };
  db = { collection: function () { return stubCol; },
         runTransaction: function () { return Promise.reject(new Error("offline")); } };
} else {
  if (!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
  db = firebase.firestore();
}

var E = window.ThullaEngine;
/* Bluff + removePlayer live only in game-engine.js (v12.4 dedupe; cache-busted above). */
var SUIT_GLYPH = { S: "♠", H: "♥", D: "♦", C: "♣" };
var SUIT_NAME = { S: "Hukam", H: "Paan", D: "Eent", C: "Chirya" };

/* APK offline bridge: https origin and file:// asset have separate
   localStorage, so identity/stats also live in Android SharedPreferences
   (window.ThullaNative) which both origins can read. Web: localStorage only. */
function nativeGet(k){try{return window.ThullaNative?window.ThullaNative.get(k):null;}catch(e){return null;}}
var PROFILE_TOMBSTONE="__thulla_tombstone__:";
function isTombstone(v){return typeof v==="string"&&v.indexOf(PROFILE_TOMBSTONE)===0;}
/* Native store is authoritative when present: https and file:// origins
   have separate localStorage, so a stale local copy must never resurrect
   a deleted/updated profile. Deletions write a timestamped tombstone to
   native; only a never-seeded native key falls back to (and seeds from)
   localStorage. Web-only: localStorage as before. */
function profileGet(k){
  var v=null;try{v=localStorage.getItem(k);}catch(e){}
  if(window.ThullaNative){
    var n=nativeGet(k);
    if(isTombstone(n)){try{localStorage.removeItem(k);}catch(e){}return null;}
    if(n!==null&&n!==undefined){if(v!==n){try{localStorage.setItem(k,n);}catch(e){}}return n;}
    if(v!==null){try{window.ThullaNative.set(k,String(v));}catch(e){}return v;}
    return null;
  }
  return v||null;
}
function profileSet(k,v){try{localStorage.setItem(k,v);}catch(e){}try{if(window.ThullaNative)window.ThullaNative.set(k,String(v));}catch(e){}}
function profileRemove(k){try{localStorage.removeItem(k);}catch(e){}try{if(window.ThullaNative)window.ThullaNative.set(k,PROFILE_TOMBSTONE+Date.now());}catch(e){}}
var me = {
  id: profileGet("thulla-id") || null,
  name: profileGet("thulla-name") || "",
  username: profileGet("thulla-username") || "",
  photo: profileGet("thulla-photo") || ""
};
window.playersDir = window.playersDir || {};
function saveMe() {
  profileSet("thulla-id", me.id);
  profileSet("thulla-name", me.name);
  profileSet("thulla-username", me.username);
  if (me.photo) profileSet("thulla-photo", me.photo);
  else profileRemove("thulla-photo");
}
if (me.id && me.name) saveMe(); // seed native store from existing web login
function avatarPresenceHtml(name, photo, online, pid, playerNo) {
  var eq = "";
  try { var p = pid ? (window.playersDir || {})[pid] : null; if (p && p.equipped) eq = p.equipped;
    if (eq === "frame-royal" && (!p || p.username !== "kashif99")) eq = ""; } catch (e) {}
  return '<span class="avatar-wrap">' + avatarHtml(name, photo, false, eq) +
    (playerNo ? '<span class="player-no-badge">' + playerNo + '</span>' : "") +
    '<span class="presence' + (online ? " on" : "") + '"></span></span>';
}
function setYourPlayerLabel(idx) {
  var el = $("your-player-label"); if (!el) return;
  el.innerHTML = (idx >= 0 ? '<span class="player-no-inline">' + (idx + 1) + '</span>' : "") + "Your cards";
}
function avatarHtml(name, photo, big, equipped) {
  var frameCls = (equipped && /^[a-z0-9-]{1,30}$/.test(equipped)) ? " frame-" + esc(equipped) : "";
  if (photo && /^(data:image\/(png|jpeg|jpg|webp);base64,|https:\/\/)/.test(photo))
    return '<img class="avatar' + (big ? " big" : "") + frameCls + '" src="' + esc(photo) + '" alt="">';
  var initial = (name || "?").trim().charAt(0).toUpperCase() || "?";
  return '<span class="avatar' + (big ? " big" : "") + frameCls + '">' + esc(initial) + "</span>";
}
function pinHash(pin) {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode("thulla:" + pin))
    .then(function (buf) {
      return Array.from(new Uint8Array(buf)).map(function (b) {
        return b.toString(16).padStart(2, "0");
      }).join("");
    });
}
function readPhotoFile(file) {
  return new Promise(function (resolve, reject) {
    var img = new Image();
    img.onload = function () {
      var size = 160, canvas = document.createElement("canvas");
      canvas.width = size; canvas.height = size;
      var ctx = canvas.getContext("2d");
      var side = Math.min(img.width, img.height);
      ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(img.src);
      resolve(canvas.toDataURL("image/jpeg", 0.75));
    };
    img.onerror = function () { URL.revokeObjectURL(img.src); reject(new Error("bad photo")); };
    img.src = URL.createObjectURL(file);
  });
}
var pendingPhoto = "";
function wirePhotoInput(inputId, avatarBoxId) {
  $(inputId).onchange = function () {
    var file = this.files && this.files[0];
    if (!file) return;
    readPhotoFile(file).then(function (dataUrl) {
      pendingPhoto = dataUrl;
      $(avatarBoxId).innerHTML = avatarHtml(me.name, dataUrl, true);
      toast("Photo selected — tap Save");
    }).catch(function () { toast("Could not read that photo. Please try another one."); });
  };
}
if (!me.id) {
  me.id = "p" + Math.random().toString(36).slice(2, 10);
  profileSet("thulla-id", me.id);
}
var roomCode = null, room = null, roomUnsub = null;
var leftRoomCode = null; // room the user intentionally left: never auto-rejoin it
var onlinePlayers = [], allPlayers = [], openRooms = [], currentInvite = null;
var playersLoaded = false;
var invitedIds = {}; var requestedRooms = {}; var joinRequests = []; var reservedIds = {};
/* Join-request timers (Kashif, final): a request stays valid 30s.
   Ignored/expired -> may request again after 10s. Declined by the
   host -> 1 full minute before requesting that room again. */
var JOIN_REQ_TTL_MS = 30000;
var JOIN_REQ_EXPIRE_COOLDOWN_MS = 10000;
var JOIN_REQ_DECLINE_COOLDOWN_MS = 60000;
var requestCooldownUntil = {}; // roomCode -> serverNow() ms when re-request unlocks
function requestCooldownStorageKey() { return "thulla-req-cooldown-" + (me.id || "guest"); }
function loadRequestCooldowns() {
  try { return JSON.parse(localStorage.getItem(requestCooldownStorageKey()) || "{}") || {}; }
  catch (e) { return {}; }
}
function saveRequestCooldown(code, until) {
  var map = loadRequestCooldowns(), now = serverNow();
  Object.keys(map).forEach(function (c) { if (!(map[c] > now)) delete map[c]; });
  if (until > now) map[code] = Math.max(map[code] || 0, until); else delete map[code];
  try { localStorage.setItem(requestCooldownStorageKey(), JSON.stringify(map)); } catch (e) {}
}
function requestCooldownLeftMs(code) {
  var until = Math.max(requestCooldownUntil[code] || 0, loadRequestCooldowns()[code] || 0);
  var left = until - serverNow();
  if (left <= 0) { delete requestCooldownUntil[code]; return 0; }
  requestCooldownUntil[code] = until;
  return left;
}
function startRequestCooldown(code, ms) {
  var until = serverNow() + ms;
  requestCooldownUntil[code] = Math.max(requestCooldownUntil[code] || 0, until);
  saveRequestCooldown(code, requestCooldownUntil[code]);
  renderRooms();
  setTimeout(function () { renderRooms(); }, ms + 250);
}
function clearRequestCooldown(code) {
  delete requestCooldownUntil[code];
  saveRequestCooldown(code, 0);
}
/* Host counts as offline when their presence heartbeat is not fresh
   (app/Chrome closed sets onlineAt 0). Unknown presence (snapshot not
   loaded yet) is NOT offline, so a fresh room never flickers. */
function hostIsOffline(hostId) {
  if (!hostId || hostId === me.id) return false;
  var info = (window.playersDir || {})[hostId];
  if (!info) return playersLoaded; // loaded directory, no such player = gone
  return !isFreshOnline(info.onlineAt);
}
/* Tick the cooldown countdown on Request buttons in place (a full
   renderRooms every second would recreate Join under the finger). */
setInterval(function () {
  if (document.hidden || !Object.keys(requestCooldownUntil).length) return;
  var changed = false;
  document.querySelectorAll("[data-request]").forEach(function (b) {
    var code = b.getAttribute("data-request");
    if (requestedRooms[code]) return;
    var left = requestCooldownLeftMs(code);
    if (left > 0) {
      b.disabled = true;
      b.textContent = "Wait " + Math.ceil(left / 1000) + "s";
    } else if (/^Wait /.test(b.textContent)) changed = true;
  });
  if (changed) renderRooms();
}, 1000);
var botMode = false, botCount = 3, botTimer = null;
var liveGames = [], spectating = false;
var busy = {};
var sessionEpoch = 0; // bumped on logout: stale async work must not resurrect a session
var selectedCard = null;

function $(id) { return document.getElementById(id); }
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
  return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
function toast(msg) {
  var t = $("toast"); t.textContent = msg; t.classList.add("show");
  setTimeout(function () { t.classList.remove("show"); }, 2600);
}
function isLoggedIn() { return !!(me.username && me.name); }
function requireLogin() {
  if (isLoggedIn()) return true;
  toast("Please sign in first"); show("setup"); return false;
}
function show(screen) {
  // Auth gate: logged-out users never reach lobby/settings/home.
  // Guest bot games (game/result) remain available.
  if (!isLoggedIn() && (screen === "home" || screen === "settings" || screen === "lobby")) screen = "setup";
  if (!isLoggedIn() && (screen === "game" || screen === "result") && !botMode) screen = "setup";
  ["name", "setup", "settings", "home", "lobby", "game", "result"].forEach(function (s) {
    $("screen-" + s).classList.toggle("hidden", s !== screen);
  });
}
function cardHtml(card, extraClass) {
  var suit=E.suitOf(card), rank=E.rankOf(card), glyph=SUIT_GLYPH[suit]||"?";
  var red=(suit==="H"||suit==="D")?" red":"";
  /* Simple clean design (v12.8): big rank+suit corner, mirrored corner,
     one large centre suit for ALL ranks — no pip layout/clutter. */
  var cornerCls="corner"+(rank==="10"?" r10":"");
  return '<div class="pcard'+red+" "+(extraClass||"")+'"><div class="'+cornerCls+'">'+esc(rank)+'<small>'+glyph+'</small></div><div class="center">'+glyph+'</div><div class="'+cornerCls+' br">'+esc(rank)+'<small>'+glyph+'</small></div></div>';
}

/* ---------- server clock ---------- */
/* Phone clocks can be minutes off. Heartbeat writes onlineAt as a Firestore
   serverTimestamp; seeing our own server-stamped heartbeat back gives the
   offset, and serverNow() is then used for every cross-phone timestamp
   (invite expiry, voice signal age, presence, room freshness). */
var _serverOffset = 0, _serverOffsetKnown = false, _serverNowFloor = 0, _lastNotedServerMs = 0;
function serverNow() {
  var now = Date.now() + _serverOffset;
  if (now < _serverNowFloor) return _serverNowFloor; // monotonic: never go backwards
  _serverNowFloor = now; return now;
}
function tsMs(v) {
  if (!v) return 0;
  if (typeof v === "number") return v;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v.seconds === "number") return v.seconds * 1000;
  return Number(v) || 0;
}
function noteServerTime(serverMs) {
  if (!serverMs || serverMs <= _lastNotedServerMs) return; // same heartbeat re-seen: do not re-pin clock to it
  var off = serverMs - Date.now();
  if (Math.abs(off) > 7 * 24 * 3600 * 1000) return; // implausible: ignore
  _serverOffset = off; _serverOffsetKnown = true; _lastNotedServerMs = serverMs;
}
window.serverNow = serverNow;
/* ---------- presence ---------- */
var ONLINE_WINDOW_MS = 100000;
var RESERVE_IGNORE_MS = 10 * 60 * 1000;
function isFreshOnline(onlineAt, now) {
  var age = (now || serverNow()) - tsMs(onlineAt);
  return age < ONLINE_WINDOW_MS && age > -ONLINE_WINDOW_MS;
}
/* A phone clock running ahead writes onlineAt in the future; uncapped, that
   player looks online long after going away. Cap a future timestamp to the
   moment it was first seen (remembered per raw value, so later snapshots of
   the same heartbeat do not keep re-capping it to "now"). */
var _onlineCap = {};
function cappedOnlineAt(id, raw, now) {
  raw = tsMs(raw); now = now || serverNow();
  if (!raw || raw <= now) { if (id) delete _onlineCap[id]; return raw; }
  var seen = _onlineCap[id];
  if (seen && seen.raw === raw) return seen.capped;
  if (Object.keys(_onlineCap).length > 200) _onlineCap = {};
  _onlineCap[id] = { raw: raw, capped: now };
  return now;
}
/* Invite dismissed with the back button: remember it locally by invite id,
   or the next Firestore snapshot re-shows the same pending invite. */
function dismissedInvites() {
  try { return JSON.parse(localStorage.getItem("thulla-dismissed-invites") || "{}") || {}; }
  catch (e) { return {}; }
}
function dismissInviteLocally(id, expiresAt) {
  if (!id) return;
  var map = dismissedInvites(), now = Date.now();
  Object.keys(map).forEach(function (k) { if (!(map[k] > now)) delete map[k]; });
  map[id] = Math.max(expiresAt || 0, now + 15 * 60 * 1000);
  try { localStorage.setItem("thulla-dismissed-invites", JSON.stringify(map)); } catch (e) {}
}
window.dismissInviteLocally = dismissInviteLocally;
function inviteDismissed(id) { return (dismissedInvites()[id] || 0) > Date.now(); }
function reserveIgnoreStorageKey() { return "thulla-reserve-ignore-" + (me.id || "guest"); }
function loadReserveIgnores() {
  try { return JSON.parse(localStorage.getItem(reserveIgnoreStorageKey()) || "{}") || {}; }
  catch (e) { return {}; }
}
function saveReserveIgnore(toId, until) {
  if (!toId || !until) return;
  var map = loadReserveIgnores(), now = serverNow();
  Object.keys(map).forEach(function (id) { if (!(map[id] > now)) delete map[id]; });
  if (until > now) map[toId] = Math.max(map[toId] || 0, until); else delete map[toId];
  try { localStorage.setItem(reserveIgnoreStorageKey(), JSON.stringify(map)); } catch (e) {}
}
function reserveIgnoreUntil(toId) {
  var now = serverNow(), until = loadReserveIgnores()[toId] || 0;
  var target = allPlayers.find(function (p) { return p.id === toId; });
  if (target && target.reserveIgnoreUntil) until = Math.max(until, target.reserveIgnoreUntil[me.id] || 0);
  var mine = (window.playersDir || {})[me.id];
  if (mine && mine.reserveIgnoredBy) until = Math.max(until, mine.reserveIgnoredBy[toId] || 0);
  if (until > now) saveReserveIgnore(toId, until);
  return until > now ? until : 0;
}
function heartbeat() {
  if (!me.name) return;
  var payload = {
    name: me.name, username: me.username,
    onlineAt: (!OFFLINE && firebase.firestore.FieldValue) ? firebase.firestore.FieldValue.serverTimestamp() : serverNow(), room: (botMode || spectating || window._creatingRoom) ? "" : (roomCode || ""),
    voice: (voiceOn && roomCode && !botMode && !window._creatingRoom) ? roomCode : ""
  };
  // Photo data-URL is big: only rewrite it when it actually changed.
  if (window._hbPhoto !== (me.photo || "")) { payload.photo = me.photo || ""; window._hbPhoto = me.photo || ""; }
  var sig = me.id + "|" + payload.name + "|" + payload.username + "|" + payload.room + "|" + payload.voice + "|" + ("photo" in payload ? "p" : "");
  // focus+pageshow+visibility fire together on tab return: one write is enough.
  if (window._hbSig === sig && Date.now() - (window._hbAt || 0) < 8000) return;
  window._hbSig = sig; window._hbAt = Date.now();
  db.collection("players").doc(me.id).set(payload, { merge: true }).catch(function () { window._hbSig = ""; window._hbPhoto = undefined; });
}
setInterval(heartbeat, 45000);
function resetHeartbeatSig() { window._hbSig = ""; window._hbAt = 0; window._hbPhoto = undefined; }
function markOfflineNow() {
  window._hbSig = ""; window._hbAt = 0; // bfcache return must re-heartbeat at once
  if (me.name && !OFFLINE) db.collection("players").doc(me.id).set({ onlineAt: 0, room: "", voice: "" }, { merge: true }).catch(function () {});
}
window.addEventListener("beforeunload", markOfflineNow);
window.addEventListener("pagehide", markOfflineNow);

var lobbyUnsubs = [];
function isServerSnap(d) { return !!(d && d.metadata && !d.metadata.fromCache && !d.metadata.hasPendingWrites); }
function listenLobbyData() {
  if (!isLoggedIn()) return; // no player/room data for logged-out users
  lobbyUnsubs.forEach(function (u) { try { u(); } catch (e) {} });
  lobbyUnsubs = [];
  lobbyUnsubs.push(db.collection("players").onSnapshot(function (snap) {
      // Cached presence is stale by definition: never render it as live.
      if (snap.metadata && snap.metadata.fromCache) return;
      if (isServerSnap(snap)) window._playersLiveAt = Date.now(); applyPlayers(snap); },
    function () { pollLobbyData(); }));
  lobbyUnsubs.push(db.collection("rooms").onSnapshot(function (snap) {
    if (isServerSnap(snap)) window._roomsLiveAt = Date.now();
    processRoomsSnapshot(snap);
  }, function () { pollLobbyData(); }));
  lobbyUnsubs.push(db.collection("joinRequests").where("toHostId", "==", me.id).where("status", "==", "pending").onSnapshot(function (snap) {
    joinRequests = [];
    snap.forEach(function (d) {
      var r = d.data(); r.id = d.id;
      if (r.status === "pending" && serverNow() - tsMs(r.createdAt) < JOIN_REQ_TTL_MS) joinRequests.push(r);
    });
    renderJoinRequests();
  }, function () { pollLobbyData(); }));
  lobbyUnsubs.push(db.collection("joinRequests").where("fromId", "==", me.id).onSnapshot(function (snap) {
    snap.forEach(function (d) {
      var r = d.data();
      // Track handled requests: an old "declined" doc stays in this query
      // forever and used to cancel a brand-new request to the same room.
      window._handledJoinReq = window._handledJoinReq || {};
      if (window._handledJoinReq[d.id]) return;
      if (r.status === "accepted" && roomCode !== r.roomCode) {
        // Auto-join ONLY a request this session actually sent (30s
        // window + delivery grace) and never yank the user out of a
        // game they are already playing.
        var stillRequested = (!!requestedRooms[r.roomCode] || requestCooldownLeftMs(r.roomCode) > 0) &&
          serverNow() - tsMs(r.createdAt) < JOIN_REQ_TTL_MS + 15000;
        var nowPlaying = !spectating && ((roomCode && room && room.status === "playing") || botMode);
        window._handledJoinReq[d.id] = true;
        if (!stillRequested) return;
        requestedRooms[r.roomCode] = false; clearRequestCooldown(r.roomCode); renderRooms();
        db.collection("joinRequests").doc(d.id).update({ status: "joined" }).catch(function () {});
        if (nowPlaying) { toast("The host accepted your request, but you are already in a game"); return; }
        toast("The host accepted your request. Joining the room…");
        joinRoom(r.roomCode, { viaRequest: true }); // confirms before leaving another lobby first
      } else if (r.status === "declined" &&
          (requestedRooms[r.roomCode] || serverNow() - tsMs(r.createdAt) < JOIN_REQ_TTL_MS + 15000)) {
        // Declined: no re-request to this room for 1 minute.
        window._handledJoinReq[d.id] = true;
        requestedRooms[r.roomCode] = false;
        startRequestCooldown(r.roomCode, JOIN_REQ_DECLINE_COOLDOWN_MS);
        toast("The host declined your request — you can request again in 1 minute");
      } else if (r.status === "expired" && requestedRooms[r.roomCode]) {
        window._handledJoinReq[d.id] = true;
        requestedRooms[r.roomCode] = false;
        startRequestCooldown(r.roomCode, JOIN_REQ_EXPIRE_COOLDOWN_MS);
        toast("Join request expired — you can request again in 10 seconds");
      }
    });
  }, function () {}));
  lobbyUnsubs.push(db.collection("invites").where("toId", "==", me.id).where("status", "==", "pending").onSnapshot(function (snap) {
    // Keep every pending invite: with two invites at once the second used
    // to overwrite the popup and the first was never shown again.
    var pending = {};
    snap.forEach(function (d) {
      var inv = d.data();
      if (inv.status !== "pending") return;
      if (inviteDismissed(d.id)) return; // back-button dismiss stays dismissed
      var createdMs = tsMs(inv.createdAt);
      var expiresAt = tsMs(inv.expiresAt) || (createdMs + 10000);
      if (serverNow() > expiresAt + 5000) { // small tolerance; invite is 10s, server clock
        db.collection("invites").doc(d.id).update({ status: "expired" }).catch(function () {});
        return;
      }
      pending[d.id] = { id: d.id, roomCode: inv.roomCode || "", fromId: inv.fromId || "", fromName: inv.fromName || "A friend", createdAt: createdMs, expiresAt: expiresAt, type: inv.type || "invite", gameType: inv.gameType === "bluff" ? "bluff" : "thulla" };
      window._notifiedInvites = window._notifiedInvites || {};
      if (!window._notifiedInvites[d.id]) {
        window._notifiedInvites[d.id] = true;
        notify("Thulla Game", pending[d.id].type === "reservation" ? pending[d.id].fromName + " is waiting for you 🎴" : pending[d.id].fromName + " invited you to a room 🎴");
      }
    });
    window._pendingInvites = pending;
    if (currentInvite && !pending[currentInvite.id]) {
      currentInvite = null;
      $("invite-pop").classList.add("hidden");
    }
    showNextInvite();
  }));
  lobbyUnsubs.push(db.collection("invites").where("fromId", "==", me.id).onSnapshot(function (snap) {
    var changed = false;
    snap.forEach(function (d) {
      var inv = d.data();
      // Sender feedback: accepted/declined unlocks the button at once
      // instead of the full 10s, with a toast (recent invites only).
      if ((inv.status === "accepted" || inv.status === "declined") && inv.toId &&
          serverNow() - tsMs(inv.createdAt) < 60000) {
        window._notifiedInviteResult = window._notifiedInviteResult || {};
        if (!window._notifiedInviteResult[d.id]) {
          window._notifiedInviteResult[d.id] = true;
          if (invitedIds[inv.toId]) { delete invitedIds[inv.toId]; changed = true; }
          if (reservedIds[inv.toId]) { delete reservedIds[inv.toId]; changed = true; }
          toast(inv.status === "accepted" ? "✅ Invite accepted" : "Invite declined");
        }
      }
      if (inv.type !== "reservation" || (inv.status !== "ignored" && inv.status !== "declined")) return;
      var until = tsMs(inv.ignoreUntil) || ((tsMs(inv.ignoredAt) || tsMs(inv.createdAt)) + RESERVE_IGNORE_MS);
      if (!(until > serverNow()) || !inv.toId) return;
      if (reserveIgnoreUntil(inv.toId) < until) { saveReserveIgnore(inv.toId, until); changed = true; }
      if (reservedIds[inv.toId]) { delete reservedIds[inv.toId]; changed = true; }
      window._notifiedReserveIgnore = window._notifiedReserveIgnore || {};
      if (!window._notifiedReserveIgnore[d.id]) {
        window._notifiedReserveIgnore[d.id] = true;
        toast("Reservation ignored — you can reserve this player again in 10 minutes");
      }
    });
    if (changed) { lastOnlineKey = ""; renderOnline(); renderInviteList(); }
  }, function () {}));
  startDmListener();
}
function showNextInvite() {
  if (currentInvite || window._creatingRoom) return;
  var now = serverNow();
  var list = Object.keys(window._pendingInvites || {})
    .map(function (id) { return window._pendingInvites[id]; })
    .filter(function (inv) { return now < (inv.expiresAt || inv.createdAt + 10000); })
    .filter(function (inv) { return !inviteDismissed(inv.id); })
    // Regular invites wait until you are out of a room; a reservation is
    // meant for someone already in a room, so it shows right away.
    .filter(function (inv) { return inv.type === "reservation" || !(roomCode && !botMode && !spectating); })
    .sort(function (a, b) { return (b.expiresAt || b.createdAt) - (a.expiresAt || a.createdAt); });
  if (!list.length) return;
  currentInvite = list[0];
  if (currentInvite.type === "reservation") {
    $("invite-text").textContent = currentInvite.fromName + " is waiting for you and wants to play with you!";
    $("invite-accept").textContent = currentInvite.roomCode ? "Leave & Join" : "Leave Room";
    $("invite-decline").textContent = "Ignore";
  } else {
    $("invite-text").textContent = currentInvite.fromName + " invited you to play " + (currentInvite.gameType === "bluff" ? "Bluff" : "Thulla") + "!";
    $("invite-accept").textContent = "Join Room";
    $("invite-decline").textContent = "Decline";
  }
  $("invite-pop").classList.remove("hidden");
  // Auto-dismiss when the 10-second invite expires.
  var shownId = currentInvite.id;
  var waitMs = Math.max(1000, (currentInvite.expiresAt || now + 10000) - now);
  setTimeout(function () {
    if (currentInvite && currentInvite.id === shownId) {
      db.collection("invites").doc(shownId).update({ status: "expired" }).catch(function () {});
      if (window._pendingInvites) delete window._pendingInvites[shownId];
      currentInvite = null;
      $("invite-pop").classList.add("hidden");
      toast("Invite expired");
      showNextInvite();
    }
  }, waitMs);
}

var prevOnlineIds = null;
function notify(title, body, chatPid) {
  // Notifications are on by default (no toggle button); the browser
  // permission below is the only gate.
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    var n = new Notification(title, { body: body, icon: "icon-192.png" });
    if (chatPid) n.onclick = function () {
      try { window.focus(); } catch (e) {}
      if (typeof openChat === "function") openChat(chatPid);
      n.close();
    };
  } catch (e) {}
}
function statsKey() { return "thulla-stats-" + (me.username || "guest"); }
function botStats() {
  // Stats can come from the (publicly writable) cloud doc and are rendered as
  // HTML, so only whole numbers are ever let through.
  var raw = {}, out = {};
  try { raw = JSON.parse(profileGet(statsKey()) || "{}") || {}; } catch (e) {}
  ["points", "games", "wins", "bhabhi"].forEach(function (k) { out[k] = Math.max(0, Math.floor(Number(raw[k]) || 0)); });
  out.updatedAt = Math.max(0, Math.floor(Number(raw.updatedAt) || 0));
  return out;
}
function saveStats(st) { profileSet(statsKey(), JSON.stringify(st)); }
function renderStats() {
  var el = $("my-stats");
  if (!el) return;
  var st = botStats();
  el.innerHTML = '<div class="stats-row">' +
    '<div class="stat"><div class="num">' + (st.points || 0) + '</div><div class="lbl">⭐ POINTS</div></div>' +
    '<div class="stat"><div class="num">' + (st.games || 0) + '</div><div class="lbl">🎴 GAMES</div></div>' +
    '<div class="stat online"><div class="num">' + (st.wins || 0) + '</div><div class="lbl">🏆 WINS</div></div>' +
    '<div class="stat offline"><div class="num">' + (st.bhabhi || 0) + '</div><div class="lbl">😄 BHABHI</div></div></div>';
}
function profileDirtyKey() { return "thulla-profile-dirty-" + (me.username || "guest"); }
function markProfileDirty() { profileSet(profileDirtyKey(), "1"); }
function isProfileDirty() { return !!profileGet(profileDirtyKey()); }
function clearProfileDirty(key) { profileRemove(key || profileDirtyKey()); }
function syncProfileToCloud() {
  if (!me.id || !me.username || (typeof OFFLINE !== "undefined" && OFFLINE)) return Promise.resolve(false);
  var payload = { stats: botStats() };
  try { if (typeof shopState === "function") { payload.shop = shopState();
    if (me.username !== "kashif99") { delete payload.shop["frame-royal"];
      if (payload.shop.equipped === "frame-royal") payload.shop.equipped = ""; }
    payload.equipped = payload.shop.equipped || ""; } } catch (e) {}
  return db.collection("players").doc(me.id).set(payload, { merge: true }).then(function () {
    clearProfileDirty();
    return true;
  }).catch(function () { markProfileDirty(); return false; });
}
function recordBotResult(game) {
  if (game._statsRecorded) return;
  // Spectators and non-players must not earn points for someone else's game.
  if (spectating || !game.players || !game.players.some(function (p) { return p.id === me.id; })) return;
  // A fresh Firestore snapshot loses _statsRecorded, and pollRoom re-renders
  // every 12s, so dedupe persistently per finished game or points farm up.
  var recKey = "thulla-recorded-" + (me.username || me.id || "guest") + "-" + (roomCode || "") + "-" + game.version;
  try {
    if (localStorage.getItem(recKey)) { game._statsRecorded = true; return; }
    localStorage.setItem(recKey, "1");
  } catch (e) {}
  game._statsRecorded = true;
  // A player who left the game earns no points/win for it.
  var meInGame = game.players.find(function (p) { return p.id === me.id; });
  if ((meInGame && meInGame.left) || (game.leftOrder || []).indexOf(me.id) !== -1) return;
  var st = botStats();
  st.games = (st.games || 0) + 1;
  if (game.bhabhi === me.id) { st.bhabhi = (st.bhabhi || 0) + 1; }
  else if (game.finishOrder[0] === me.id) { st.wins = (st.wins || 0) + 1; st.points = (st.points || 0) + 50; }
  else { st.points = (st.points || 0) + 20; }
  st.updatedAt = Date.now();
  saveStats(st);
  // Dedupe keys would otherwise pile up in localStorage forever.
  try {
    var cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    Object.keys(localStorage).forEach(function (k) {
      if (k.indexOf("thulla-recorded-") === 0 &&
          parseInt(k.slice(k.lastIndexOf("-") + 1), 10) < cutoff) localStorage.removeItem(k);
    });
  } catch (e) {}
  // Bot games stay local-only (no spurious Firestore writes per result);
  // mark dirty and flush on leaving bots / login / back-online instead.
  if (botMode) markProfileDirty(); else syncProfileToCloud();
  renderStats();
}
function applyPlayers(snap) {
  playersLoaded = true;
  // Our own server-stamped heartbeat calibrates serverNow().
  if (isServerSnap(snap)) snap.forEach(function (d) {
    if (d.id === me.id) noteServerTime(tsMs(d.data().onlineAt));
  });
  var now = serverNow();
  onlinePlayers = []; allPlayers = [];
  snap.forEach(function (d) {
    var p = d.data();
    if (!p.name || !p.username) return; // demo/old users hidden
    var cappedAt = cappedOnlineAt(d.id, p.onlineAt, now);
    var online = isFreshOnline(cappedAt, now);
    var entry = { id: d.id, name: p.name, username: p.username || "", photo: p.photo || "",
      room: online ? (p.room || "") : "", voice: online ? (p.voice || "") : "",
      online: online, onlineAt: cappedAt,
      reserveIgnoreUntil: p.reserveIgnoreUntil || {}, reserveIgnoredBy: p.reserveIgnoredBy || {} };
    if (d.id !== me.id) {
      allPlayers.push(entry);
      if (online) onlinePlayers.push(entry);
    }
  });
  allPlayers.sort(function (a, b) {
    if (a.online !== b.online) return a.online ? -1 : 1;
    return b.onlineAt - a.onlineAt;
  });
  var nowOnline = {};
  onlinePlayers.forEach(function (p) { nowOnline[p.id] = p; });
  if (prevOnlineIds) {
    Object.keys(nowOnline).forEach(function (id) {
      if (!prevOnlineIds[id]) notify("Thulla Game", nowOnline[id].name + " is online now 🟢");
    });
  }
  prevOnlineIds = nowOnline;
  renderOnline(); renderInviteList(); renderVoice(); connectVoicePeers(); reprocessRooms();
}
function lastSeenText(ts) {
  if (!ts) return "offline";
  var mins = Math.floor((serverNow() - tsMs(ts)) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return mins + " min ago";
  var hrs = Math.floor(mins / 60);
  if (hrs < 24) return hrs + " hr ago";
  return Math.floor(hrs / 24) + " day ago";
}
/* Last rooms snapshot, kept so the Open rooms list can be re-filtered
   when presence ages (host goes offline) without waiting for a new
   rooms snapshot — a stale lobby must disappear on its own. */
var _lastRoomsDocs = null;
function processRoomsSnapshot(snap) {
  var docs = [];
  snap.forEach(function (d) { docs.push({ id: d.id, data: d.data() }); });
  _lastRoomsDocs = docs;
  openRooms = []; liveGames = [];
  docs.forEach(function (d) {
    var r = d.data;
    if (cleanupStaleRoom(d.id, r)) return;
    if (!r.private && (r.status === "lobby" || r.status === "finished") && (r.players || []).length < 8) {
      openRooms.push({ code: d.id, status: r.status, hostName: r.hostName, hostId: r.hostId, count: (r.players || []).length, gameType: r.gameType || "thulla",
        updatedAt: r.updatedAt || r.createdAt || 0, playerIds: (r.players || []).map(function (pl) { return pl.id; }) });
    }
    if (!r.private && r.status === "playing") {
      liveGames.push({ code: d.id, hostName: r.hostName,
        count: (r.players || []).length,
        names: (r.players || []).map(function (p) { return p.name; }).join(", ") });
    }
  });
  renderRooms(); renderLiveGames();
}
function reprocessRooms() {
  if (!_lastRoomsDocs) return;
  /* Presence updates arrive with every heartbeat; only rebuild the
     list when a shown lobby has actually gone stale, otherwise the
     Request/Join buttons would be recreated under the user's finger. */
  var now = Date.now();
  var anyStale = openRooms.some(function (r) {
    if (r.code === roomCode) return false;
    var present = (r.playerIds || []).some(function (id) {
      return playerPresentInRoom({ id: id }, r.code);
    });
    return !present && (hostOfflineLong(r, r.updatedAt, now) ||
      (r.updatedAt > 0 && now - r.updatedAt > 5 * 60 * 1000));
  });
  // Host just went offline/online: Join button must appear/disappear now,
  // not only when the lobby crosses the stale threshold.
  var offlineChanged = openRooms.some(function (r) {
    var mine = r.hostId === me.id || (r.playerIds || []).indexOf(me.id) !== -1;
    return (!mine && hostIsOffline(r.hostId)) !== !!r._hostOffline;
  });
  if (!anyStale && !offlineChanged) return;
  processRoomsSnapshot({ forEach: function (fn) {
    _lastRoomsDocs.forEach(function (d) { fn({ id: d.id, data: function () { return d.data; } }); });
  } });
}
/* Polling fallback: guarantees fresh data even if the live listener stalls
   (some phone WebViews drop the realtime connection). */
function pollLobbyData() {
  if (!isLoggedIn() || window._lobbyPolling) return;
  if (Date.now() - (window._lobbyPollAt || 0) < 10000) return; // tab-return burst guard
  window._lobbyPollAt = Date.now(); window._lobbyPolling = true;
  Promise.all([
    db.collection("players").get({ source: "server" }).then(function (snap) { window._playersLiveAt = Date.now(); applyPlayers(snap); }),
    db.collection("rooms").get({ source: "server" }).then(function (snap) { window._roomsLiveAt = Date.now(); processRoomsSnapshot(snap); })
  ]).catch(function () {}).finally(function () { window._lobbyPolling = false; });
}
var moveSyncPending = 0, moveSyncSettledAt = 0;
function pollRoom() {
  if (!roomCode || botMode) return;
  var code = roomCode;
  db.collection("rooms").doc(code).get({ source: "server" }).then(function (doc) {
    if (!doc.exists || roomCode !== code) return; // stale response for a room we left
    var fresh = doc.data();
    // A lower server version is normally our own optimistic move still
    // syncing. But if that move failed to save, the guard blocked every
    // later poll forever and the local game stayed diverged. Once the
    // move has settled, accept the server state again.
    if (room && room.game && fresh.game && fresh.game.version < room.game.version &&
        (moveSyncPending || Date.now() - moveSyncSettledAt < 3000)) return;
    if (JSON.stringify(fresh) !== JSON.stringify(room)) { room = fresh; renderRoom(); }
  }).catch(function () {});
}
function resyncRoomFromServer(code) {
  if (!code || roomCode !== code || botMode || spectating) return Promise.resolve(false);
  return db.collection("rooms").doc(code).get({ source: "server" }).then(function (doc) {
    if (!doc.exists || roomCode !== code || botMode || spectating) return false;
    room = doc.data(); renderRoom(); return true;
  }).catch(function () {
    setTimeout(function () { if (roomCode === code) pollRoom(); }, 1500);
    return false;
  });
}
/* Fallback polling only: while the live listener is delivering server data
   there is no need to pay for extra reads (free quota is 50k reads/day). */
var roomPollAt = 0;
setInterval(function () {
  if (document.hidden || botMode || !roomCode) return;
  var now = Date.now();
  var quiet = now - (window._roomLiveAt || 0) > 15000;
  if (now - roomPollAt < (quiet ? 5000 : 30000)) return;
  roomPollAt = now; pollRoom();
}, 2500);
function refreshPresenceAges() {
  var now = serverNow(), changed = false;
  allPlayers.forEach(function (p) {
    var online = isFreshOnline(p.onlineAt, now);
    if (p.online !== online) changed = true;
    p.online = online;
    if (!online && (p.room || p.voice)) { p.room = ""; p.voice = ""; changed = true; }
    var dir = (window.playersDir || {})[p.id];
    if (dir && !online && (dir.room || dir.voice)) { dir.room = ""; dir.voice = ""; changed = true; }
  });
  onlinePlayers = allPlayers.filter(function (p) { return p.online; });
  reprocessRooms(); // host crossed the 2-min offline line: drop stale lobby now
  if (changed) {
    prevOnlineIds = {};
    onlinePlayers.forEach(function (p) { prevOnlineIds[p.id] = p; });
    lastOnlineKey = ""; renderOnline(); renderInviteList(); renderVoice(); connectVoicePeers();
  } else renderOnline(); // reserve-ignore minute text / last-seen age
}
setInterval(function () { if (me.name && !document.hidden) refreshPresenceAges(); }, 5000);
setInterval(function(){ if (!document.hidden && me.name && (Date.now() - (window._playersLiveAt || 0) > 50000 || Date.now() - (window._roomsLiveAt || 0) > 50000)) pollLobbyData(); }, 25000);
function refreshNow() {
  if (Date.now() - (window._refreshAt || 0) < 3000) return;
  window._refreshAt = Date.now();
  heartbeat();
  if (typeof startDmListener === "function") startDmListener();
  if (Date.now() - (window._playersLiveAt || 0) > 50000 || Date.now() - (window._roomsLiveAt || 0) > 50000) pollLobbyData();
  if (Date.now() - (window._roomLiveAt || 0) > 15000) pollRoom();
}
document.addEventListener("visibilitychange", function () {
  if (!document.hidden) { refreshNow(); if (voiceOn) connectVoicePeers(); }
  else heartbeat(); // fresh timestamp before backgrounding (WhatsApp etc.)
});
window.addEventListener("focus", refreshNow);
window.addEventListener("pageshow", refreshNow);
window.thullaRefresh = refreshNow;

var lastOnlineKey = "";
function renderOnline() {
  if (!$("online-list")) return;
  if (OFFLINE) {
    var _se = $("players-stats"); if (_se) _se.innerHTML = "";
    $("online-list").innerHTML = '<div class="empty">Offline — the players list needs internet. Bot games are available below.</div>';
    return;
  }
  var key = (playersLoaded ? "L|" : "W|") + Object.keys(window.playersDir || {}).sort().map(function (id) {
    var p = (window.playersDir || {})[id] || {};
    var onlineNow = isFreshOnline(p.onlineAt);
    var ignoreLeft = Math.max(0, Math.ceil((reserveIgnoreUntil(id) - Date.now()) / 60000));
    return id + ":" + (onlineNow ? 1 : Math.floor((serverNow() - tsMs(p.onlineAt)) / 60000)) + ":" +
      (onlineNow ? (p.room || "") : "") + ":" + (reservedIds[id] ? 1 : 0) + ":" + ignoreLeft +
      ":" + (p.name || "") + ":" + (p.equipped || "") + ":" + ((p.photo || "").length) + ":" + ((p.photo || "").slice(-24));
  }).join("|");
  if (key === lastOnlineKey) return;
  lastOnlineKey = key;
  var el = $("online-list");
  var statsEl = $("players-stats");
  if (!playersLoaded) {
    if (statsEl) statsEl.innerHTML = '<div class="empty">Loading players…</div>';
    el.innerHTML = '<div class="empty">Loading…</div>';
    return;
  }
  var registered = allPlayers.length + (me.username ? 1 : 0);
  var onlineCount = onlinePlayers.length + (me.username ? 1 : 0);
  var offlineCount = registered - onlineCount;
  if (statsEl) statsEl.innerHTML =
    '<div class="stats-row">' +
    '<div class="stat"><div class="num">' + registered + '</div><div class="lbl">REGISTERED</div></div>' +
    '<div class="stat online"><div class="num">' + onlineCount + '</div><div class="lbl">🟢 ONLINE</div></div>' +
    '<div class="stat offline"><div class="num">' + offlineCount + '</div><div class="lbl">⚪ OFFLINE</div></div>' +
    "</div>";
  if (!allPlayers.length) {
    el.innerHTML = '<div class="empty">You are the only registered player so far. Invite your friends!</div>';
    return;
  }
  function line(p) {
    var status = p.online
      ? '<span class="status-text on">🟢 Online' + (p.room ? " — in a room" : "") + "</span>"
      : '<span class="status-text off">⚪ Offline — last seen ' + lastSeenText(p.onlineAt) + "</span>";
    var ignoreUntil = reserveIgnoreUntil(p.id);
    var ignoreMins = Math.max(1, Math.ceil((ignoreUntil - Date.now()) / 60000));
    var reserveBtn = (p.online && p.room && p.room !== roomCode)
      ? '<button class="small" style="margin-left:auto" data-reserve="' + esc(p.id) + '"' +
        (reservedIds[p.id] || ignoreUntil ? " disabled" : "") + ">" +
        (ignoreUntil ? "Ignored · wait " + ignoreMins + "m" : reservedIds[p.id] ? "Reserved ✓" : "Reserve") + "</button>"
      : "";
    return '<div class="player-line clickable-player" data-profile="' + esc(p.id) + '" title="View profile">' + avatarPresenceHtml(p.name, p.photo, p.online, p.id) +
      "<span>" + esc(p.name) +
      (p.username ? ' <span class="uname">@' + esc(p.username) + "</span>" : "") +
      "<br>" + status + "</span>" + reserveBtn + "</div>";
  }
  var online = allPlayers.filter(function (p) { return p.online; });
  var offline = allPlayers.filter(function (p) { return !p.online; });
  var html = "";
  if (online.length) html += '<div class="section-label">🟢 Online now (' + online.length + ")</div>" +
    online.map(line).join("");
  if (offline.length) html += '<div class="section-label">⚪ Offline (' + offline.length + ")</div>" +
    offline.map(line).join("");
  el.innerHTML = html;
  el.querySelectorAll("[data-reserve]").forEach(function (b) {
    b.onclick = function () { sendReservation(b.getAttribute("data-reserve")); };
  });
}
/* Presence: a player counts as present in a room only if their heartbeat
   is fresh (within 45 seconds) and says they are in that room. Someone who
   closed the app without leaving (stale player sitting in a lobby) is not. */
function playerPresentInRoom(p, code) {
  if (p.id === me.id) return code === roomCode;
  var info = (window.playersDir || {})[p.id];
  return !!(info && info.room === code && isFreshOnline(info.onlineAt));
}
var _pruneAt = {};
/* Remove stale (heartbeat older than 45s, after grace) players from a lobby room. Room continues
   with remaining players; if host was removed, next player becomes host;
   if nobody is left, room is deleted. Transaction = race-safe. */
function pruneStalePlayers(code, r) {
  if (!r || r.status !== "lobby") return;
  var players = r.players || [];
  var roomTouchedAgo = Date.now() - (r.updatedAt || r.createdAt || 0);
  // A room touched in the last 5 minutes is active (someone just created /
  // joined / chatted): never prune anyone from it. Presence can lag or a
  // phone clock can be off, and a fresh guest must never be auto-removed
  // while the host is sitting in the lobby.
  if (!(roomTouchedAgo > 5 * 60 * 1000)) return;
  var hostPresent = players.some(function (p) { return p.id === r.hostId && playerPresentInRoom(p, code); });
  var stale = players.filter(function (p) {
    if (playerPresentInRoom(p, code)) return false;
    // Joined recently (or join time unknown on an active room): keep.
    if (p.joinedAt && Date.now() - p.joinedAt < 10 * 60 * 1000) return false;
    var info = (window.playersDir || {})[p.id];
    var last = info ? (info.onlineAt || 0) : 0;
    // While the host is present, only remove someone gone a full 10 min.
    var limit = hostPresent ? 10 * 60 * 1000 : 5 * 60 * 1000;
    return last > 0 && Date.now() - last > limit;
  });
  if (!stale.length) return;
  var now = Date.now();
  if (_pruneAt[code] && now - _pruneAt[code] < 30000) return;
  // Grace: only prune someone seen stale continuously for 30s, so a player
  // who just joined (heartbeat not yet visible) is never kicked.
  window._staleSeen = window._staleSeen || {};
  var ready = stale.filter(function (p) {
    if (p.id === me.id && code !== roomCode) return true;
    var k = code + ":" + p.id;
    if (!window._staleSeen[k]) { window._staleSeen[k] = now; return false; }
    return now - window._staleSeen[k] >= 30000;
  });
  players.forEach(function (p) {
    if (playerPresentInRoom(p, code)) delete window._staleSeen[code + ":" + p.id];
  });
  if (!ready.length) return;
  _pruneAt[code] = now;
  var ref = db.collection("rooms").doc(code);
  db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) return;
      var cur = doc.data();
      if (cur.status !== "lobby") return;
      if (!(Date.now() - (cur.updatedAt || cur.createdAt || 0) > 5 * 60 * 1000)) return;
      var kept = (cur.players || []).filter(function (p) {
        if (p.joinedAt && Date.now() - p.joinedAt < 10 * 60 * 1000) return true;
        return ready.every(function (sp) { return sp.id !== p.id; }) || playerPresentInRoom(p, code);
      });
      if (kept.length === (cur.players || []).length) return;
      if (!kept.length) { tx.delete(ref); return; }
      var upd = { players: kept, updatedAt: Date.now() };
      if (!kept.some(function (p) { return p.id === cur.hostId; })) {
        upd.hostId = kept[0].id; upd.hostName = kept[0].name;
      }
      tx.update(ref, upd);
    });
  }).catch(function () {});
}
/* Called from lobby render: host (or first present player if host stale)
   prunes stale lobby players so the room can start without them. */
function pruneStaleLobbyPlayers() {
  if (!room || room.status !== "lobby" || !roomCode || spectating || botMode) return;
  var present = (room.players || []).filter(function (p) { return playerPresentInRoom(p, roomCode); });
  var actor = present.some(function (p) { return p.id === room.hostId; })
    ? room.hostId
    : (present.map(function (p) { return p.id; }).sort()[0] || null);
  if (actor !== me.id) return;
  pruneStalePlayers(roomCode, room);
}
var _staleRoomDeletedAt = {};
function deleteStaleRoom(code) {
  var now = Date.now();
  if (_staleRoomDeletedAt[code] && now - _staleRoomDeletedAt[code] < 60000) return;
  _staleRoomDeletedAt[code] = now;
  // Transactional recheck: the snapshot that decided "stale" may be cached
  // or raced by a join/chat. Only delete if still stale on the server.
  var ref = db.collection("rooms").doc(code);
  db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) return;
      var r = doc.data();
      if (r.type === "dm") return;
      var age = Date.now() - (r.updatedAt || r.createdAt || 0);
      var empty = !(r.players || []).length;
      if (age > 10 * 60 * 1000 || (empty && age > 2 * 60 * 1000)) tx.delete(ref);
    });
  }).catch(function () {});
}
/* Host offline for over 2 minutes? Unknown host (presence not loaded
   yet) is NOT stale, so a fresh room never flickers or gets deleted
   before the players snapshot arrives. onlineAt 0 means the app was
   closed (markOfflineNow); its duration is unknown, so the room's
   updatedAt age is used for that case. */
function hostOfflineLong(r, last, now) {
  if (!r.hostId) return false;
  if (r.hostId === me.id) return last > 0 && now - last > 2 * 60 * 1000;
  var info = (window.playersDir || {})[r.hostId];
  if (!info) return false;
  if (info.onlineAt > 0) return now - info.onlineAt > 2 * 60 * 1000;
  return last > 0 && now - last > 2 * 60 * 1000;
}
function cleanupStaleRoom(code, r) {
  if (r && r.type === "dm") return true; // DM thread doc, not a game room
  var players = r.players || [];
  var touchedAgo0 = Date.now() - (r.updatedAt || r.createdAt || 0);
  if (!players.length) {
    if (touchedAgo0 > 2 * 60 * 1000) deleteStaleRoom(code);
    return true;
  }
  var someonePresent = players.some(function (p) { return playerPresentInRoom(p, code); });
  var last = r.updatedAt || r.createdAt || 0;
  var now = Date.now();
  if (!someonePresent && code !== roomCode) {
    /* Stale lobby: host offline > 2 min, or room untouched > 5 min.
       Hide it from Open rooms and delete it. An active lobby (anyone
       present, incl. a waiting guest while the host is away) is kept. */
    if (r.status === "lobby" &&
        (hostOfflineLong(r, last, now) || (last > 0 && now - last > 5 * 60 * 1000))) {
      // Hide it from Open rooms, but only DELETE a lobby untouched for a
      // full 10 minutes. Presence lag / a fast phone clock must never
      // delete a fresh room a guest just joined ("Room closed" bug).
      if (last > 0 && now - last > 10 * 60 * 1000) deleteStaleRoom(code);
      return true;
    }
    // All humans inactive/left: end the room. Bots must never keep a
    // game going on their own.
    if (last > 0 && now - last > 10 * 60 * 1000) {
      deleteStaleRoom(code);
      return true;
    }
    return false;
  }
  if (!someonePresent) return false; // my own room: never self-delete
  // Someone is here: room continues (even if host left — host transfers
  // on leave/prune). Just remove stale lobby sitters.
  if (code !== roomCode) pruneStalePlayers(code, r);
  return false;
}
function renderRooms() {
  var el = $("rooms-list");
  if (!openRooms.length) { el.innerHTML = '<div class="empty">No open room right now. Create one!</div>'; return; }
  el.innerHTML = openRooms.map(function (r) {
    var sent = requestedRooms[r.code];
    var cooldownLeft = sent ? 0 : requestCooldownLeftMs(r.code);
    var mine = r.hostId === me.id || (r.playerIds || []).indexOf(me.id) !== -1;
    // Host offline (closed the app/Chrome): direct Join is blocked —
    // Request only, so nobody walks into a room whose host is gone.
    var hostOffline = !mine && hostIsOffline(r.hostId);
    r._hostOffline = hostOffline;
    var requestBtn = mine ? "" :
      '<button class="small" data-request="' + esc(r.code) + '" data-host="' + esc(r.hostId) + '"' +
      (sent || cooldownLeft > 0 ? " disabled" : "") + ">" +
      (sent ? "Requested ✓" : cooldownLeft > 0 ? "Wait " + Math.ceil(cooldownLeft / 1000) + "s" : "Request") + "</button>";
    var joinBtn = hostOffline ? "" :
      '<button class="small secondary" data-join="' + esc(r.code) + '">Join</button>';
    return '<div class="player-line">🎴 ' + esc(r.hostName) + "'s " + (r.gameType === "bluff" ? "Bluff" : "Thulla") + " room" +
      '<span class="badge">' + r.count + '/8 players</span>' +
      (hostOffline ? '<span class="badge">⚪ Host offline</span>' : "") +
      requestBtn + joinBtn + '</div>';
  }).join("");
  el.querySelectorAll("[data-join]").forEach(function (b) {
    b.onclick = function () { joinRoom(b.getAttribute("data-join")); };
  });
  el.querySelectorAll("[data-request]").forEach(function (b) {
    b.onclick = function () { sendJoinRequest(b.getAttribute("data-request"), b.getAttribute("data-host")); };
  });
}
function renderLiveGames() {
  if (!$("live-games-list")) return;
  var el = $("live-games-list");
  if (!el) return;
  if (!liveGames.length) {
    el.innerHTML = '<div class="empty">No live games right now — start the first one!</div>';
    return;
  }
  el.innerHTML = '<div class="section-label">🔴 ' + liveGames.length +
    (liveGames.length === 1 ? " game" : " games") + " in progress</div>" +
    liveGames.map(function (g) {
      return '<div class="player-line">🎴<span>' + esc(g.hostName) + "'s game" +
        '<br><span class="uname">' + esc(g.names) + "</span></span>" +
        '<span class="badge">' + g.count + " players</span>" +
        '<button class="small" data-watch="' + esc(g.code) + '">👀 Watch</button></div>';
    }).join("");
  el.querySelectorAll("[data-watch]").forEach(function (b) {
    b.onclick = function () { watchGame(b.getAttribute("data-watch")); };
  });
}
function watchGame(code) {
  // Watching your own game turned you into a spectator in a game you are
  // still playing (and host of): moves blocked,
  // yet Play Again stayed available. Just go back into your game.
  if (roomCode === code && !spectating && room &&
      (room.players || []).some(function (p) { return p.id === me.id; })) {
    toast("You are playing in this game"); renderRoom(); return;
  }
  if (botMode || (roomCode && roomCode !== code)) leaveRoom(true);
  stopVoice();
  spectating = true; roomCode = code;
  window._roomLiveAt = 0;
  if (roomUnsub) roomUnsub();
  roomUnsub = db.collection("rooms").doc(code).onSnapshot(function (doc) {
    if (isServerSnap(doc)) window._roomLiveAt = Date.now();
    if (!doc.exists) { toast("That game has ended"); leaveRoom(false); return; }
    room = doc.data(); renderRoom();
  }, function () { pollRoom(); });
  toast("👀 Watch mode — you are only spectating");
}
var _inviteListKey = "";
function renderInviteList() {
  var el = $("invite-list");
  if (!el || !room) return;
  if (!playersLoaded) {
    if (_inviteListKey !== "loading") { _inviteListKey = "loading"; el.innerHTML = '<div class="empty">Loading friends…</div>'; }
    return;
  }
  var inRoom = (room.players || []).map(function (p) { return p.id; });
  var inRoomNames = (room.players || []).map(function (p) { return (p.username || "").toLowerCase(); }).filter(Boolean);
  var list = onlinePlayers.filter(function (p) {
    return p.id !== me.id && inRoom.indexOf(p.id) === -1 && p.room !== roomCode &&
      inRoomNames.indexOf((p.username || "").toLowerCase()) === -1;
  });
  var _key = roomCode + "|" + list.map(function (p) {
    return p.id + ":" + (p.room || "") + ":" + (invitedIds[p.id] ? 1 : 0) + ":" +
      (reservedIds[p.id] ? 1 : 0) + ":" + (reserveIgnoreUntil(p.id) ? 1 : 0) + ":" + p.name;
  }).join(",");
  if (_key === _inviteListKey) return;
  _inviteListKey = _key;
  var _scroll = el.scrollTop;
  if (!list.length) { el.innerHTML = '<div class="empty">No friend online right now</div>'; return; }
  el.innerHTML = list.map(function (p) {
    // Already in another room: a plain invite would expire unseen, so
    // offer Reserve (the waiting-for-you flow) instead.
    if (p.room && p.room !== roomCode) {
      var ignoreUntil = reserveIgnoreUntil(p.id);
      var rSent = reservedIds[p.id];
      return '<div class="player-line clickable-player" data-profile="' + esc(p.id) + '" title="View profile">' + avatarHtml(p.name, p.photo) + esc(p.name) +
        '<span class="badge">in a room</span>' +
        '<button class="small" style="margin-left:auto" data-reserve-invite="' + esc(p.id) + '"' +
        (rSent || ignoreUntil ? " disabled" : "") + ">" +
        (ignoreUntil ? "Ignored" : rSent ? "Reserved ✓" : "Reserve") + "</button></div>";
    }
    var sent = invitedIds[p.id];
    return '<div class="player-line clickable-player" data-profile="' + esc(p.id) + '" title="View profile">' + avatarHtml(p.name, p.photo) + esc(p.name) +
      '<button class="small" style="margin-left:auto" data-invite="' + esc(p.id) + '"' +
      (sent ? " disabled" : "") + ">" + (sent ? "Invited ✓" : "Invite") + "</button></div>";
  }).join("");
  el.querySelectorAll("[data-invite]").forEach(function (b) {
    b.onclick = function () { sendInvite(b.getAttribute("data-invite")); };
  });
  el.querySelectorAll("[data-reserve-invite]").forEach(function (b) {
    b.onclick = function () { sendReservation(b.getAttribute("data-reserve-invite")); renderInviteList(); };
  });
  el.scrollTop = _scroll;
}
function expireMyPendingInvites(code) {
  if (!code || OFFLINE) return;
  db.collection("invites").where("fromId", "==", me.id).where("status", "==", "pending").get()
    .then(function (snap) {
      snap.forEach(function (d) {
        if ((d.data() || {}).roomCode === code)
          d.ref.update({ status: "expired" }).catch(function () {});
      });
    }).catch(function () {});
}
function sendInvite(toId) {
  if (window._creatingRoom || !roomCode || botMode || spectating) { toast("Room is being created…"); return; }
  if (invitedIds[toId]) return;
  invitedIds[toId] = true; renderInviteList();
  var _exp = serverNow() + 10000;
  db.collection("invites").add({
    toId: toId, fromId: me.id, fromName: me.name, type: "invite",
    roomCode: roomCode, status: "pending", createdAt: serverNow(),
    expiresAt: _exp, gameType: (room && room.gameType === "bluff") ? "bluff" : "thulla"
  }).then(function () {
    toast("Invite sent — expires in " + Math.max(1, Math.round((_exp - serverNow()) / 1000)) + " seconds");
    setTimeout(function () { delete invitedIds[toId]; renderInviteList(); }, Math.max(0, _exp - serverNow()));
  }).catch(function () {
    toast("Invite failed, try again");
    delete invitedIds[toId]; renderInviteList();
  });
}


function sendReservation(toId) {
  var ignoreUntil = reserveIgnoreUntil(toId);
  if (ignoreUntil) {
    toast("This player ignored your reservation — try again in " +
      Math.max(1, Math.ceil((ignoreUntil - serverNow()) / 60000)) + " minutes");
    lastOnlineKey = ""; renderOnline(); return;
  }
  if (reservedIds[toId]) return;
  reservedIds[toId] = true; lastOnlineKey = ""; renderOnline(); renderInviteList();
  var _rexp = serverNow() + 10000;
  db.collection("invites").add({
    toId: toId, fromId: me.id, fromName: me.name, type: "reservation",
    roomCode: (roomCode && !botMode && !spectating && !window._creatingRoom) ? roomCode : "",
    status: "pending", createdAt: serverNow(), expiresAt: _rexp, gameType: (room && room.gameType === "bluff") ? "bluff" : "thulla"
  }).then(function () {
    toast("Reservation sent — expires in " + Math.max(1, Math.round((_rexp - serverNow()) / 1000)) + " seconds");
    setTimeout(function () { delete reservedIds[toId]; lastOnlineKey = ""; renderOnline(); renderInviteList(); }, Math.max(0, _rexp - serverNow()));
  }).catch(function () {
    toast("Reservation failed, try again");
    delete reservedIds[toId]; lastOnlineKey = ""; renderOnline(); renderInviteList();
  });
}

function sendJoinRequest(code, hostId, reason) {
  if (hostId === me.id) { joinRoom(code); return true; }
  if (requestedRooms[code]) { toast((reason ? reason + " " : "") + "Request already sent — waiting for the host"); return false; }
  var cooldownLeft = requestCooldownLeftMs(code);
  if (cooldownLeft > 0) {
    toast((reason ? reason + " " : "") + "Please wait " + Math.ceil(cooldownLeft / 1000) + " seconds before requesting again");
    renderRooms(); return false;
  }
  var _reqAt = serverNow(), _myId = me.id;
  requestedRooms[code] = _reqAt; renderRooms();
  db.collection("joinRequests").add({
    toHostId: hostId, fromId: me.id, fromName: me.name,
    fromUsername: me.username, fromPhoto: me.photo || "",
    roomCode: code, status: "pending", createdAt: _reqAt
  }).then(function () {
    if (me.id !== _myId) return;
    toast((reason ? reason + " " : "") + "Request sent — the host has 30 seconds to accept");
    setTimeout(function () {
      if (me.id !== _myId || requestedRooms[code] !== _reqAt) return;
      // Ignored: request expires, re-request unlocks after 10 seconds.
      requestedRooms[code] = false;
      startRequestCooldown(code, JOIN_REQ_EXPIRE_COOLDOWN_MS);
      toast("Join request expired — you can request again in 10 seconds");
    }, Math.max(0, _reqAt + JOIN_REQ_TTL_MS - serverNow()));
  })
    .catch(function () {
      if (requestedRooms[code] === _reqAt) requestedRooms[code] = false;
      toast("Request failed. Please try again."); renderRooms();
    });
  return true;
}
function renderJoinRequests() {
  var box = $("requests-box"), el = $("requests-list");
  if (!box || !room || !isHost()) { if (box) box.classList.add("hidden"); return; }
  var inRoomIds = (room.players || []).map(function (p) { return p.id; });
  var seenFrom = {};
  var mine = joinRequests.filter(function (r) {
    if (r.roomCode !== roomCode || r.status !== "pending") return false;
    if (serverNow() - tsMs(r.createdAt) >= JOIN_REQ_TTL_MS) return false; // expired (30s)
    if (inRoomIds.indexOf(r.fromId) !== -1 || seenFrom[r.fromId]) return false;
    seenFrom[r.fromId] = true; return true;
  });
  box.classList.toggle("hidden", !mine.length);
  el.innerHTML = mine.map(function (r) {
    return '<div class="player-line">' + avatarHtml(r.fromName, r.fromPhoto) +
      "<span>" + esc(r.fromName) + (r.fromUsername ? '<br><span class="uname">@' + esc(r.fromUsername) + "</span>" : "") + "</span>" +
      '<button class="small" style="margin-left:auto" data-accept="' + esc(r.id) + '">Accept</button>' +
      '<button class="small secondary" data-decline="' + esc(r.id) + '">Decline</button></div>';
  }).join("");
  el.querySelectorAll("[data-accept]").forEach(function (b) {
    b.onclick = function () { answerJoinRequest(b.getAttribute("data-accept"), true); };
  });
  el.querySelectorAll("[data-decline]").forEach(function (b) {
    b.onclick = function () { answerJoinRequest(b.getAttribute("data-decline"), false); };
  });
}
function answerJoinRequest(reqId, accept) {
  var req = joinRequests.find(function (r) { return r.id === reqId; });
  if (!req || req.roomCode !== roomCode) return;
  if (serverNow() - tsMs(req.createdAt) >= JOIN_REQ_TTL_MS) {
    db.collection("joinRequests").doc(reqId).update({ status: "expired" }).catch(function () {});
    joinRequests = joinRequests.filter(function (r) { return r.id !== reqId; });
    renderJoinRequests(); toast("That join request expired"); return;
  }
  if (!accept) {
    db.collection("joinRequests").doc(reqId).update({ status: "declined" }).catch(function () {});
    toast("Request declined"); return;
  }
  var ref = db.collection("rooms").doc(roomCode);
  // Accept = permission only. The requester adds themselves via joinRoom,
  // so cancelling/playing elsewhere never leaves a ghost player behind.
  db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) throw new Error("Room closed");
      var r = doc.data(); var players = r.players || [];
      if (r.hostId !== me.id) throw new Error("Only the host can accept requests");
      if (players.some(function (p) { return p.id === req.fromId; })) return;
      if (r.status !== "lobby" && r.status !== "finished") throw new Error("Game already started");
      if (players.length >= 8) throw new Error("Room is full");
    });
  }).then(function () {
    return db.collection("joinRequests").doc(reqId).update({ status: "accepted" });
  }).then(function () {
    toast(req.fromName + " accepted — joining the room"); pollRoom();
  })
    .catch(function (e) { toast(e.message || "Could not accept the request"); });
}

