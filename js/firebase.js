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
/* Join-request timers (Kashif, v12.24): a request stays valid 10s.
   Ignored/expired -> may request again after 10s. Declined by the
   host -> 1 full minute before requesting that room again. */
var JOIN_REQ_TTL_MS = 10000;
var INVITE_TTL_MS = 30000; // invite itself stays tappable for 30s
var INVITE_RESEND_MS = 5000; // sender may re-invite every 5s (v12.24)
var RESERVE_LOCK_MS = 30000; // one reservation, then a 30s timer (v12.24)
var invitedUntil = {}, reservedUntil = {};
var JOIN_REQ_EXPIRE_COOLDOWN_MS = 10000;
var JOIN_REQ_DECLINE_COOLDOWN_MS = 60000;
var requestCooldownUntil = {}; // roomCode -> serverNow() ms when re-request unlocks
function requestCooldownStorageKey() { return "thulla-req-cooldown-" + (me.id || "guest"); }
var _cooldownCache = null, _cooldownCacheAt = 0, _cooldownCacheKey = "";
function loadRequestCooldowns() {
  // Parsed at most once a second: render loops used to JSON.parse
  // localStorage for every room/player on every presence tick.
  if (_cooldownCache && _cooldownCacheKey === requestCooldownStorageKey() &&
      Date.now() - _cooldownCacheAt < 1000) return _cooldownCache;
  _cooldownCacheKey = requestCooldownStorageKey();
  try { _cooldownCache = JSON.parse(localStorage.getItem(requestCooldownStorageKey()) || "{}") || {}; }
  catch (e) { _cooldownCache = {}; }
  _cooldownCacheAt = Date.now();
  return _cooldownCache;
}
function saveRequestCooldown(code, until) {
  var map = loadRequestCooldowns(), now = serverNow();
  Object.keys(map).forEach(function (c) { if (!(map[c] > now)) delete map[c]; });
  if (until > now) map[code] = Math.max(map[code] || 0, until); else delete map[code];
  _cooldownCache = map; _cooldownCacheAt = Date.now();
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
/* Effective presence across ALL sessions of an account. One account can
   be open in the app AND a Chrome tab: the single top-level room field
   flapped between "in room" and "" as each session heartbeated, so a
   host sitting in the lobby read as "host away" and the third friend's
   room-code join was turned into a request nobody accepted (v12.17).
   Each device/browser now heartbeats sessions[deviceId]; readers merge
   every fresh session (legacy top-level fields still count for old
   clients). roomList = every room a fresh session is in. */
function effectivePresence(p, id) {
  var now = serverNow(), bestAt = 0, rooms = [], voice = "";
  function consider(onlineAt, room, vc) {
    var at = cappedOnlineAt(id, onlineAt, now);
    if (at > bestAt) bestAt = at;
    if (isFreshOnline(at, now)) {
      if (room && rooms.indexOf(room) === -1) rooms.push(room);
      if (vc) voice = vc;
    }
  }
  if (p) {
    consider(p.onlineAt, p.room || "", p.voice || "");
    var sessions = p.sessions || {};
    Object.keys(sessions).forEach(function (sid) {
      var s = sessions[sid] || {};
      consider(s.onlineAt, s.room || "", s.voice || "");
    });
  }
  return { onlineAt: bestAt, room: rooms[0] || "", roomList: rooms, voice: voice,
    online: isFreshOnline(bestAt, now) };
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
/* Direct Join requires the host to be present IN that room, not merely
   online somewhere (home / bots / another room). playerPresentInRoom is
   defined below; this wrapper also allows a seconds-old room whose host
   heartbeat (room field) has not landed yet, but never a host whose
   heartbeat says they are in a different room. */
function hostPresentForJoin(hostId, code, roomData) {
  if (!hostId) return false;
  if (hostId === me.id) return roomCode === code;
  if (playerPresentInRoom({ id: hostId }, code)) return true;
  /* Any member demonstrably present in the room = the room is live,
     even when the host's own presence flapped to another session.
     An all-ghost / host-offline-alone room still request-only. */
  var members = (roomData && roomData.players) || [];
  if (members.some(function (p) { return playerPresentInRoom(p, code); })) return true;
  /* Room-activity evidence (v12.25): presence flaps offline when the
     host backgrounds the app to send the code on WhatsApp / screen
     locks (timers throttled, heartbeat deduped), and then the third
     friend's Join silently became a 10s request nobody saw. A lobby
     touched recently (create/join/chat) with 2+ members is a live
     room waiting for players — direct join stays open. A lone
     abandoned room still needs the host present / request. */
  if (members.length) {
    var touched = Math.max(tsMs(roomData && roomData.updatedAt), tsMs(roomData && roomData.createdAt));
    members.forEach(function (p) { touched = Math.max(touched, tsMs(p.joinedAt)); });
    // Lone host who just created + backgrounded to send the code: 10m.
    // 2+ members waiting: 15m. Older untouched room: request only.
    var activityWindow = members.length >= 2 ? 15 * 60 * 1000 : 10 * 60 * 1000;
    if (touched && Math.abs(serverNow() - touched) < activityWindow) return true;
  }
  var info = (window.playersDir || {})[hostId];
  if (!info || (info.roomList && info.roomList.length) || info.room || !isFreshOnline(info.onlineAt)) return false;
  var created = tsMs(roomData && (roomData.createdAt || roomData.updatedAt));
  var hostJoined = 0;
  ((roomData && roomData.players) || []).forEach(function (p) {
    if (p.id === hostId) hostJoined = tsMs(p.joinedAt);
  });
  var newest = Math.max(created, hostJoined);
  return newest > 0 && serverNow() - newest < 20000 && serverNow() - newest > -20000;
}
/* A Firestore promise that never settles (dead socket) must not leave a
   button stuck on "Please wait" forever. The underlying write may still
   land later; callers attach late-cleanup where that matters. */
function withTimeout(promise, ms, label) {
  return new Promise(function (resolve, reject) {
    var done = false;
    var t = setTimeout(function () {
      if (!done) { done = true; reject(new Error(label || "timeout")); }
    }, ms);
    Promise.resolve(promise).then(function (v) {
      if (!done) { done = true; clearTimeout(t); resolve(v); }
    }, function (e) {
      if (!done) { done = true; clearTimeout(t); reject(e); }
    });
  });
}
function screenVisible(name) {
  var el = $("screen-" + name);
  return !!el && !el.classList.contains("hidden");
}
/* Tick the cooldown countdown on Request buttons in place (a full
   renderRooms every second would recreate Join under the finger). */
setInterval(function () {
  if (document.hidden) return;
  if (Object.keys(invitedUntil).length || Object.keys(reservedUntil).length) {
    renderInviteList(); renderOnline();
  }
  if (!Object.keys(requestCooldownUntil).length) return;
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
  // Lists skip rendering while their screen is hidden (render cost);
  // repaint once when the screen actually becomes visible.
  if (screen === "home") { renderOnline(); renderRooms(); renderLiveGames(); }
  if (screen === "lobby") { renderInviteList(); renderJoinRequests(); }
  if (screen === "game" || screen === "result") renderJoinRequests();
}
function cardHtml(card, extraClass) {
  var suit=E.suitOf(card), rank=E.rankOf(card), glyph=SUIT_GLYPH[suit]||"?";
  var red=(suit==="H"||suit==="D")?" red":"";
  var suitCls=" suit-"+String(suit).toLowerCase();
  /* Simple clean design (v12.8): big rank+suit corner, mirrored corner,
     one large centre suit for ALL ranks — no pip layout/clutter. */
  var cornerCls="corner"+(rank==="10"?" r10":"");
  return '<div class="pcard'+red+suitCls+" "+(extraClass||"")+'"><div class="'+cornerCls+'">'+esc(rank)+'<small>'+glyph+'</small></div><div class="center">'+glyph+'</div><div class="'+cornerCls+' br">'+esc(rank)+'<small>'+glyph+'</small></div></div>';
}

/* ---------- server clock ---------- */
/* Phone clocks can be minutes off. Heartbeat writes onlineAt as a Firestore
   serverTimestamp; seeing our own server-stamped heartbeat back gives the
   offset, and serverNow() is then used for every cross-phone timestamp
   (invite expiry, voice signal age, presence, room freshness). */
var _serverOffset = 0, _serverOffsetKnown = false, _serverNowFloor = 0, _lastNotedServerMs = 0;
var _serverOffsetAt = 0; // local Date.now() when the offset was last calibrated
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
  /* Accept a real clock skew in EITHER direction (iPad clock 10 min
     ahead/behind): the old "off > +5min = poison" guard meant a clock
     >5min BEHIND never calibrated at all, so its voice signals were
     born 10min old and the other phone stale-deleted them (one-way
     voice). Poisoning is instead prevented at the call sites, which
     pass only THIS session's own serverTimestamp heartbeat (see
     ownHeartbeatMs), never another session's client-written time.
     The 15min bound still rejects a stale heartbeat from a previous
     session (hours old) being mistaken for clock skew. */
  if (Math.abs(off) > 15 * 60 * 1000) return;
  _serverOffset = off; _serverOffsetKnown = true; _lastNotedServerMs = serverMs;
  _serverOffsetAt = Date.now();
  /* Step-correct the monotonic floor too: serverNow() calls made
     BEFORE calibration on a fast clock pinned the floor minutes in
     the future, and the floor then froze serverNow() there for up
     to the whole skew even after the offset was known — presence
     read everyone offline, invites were born expired and incoming
     voice signals were stale-deleted on that device. Monotonicity
     only applies between calibrations, not across a correction. */
  _serverNowFloor = Date.now() + off;
}
/* This session's own heartbeat stamp from our players doc. The
   top-level onlineAt is overwritten by whichever session of the
   account wrote last (app + Chrome tab), so calibrating from it
   could import another device's clock; sessions[myPresenceSession]
   is written only by this device, always as a serverTimestamp. */
function ownHeartbeatMs(p) {
  var sess = p && p.sessions && p.sessions[myPresenceSession];
  return tsMs(sess && sess.onlineAt) || tsMs(p && p.onlineAt);
}
/* Voice must not start on an uncalibrated clock: if the offset is
   unknown or stale (device clock may have been corrected since),
   force one heartbeat write now so the server-stamped snapshot
   recalibrates serverNow() while the mic is being acquired. */
function ensureServerClock() {
  if (_serverOffsetKnown && Date.now() - _serverOffsetAt < 45000) return;
  resetHeartbeatSig(); heartbeat();
}
window.serverNow = serverNow;
window.ensureServerClock = ensureServerClock;
/* ---------- presence ---------- */
var ONLINE_WINDOW_MS = 240000; // v12.25: background throttling made hosts read offline at 140s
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
var _dismissedCache = null, _dismissedCacheAt = 0;
function dismissedInvites() {
  if (_dismissedCache && Date.now() - _dismissedCacheAt < 1000) return _dismissedCache;
  try { _dismissedCache = JSON.parse(localStorage.getItem("thulla-dismissed-invites") || "{}") || {}; }
  catch (e) { _dismissedCache = {}; }
  _dismissedCacheAt = Date.now();
  return _dismissedCache;
}
function dismissInviteLocally(id, expiresAt, token) {
  if (!id) return;
  var map = dismissedInvites(), now = Date.now();
  Object.keys(map).forEach(function (k) { if (!(map[k] > now)) delete map[k]; });
  // Re-invites refresh one deterministic doc with a NEW token (v12.24):
  // dismissing the old token must never hide the fresh invite.
  map[token ? id + "|" + token : id] = Math.max(expiresAt || 0, now + 15 * 60 * 1000);
  _dismissedCache = map; _dismissedCacheAt = Date.now();
  try { localStorage.setItem("thulla-dismissed-invites", JSON.stringify(map)); } catch (e) {}
}
window.dismissInviteLocally = dismissInviteLocally;
function inviteDismissed(id, token) {
  var map = dismissedInvites();
  return ((token ? map[id + "|" + token] : map[id]) || 0) > Date.now();
}
function reserveIgnoreStorageKey() { return "thulla-reserve-ignore-" + (me.id || "guest"); }
var _reserveIgnoreCache = null, _reserveIgnoreCacheAt = 0, _reserveIgnoreCacheKey = "";
function loadReserveIgnores() {
  if (_reserveIgnoreCache && _reserveIgnoreCacheKey === reserveIgnoreStorageKey() &&
      Date.now() - _reserveIgnoreCacheAt < 1000) return _reserveIgnoreCache;
  _reserveIgnoreCacheKey = reserveIgnoreStorageKey();
  try { _reserveIgnoreCache = JSON.parse(localStorage.getItem(reserveIgnoreStorageKey()) || "{}") || {}; }
  catch (e) { _reserveIgnoreCache = {}; }
  _reserveIgnoreCacheAt = Date.now();
  return _reserveIgnoreCache;
}
function saveReserveIgnore(toId, until) {
  if (!toId || !until) return;
  var map = loadReserveIgnores(), now = serverNow();
  Object.keys(map).forEach(function (id) { if (!(map[id] > now)) delete map[id]; });
  if (until > now) map[toId] = Math.max(map[toId] || 0, until); else delete map[toId];
  _reserveIgnoreCache = map; _reserveIgnoreCacheAt = Date.now();
  try { localStorage.setItem(reserveIgnoreStorageKey(), JSON.stringify(map)); } catch (e) {}
}
function reserveIgnoreUntil(toId) {
  var now = serverNow(), until = loadReserveIgnores()[toId] || 0;
  var target = allPlayers.find(function (p) { return p.id === toId; });
  if (target && target.reserveIgnoreUntil) until = Math.max(until, target.reserveIgnoreUntil[me.id] || 0);
  var mine = (window.playersDir || {})[me.id];
  if (mine && mine.reserveIgnoredBy) until = Math.max(until, mine.reserveIgnoredBy[toId] || 0);
  // Persist only on change: this runs inside render key computation for
  // every player on every presence tick, and rewriting localStorage each
  // time was pure churn for the whole 10-minute ignore window.
  if (until > now && (loadReserveIgnores()[toId] || 0) < until) saveReserveIgnore(toId, until);
  return until > now ? until : 0;
}
/* One presence session per page load. The same account can be open in
   the app AND a Chrome tab: the closing tab's pagehide used to write
   onlineAt 0 over the app session that was still sitting in a room,
   and the 60s heartbeat dedupe below meant the app did not correct it
   for up to a minute — longer than the 45s lobby-prune grace, so the
   room creator was pruned as a "ghost", host transferred to the next
   player, and auto-rejoin brought the creator back as guest #2
   (room UR2XAE, v12.16). Session tag + watchdog + longer host grace
   below close that hole. */
var myPresenceSession = (function () {
  // Stable per browser/device (app WebView vs Chrome = two sessions,
  // tabs of one browser share one): sessions map stays bounded.
  try {
    var saved = localStorage.getItem("thulla-presence-session");
    if (saved) return saved;
    var fresh = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
    localStorage.setItem("thulla-presence-session", fresh);
    return fresh;
  } catch (e) { return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10); }
})();
/* Per-tab liveness (localStorage only, zero Firestore writes). Tabs of one
   browser share myPresenceSession, so closing one tab must not zero the
   shared presence while a sibling tab is still open. Each live tab refreshes
   its own local key from heartbeat(); markOfflineNow skips the Firestore
   offline write when another live tab of this session remains. That sibling
   marks offline when the last tab closes. */
var myPresenceTab = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
var PRESENCE_TAB_PREFIX = "thulla-presence-tab:";
var PRESENCE_TAB_ALIVE_MS = 90000; // > background timer throttling, < ONLINE_WINDOW_MS
function parsePresenceTab(raw) {
  try { var t = JSON.parse(raw || "null"); return t && typeof t === "object" ? t : null; }
  catch (e) { return null; }
}
function registerPresenceTab() {
  try {
    var now = Date.now(), cut = now - PRESENCE_TAB_ALIVE_MS;
    for (var i = localStorage.length - 1; i >= 0; i--) {
      var k = localStorage.key(i);
      if (!k || k.indexOf(PRESENCE_TAB_PREFIX) !== 0) continue;
      if (k.slice(PRESENCE_TAB_PREFIX.length) === myPresenceTab) continue;
      var t = parsePresenceTab(localStorage.getItem(k));
      if (!t || !(t.at > cut) || t.at > now + 5000) localStorage.removeItem(k);
    }
    localStorage.setItem(PRESENCE_TAB_PREFIX + myPresenceTab,
      JSON.stringify({ sid: myPresenceSession, at: now }));
  } catch (e) {}
}
function unregisterPresenceTab() {
  try { localStorage.removeItem(PRESENCE_TAB_PREFIX + myPresenceTab); } catch (e) {}
}
function siblingPresenceTabAlive() {
  try {
    var now = Date.now(), cut = now - PRESENCE_TAB_ALIVE_MS, alive = false;
    for (var i = localStorage.length - 1; i >= 0; i--) {
      var k = localStorage.key(i);
      if (!k || k.indexOf(PRESENCE_TAB_PREFIX) !== 0) continue;
      if (k.slice(PRESENCE_TAB_PREFIX.length) === myPresenceTab) continue;
      var t = parsePresenceTab(localStorage.getItem(k));
      if (!t || !(t.at > cut) || t.at > now + 5000) { localStorage.removeItem(k); continue; }
      if (t.sid === myPresenceSession) alive = true;
    }
    return alive;
  } catch (e) { return false; }
}
function heartbeat() {
  if (!me.name) return;
  window._presenceClosed = false;
  registerPresenceTab();
  var myRoom = (botMode || spectating || window._creatingRoom) ? "" : (roomCode || "");
  var myVoice = (voiceOn && roomCode && !botMode && !window._creatingRoom) ? roomCode : "";
  var stamp = (!OFFLINE && firebase.firestore.FieldValue) ? firebase.firestore.FieldValue.serverTimestamp() : serverNow();
  var payload = {
    name: me.name, username: me.username, session: myPresenceSession,
    onlineAt: stamp, room: myRoom, voice: myVoice, sessions: {}
  };
  payload.sessions[myPresenceSession] = { onlineAt: stamp, room: myRoom, voice: myVoice };
  // Photo data-URL is big: only rewrite it when it actually changed. A
  // photo change also clears the dedupe signature so the very next write
  // carries it (putting "photo included" in sig flipped the signature on
  // the following heartbeat and cost one extra write every session).
  if (window._hbPhoto !== (me.photo || "")) {
    payload.photo = me.photo || ""; window._hbPhoto = me.photo || ""; window._hbSig = "";
  }
  var sig = me.id + "|" + myPresenceSession + "|" + payload.name + "|" + payload.username + "|" + payload.room + "|" + payload.voice;
  // Same state: one write a minute is enough. Every heartbeat write is
  // delivered to every friend's players listener (quota), so unchanged
  // presence must not rewrite every 45s. A state change (room/voice/
  // photo) still writes immediately; clean close writes onlineAt 0.
  // In a room, heartbeat every 30s (was 60s): with background timer
  // throttling the 60s dedupe + 140s window left only 80s margin and
  // the host read offline while sitting in the lobby (v12.25).
  var hbGap = myRoom ? 30000 : 45000;
  if (window._hbSig === sig && Date.now() - (window._hbAt || 0) < hbGap) return;
  window._hbSig = sig; window._hbAt = Date.now();
  try {
    db.collection("players").doc(me.id).set(payload, { merge: true }).catch(function (err) {
      window._hbSig = ""; window._hbPhoto = undefined;
      // Silent heartbeat failure = host offline for everyone with no
      // clue why (e.g. Firestore rules rejecting new fields). Say it.
      if (err && err.code === "permission-denied" &&
          Date.now() - (window._hbDeniedAt || 0) > 5 * 60 * 1000) {
        window._hbDeniedAt = Date.now();
        toast("⚠️ Presence update blocked (permission) — friends may see you offline");
      }
    });
  } catch (e) { window._hbSig = ""; window._hbPhoto = undefined; }
}
setInterval(heartbeat, 15000); // checks often, writes 30s in-room / 45s home unless state changed
function resetHeartbeatSig() { window._hbSig = ""; window._hbAt = 0; window._hbPhoto = undefined; }
function markOfflineNow(idOverride) {
  if (window._presenceClosed) return; // beforeunload + pagehide fire together
  window._presenceClosed = true;
  // A cancelled navigation must not leave this tab marked closed.
  setTimeout(function () { window._presenceClosed = false; }, 1500);
  window._hbSig = ""; window._hbAt = 0; // bfcache return must re-heartbeat at once
  // beforeunload/pagehide call markOfflineNow(event) unless wrapped; only a
  // real id string may override. Passing the Event object to .doc() threw
  // synchronously, so the unload offline write never ran.
  var id = (typeof idOverride === "string" && idOverride) ? idOverride : me.id;
  // Remove our own tab FIRST: if two sibling tabs close together, at least
  // the last one sees no live sibling and writes the offline marker.
  unregisterPresenceTab();
  if (!id || OFFLINE || (!idOverride && !me.name)) return;
  // Another live tab of this browser shares myPresenceSession: leave the
  // shared Firestore presence alone; it will mark offline when it closes.
  if (siblingPresenceTabAlive()) return;
  var ref = db.collection("players").doc(id);
  /* Only the session that currently owns presence may mark it offline.
     A stale tab/page (or the old page during an update redirect) must
     not zero out a newer session that is alive in a room. If this
     transaction is lost during unload, stale-presence pruning is the
     fallback, exactly as before onlineAt 0 existed. */
  db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      var cur = doc.exists ? doc.data() : null;
      var upd = { sessions: {} };
      upd.sessions[myPresenceSession] = { onlineAt: 0, room: "", voice: "" };
      // Top-level legacy fields only if this session owns them: a
      // closing tab must not zero the app session sitting in a room.
      if (!cur || !cur.session || cur.session === myPresenceSession) {
        upd.onlineAt = 0; upd.room = ""; upd.voice = "";
      }
      tx.set(ref, upd, { merge: true });
    });
  }).catch(function () {});
}
window.addEventListener("beforeunload", function () { markOfflineNow(); });
window.addEventListener("pagehide", function () { markOfflineNow(); });

var lobbyUnsubs = [];
function isServerSnap(d) { return !!(d && d.metadata && !d.metadata.fromCache && !d.metadata.hasPendingWrites); }
/* Game rooms only: DM threads live in the same collection (type/status
   "dm", up to 500 messages each) and the old whole-collection listener
   downloaded every DM doc to every player on every message. A status
   filter excludes them with no rules/Auth change and no composite
   index. limit() bounds a pathological room pile-up; friends-only
   rooms are auto-deleted when stale, so 100 is far above real use. */
function roomsQuery() {
  return db.collection("rooms").where("status", "in", ["lobby", "playing", "finished"]).limit(100);
}
/* Invite/request history used to live forever and be re-read in full on
   every login. Terminal/expired docs are deleted by their owner once
   old enough that feedback/cooldowns no longer need them. (A
   createdAt range filter would need a composite index, which cannot be
   created from here; pruning keeps the re-read set tiny instead.) */
function pruneOldDoc(collection, id) {
  window._prunedDocs = window._prunedDocs || {};
  var k = collection + ":" + id;
  if (window._prunedDocs[k] && Date.now() - window._prunedDocs[k] < 60000) return false;
  window._prunedDocs[k] = Date.now();
  try { db.collection(collection).doc(id).delete().catch(function () {}); } catch (e) {}
  return true;
}
/* A Firestore listener that errors is terminated by the SDK. Players/
   rooms have the poll fallback, but invites/join-requests had none: one
   listener death silently stopped invite popups until relogin. Restart
   the whole lobby set with backoff (reset on a healthy players snapshot)
   so a permanent permission error cannot hammer either. */
var _lobbyRestartTimer = null, _lobbyRestartCount = 0;
function scheduleLobbyRestart() {
  if (_lobbyRestartTimer || !isLoggedIn()) return;
  var delay = Math.min(10000, 2000 * Math.pow(2, Math.min(3, _lobbyRestartCount)));
  _lobbyRestartCount++;
  _lobbyRestartTimer = setTimeout(function () {
    _lobbyRestartTimer = null;
    if (isLoggedIn()) listenLobbyData();
  }, delay);
}
function docAgeMs(createdAt) {
  var created = tsMs(createdAt);
  // A pending serverTimestamp can read as null: treat it as brand new,
  // never as ancient (that pruned/expired fresh invites unseen).
  return created ? serverNow() - created : 0;
}
function listenLobbyData() {
  if (!isLoggedIn()) return; // no player/room data for logged-out users
  lobbyUnsubs.forEach(function (u) { try { u(); } catch (e) {} });
  lobbyUnsubs = [];
  lobbyUnsubs.push(db.collection("players").onSnapshot(function (snap) {
      // Cached presence is stale by definition: never render it as live.
      if (snap.metadata && snap.metadata.fromCache) return;
      if (isServerSnap(snap)) { window._playersLiveAt = Date.now(); _lobbyRestartCount = 0; }
      applyPlayers(snap); },
    function () { pollLobbyData(); scheduleLobbyRestart(); }));
  lobbyUnsubs.push(roomsQuery().onSnapshot(function (snap) {
    if (isServerSnap(snap)) window._roomsLiveAt = Date.now();
    processRoomsSnapshot(snap);
  }, function () { pollLobbyData(); scheduleLobbyRestart(); }));
  function handleJoinRequestsToMe(snap) {
    window._joinReqLiveAt = Date.now(); _lobbyRestartCount = 0;
    // Keep ALL fresh requests for the room I am in, whoever they are
    // addressed to (v12.25): the room-code listener adds a fresh
    // request, then an older toHostId snapshot replaced the array
    // and the request vanished for its whole 10s life.
    var _keepRoomReqs = joinRequests.filter(function (r) {
      return roomCode && r.roomCode === roomCode &&
        docAgeMs(r.createdAt) < JOIN_REQ_TTL_MS;
    });
    joinRequests = _keepRoomReqs.slice();
    var pruned = 0;
    snap.forEach(function (d) {
      var r = d.data(); r.id = d.id;
      var age = docAgeMs(r.createdAt);
      if (r.status !== "pending") return;
      if (age >= JOIN_REQ_TTL_MS + 30000) { if (pruned < 20 && pruneOldDoc("joinRequests", d.id)) pruned++; return; }
      if (age < JOIN_REQ_TTL_MS) {
        if (!joinRequests.some(function (x) { return x.id === r.id; })) joinRequests.push(r);
        window._reqToasted = window._reqToasted || {};
        var reqKey = r.id + "|" + (r.reqToken || "");
        if (!window._reqToasted[reqKey]) { window._reqToasted[reqKey] = true;
          toast("📩 " + r.fromName + " wants to join room " + r.roomCode + " — Accept within 10 seconds");
          notify("Thulla Game", r.fromName + " wants to join your room 🎴"); }
        // Re-render exactly at expiry so an ignored request never stays
        // on the host screen waiting for the next snapshot.
        setTimeout(renderJoinRequests, Math.max(250, JOIN_REQ_TTL_MS - age + 250));
      }
    });
    renderJoinRequests();
  }
  function handleJoinRequestsFromMe(snap) {
    window._joinReqLiveAt = Date.now();
    var pruned = 0;
    snap.forEach(function (d) {
      var r = d.data();
      var age = docAgeMs(r.createdAt);
      // Prune history: pending long past its 10s life, and terminal docs
      // old enough that cooldown/feedback no longer need them.
      if ((r.status === "pending" && age > JOIN_REQ_TTL_MS + 60000) ||
          (r.status !== "pending" && r.status !== "accepted" && age > 10 * 60 * 1000) ||
          (r.status === "accepted" && age > 10 * 60 * 1000)) {
        if (pruned < 20 && pruneOldDoc("joinRequests", d.id)) pruned++;
        return;
      }
      // A result only ever applies to the exact request token we sent.
      // An old delayed "declined" must not cancel a brand-new request
      // to the same room (legacy docs without a token: recent only).
      var token = r.reqToken || "";
      var mine = token ? requestedRooms[r.roomCode] === token
        : (!!requestedRooms[r.roomCode] && age < JOIN_REQ_TTL_MS + 15000);
      window._handledJoinReq = window._handledJoinReq || {};
      var handledKey = d.id + "|" + token + "|" + r.status;
      if (r.status === "pending" && age < JOIN_REQ_TTL_MS && roomCode !== r.roomCode) {
        // Reload recovery: a still-valid request we sent before the
        // reload is adopted, so Request cannot create a duplicate.
        if (token && (!requestedRooms[r.roomCode] || requestedRooms[r.roomCode] === token)) {
          requestedRooms[r.roomCode] = token;
          scheduleRequestExpiry(r.roomCode, token, tsMs(r.createdAt));
          renderRooms();
        }
        return;
      }
      if (window._handledJoinReq[handledKey]) return;
      if (r.status === "accepted" && roomCode !== r.roomCode) {
        // Auto-join a fresh acceptance (this session's token, or one
        // accepted moments before a reload) and never yank the user
        // out of a game they are already playing.
        var stillRequested = (mine || requestCooldownLeftMs(r.roomCode) > 0 ||
            age < JOIN_REQ_TTL_MS + 15000) && age < JOIN_REQ_TTL_MS + 60000;
        var nowPlaying = !spectating && ((roomCode && room && room.status === "playing") || botMode);
        if (!stillRequested) { window._handledJoinReq[handledKey] = true; return; }
        if (nowPlaying) {
          window._handledJoinReq[handledKey] = true;
          requestedRooms[r.roomCode] = false; clearRequestCooldown(r.roomCode); renderRooms();
          db.collection("joinRequests").doc(d.id).update({ status: "joined" }).catch(function () {});
          toast("The host accepted your request, but you are already in a game");
          return;
        }
        window._handledJoinReq[handledKey] = true;
        requestedRooms[r.roomCode] = false; clearRequestCooldown(r.roomCode); renderRooms();
        toast("The host accepted your request. Joining the room…");
        var joinOpts = { viaRequest: true };
        // Consume the acceptance ONLY after the join actually succeeds.
        // A failed auto-join (busy/full/slow) retries briefly instead
        // of silently eating the host's Accept.
        joinRoom(r.roomCode, joinOpts).then(function (ok) {
          if (ok || joinOpts.cancelled) {
            requestedRooms[r.roomCode] = false; clearRequestCooldown(r.roomCode);
            db.collection("joinRequests").doc(d.id).update({ status: "joined" }).catch(function () {});
            return;
          }
          window._acceptRetries = window._acceptRetries || {};
          var tries = (window._acceptRetries[d.id] || 0) + 1;
          window._acceptRetries[d.id] = tries;
          if (tries <= 2 && serverNow() - tsMs(r.createdAt) < JOIN_REQ_TTL_MS + 60000) {
            delete window._handledJoinReq[handledKey];
            requestedRooms[r.roomCode] = token || requestedRooms[r.roomCode];
            setTimeout(function () {
              // Nudge a fresh snapshot decision via a harmless field.
              db.collection("joinRequests").doc(d.id)
                .update({ joinRetryAt: serverNow() }).catch(function () {});
            }, 3000);
            toast("Joining failed — retrying…");
          } else {
            db.collection("joinRequests").doc(d.id).update({ status: "joined" }).catch(function () {});
            toast("Could not join the room. Please request again.");
            startRequestCooldown(r.roomCode, JOIN_REQ_EXPIRE_COOLDOWN_MS);
          }
        });
      } else if (r.status === "declined" && (mine || age < JOIN_REQ_DECLINE_COOLDOWN_MS)) {
        // Declined: no re-request to this room for 1 minute. After a
        // reload the local token is gone (mine=false) but the declined
        // doc remains: restore the remaining cooldown from its age so
        // reloading cannot bypass the 60s wait.
        window._handledJoinReq[handledKey] = true;
        requestedRooms[r.roomCode] = false;
        var declineLeft = r.declinedAt ? JOIN_REQ_DECLINE_COOLDOWN_MS - Math.max(0, serverNow() - tsMs(r.declinedAt)) : JOIN_REQ_DECLINE_COOLDOWN_MS - Math.max(0, age - JOIN_REQ_TTL_MS);
        if (mine) startRequestCooldown(r.roomCode, JOIN_REQ_DECLINE_COOLDOWN_MS);
        else if (declineLeft > 0 && requestCooldownLeftMs(r.roomCode) < declineLeft)
          startRequestCooldown(r.roomCode, declineLeft);
        if (mine) toast("The host declined your request — you can request again in 1 minute");
      } else if (r.status === "expired" && mine) {
        window._handledJoinReq[handledKey] = true;
        requestedRooms[r.roomCode] = false;
        startRequestCooldown(r.roomCode, JOIN_REQ_EXPIRE_COOLDOWN_MS);
        toast("Join request expired — you can request again in 10 seconds");
      }
    });
  }
  function handleInvitesToMe(snap) {
    window._invitesLiveAt = Date.now(); _lobbyRestartCount = 0;
    // Keep every pending invite: with two invites at once the second used
    // to overwrite the popup and the first was never shown again.
    var pending = {}, byKey = {}, pruned = 0;
    snap.forEach(function (d) {
      var inv = d.data();
      if (inv.status !== "pending") return;
      var createdMs = tsMs(inv.createdAt);
      // Expiry runs from the SERVER creation time: a slow upload must
      // not arrive already expired. Missing/pending serverTimestamp
      // falls back to expiresAt, then to now — never born expired.
      var expiresAt = createdMs ? createdMs + INVITE_TTL_MS
        : (tsMs(inv.expiresAt) > serverNow() ? tsMs(inv.expiresAt) : serverNow() + INVITE_TTL_MS);
      if (!createdMs) createdMs = expiresAt - INVITE_TTL_MS;
      if (serverNow() > expiresAt + 30000) {
        if (pruned < 20 && pruneOldDoc("invites", d.id)) pruned++;
        return;
      }
      if (serverNow() >= expiresAt) return; // expired: never show
      if (inviteDismissed(d.id, inv.inviteToken || "")) return; // old token only
      var entry = { id: d.id, token: inv.inviteToken || "", roomCode: inv.roomCode || "", fromId: inv.fromId || "", fromName: inv.fromName || "A friend", createdAt: createdMs, expiresAt: expiresAt, type: inv.type || "invite", gameType: inv.gameType === "bluff" ? "bluff" : "thulla" };
      // Duplicate invites (same sender/room/type, e.g. re-invite after a
      // reload lost invitedIds): keep only the newest, drop the rest.
      var key = entry.type + "|" + entry.fromId + "|" + entry.roomCode;
      if (byKey[key]) {
        var prev = byKey[key];
        if (prev.expiresAt >= entry.expiresAt) { pruneOldDoc("invites", d.id); return; }
        delete pending[prev.id]; pruneOldDoc("invites", prev.id);
      }
      byKey[key] = entry;
      pending[d.id] = entry;
      window._notifiedInvites = window._notifiedInvites || {};
      var notifyKey = d.id + "|" + entry.token;
      if (!window._notifiedInvites[notifyKey]) {
        window._notifiedInvites[notifyKey] = true;
        notify("Thulla Game", entry.type === "reservation" ? entry.fromName + " is waiting for you 🎴" : entry.fromName + " invited you to a room 🎴");
      }
    });
    window._pendingInvites = pending;
    if (currentInvite && !pending[currentInvite.id]) {
      currentInvite = null;
      $("invite-pop").classList.add("hidden");
    } else if (currentInvite && pending[currentInvite.id] &&
        (pending[currentInvite.id].token !== currentInvite.token ||
         pending[currentInvite.id].expiresAt !== currentInvite.expiresAt)) {
      // Re-invite refreshed the same doc: update the open popup/timer.
      currentInvite = pending[currentInvite.id];
      $("invite-pop").classList.add("hidden");
    }
    showNextInvite();
  }
  function handleInvitesFromMe(snap) {
    window._invitesLiveAt = Date.now();
    var changed = false, pruned = 0;
    snap.forEach(function (d) {
      var inv = d.data();
      var invAge = docAgeMs(inv.createdAt);
      if ((inv.status === "pending" && invAge > 70000) ||
          (inv.status !== "pending" && invAge > 10 * 60 * 1000)) {
        // Reservation ignore-until also lives on the player docs, so
        // deleting the old invite cannot reopen a 10-minute ignore.
        if (pruned < 20 && pruneOldDoc("invites", d.id)) pruned++;
        if (inv.status === "pending") return;
      }
      // Sender feedback: accepted/declined unlocks the button at once
      // instead of the full 10s, with a toast (recent invites only).
      if ((inv.status === "accepted" || inv.status === "declined") && inv.toId &&
          docAgeMs(inv.createdAt) < 60000) {
        window._notifiedInviteResult = window._notifiedInviteResult || {};
        var resultKey = d.id + "|" + (inv.inviteToken || "") + "|" + inv.status;
        if (!window._notifiedInviteResult[resultKey]) {
          window._notifiedInviteResult[resultKey] = true;
          if (invitedIds[inv.toId]) { delete invitedIds[inv.toId]; delete invitedUntil[inv.toId]; changed = true; }
          if (reservedIds[inv.toId]) { delete reservedIds[inv.toId]; delete reservedUntil[inv.toId]; changed = true; }
          toast(inv.status === "accepted" ? "✅ Invite accepted" : "Invite declined");
        }
      }
      if (inv.type !== "reservation" || (inv.status !== "ignored" && inv.status !== "declined")) return;
      var until = tsMs(inv.ignoreUntil) || ((tsMs(inv.ignoredAt) || tsMs(inv.createdAt)) + RESERVE_IGNORE_MS);
      if (!(until > serverNow()) || !inv.toId) return;
      if (reserveIgnoreUntil(inv.toId) < until) { saveReserveIgnore(inv.toId, until); changed = true; }
      if (reservedIds[inv.toId]) { delete reservedIds[inv.toId]; delete reservedUntil[inv.toId]; changed = true; }
      window._notifiedReserveIgnore = window._notifiedReserveIgnore || {};
      var ignoreKey = d.id + "|" + (inv.inviteToken || "");
      if (!window._notifiedReserveIgnore[ignoreKey]) {
        window._notifiedReserveIgnore[ignoreKey] = true;
        toast("Reservation ignored — you can reserve this player again in 10 minutes");
      }
    });
    if (changed) { lastOnlineKey = ""; renderOnline(); renderInviteList(); }
  }
  // Expose handlers for the poll fallback: a dead listener used to mean
  // invites/requests expired unseen (10s request TTL, v12.24).
  window._inviteReqHandlers = { toReq: handleJoinRequestsToMe, fromReq: handleJoinRequestsFromMe,
    toInv: handleInvitesToMe, fromInv: handleInvitesFromMe };
  function lobbyErr() { pollInviteRequestData(true); scheduleLobbyRestart(); }
  lobbyUnsubs.push(db.collection("joinRequests").where("toHostId", "==", me.id).where("status", "==", "pending").onSnapshot(handleJoinRequestsToMe, lobbyErr));
  lobbyUnsubs.push(db.collection("joinRequests").where("fromId", "==", me.id).onSnapshot(handleJoinRequestsFromMe, lobbyErr));
  lobbyUnsubs.push(db.collection("invites").where("toId", "==", me.id).where("status", "==", "pending").onSnapshot(handleInvitesToMe, lobbyErr));
  lobbyUnsubs.push(db.collection("invites").where("fromId", "==", me.id).onSnapshot(handleInvitesFromMe, lobbyErr));
  startDmListener();
}
function showNextInvite() {
  if (window._creatingRoom || window._suppressInvitePop) return;
  var now = serverNow();
  // A stale/expired currentInvite (background timer throttling) must
  // never block every later invite from showing (v12.24).
  if (currentInvite && now >= (currentInvite.expiresAt || currentInvite.createdAt + INVITE_TTL_MS)) {
    if (window._pendingInvites) delete window._pendingInvites[currentInvite.id];
    currentInvite = null;
    $("invite-pop").classList.add("hidden");
  }
  var list = Object.keys(window._pendingInvites || {})
    .map(function (id) { return window._pendingInvites[id]; })
    .filter(function (inv) { return now < (inv.expiresAt || inv.createdAt + INVITE_TTL_MS); })
    .filter(function (inv) { return !inviteDismissed(inv.id, inv.token || ""); })
    // Show even when already in a room: presence can read "at home"
    // while this session sits in a lobby, so the sender sent a plain
    // invite — suppressing it here expired it unseen and the third
    // friend could never join (v12.17). Accept leaves the old room
    // only after the new join succeeds (joinRoom hadPrev path).
    .sort(function (a, b) { return (a.expiresAt || a.createdAt) - (b.expiresAt || b.createdAt); });
  if (!list.length) return;
  // Keep the open invite unless it vanished; if its popup was hidden by
  // another overlay/back race, simply show it again.
  if (!currentInvite || !list.some(function (inv) { return inv.id === currentInvite.id; }))
    currentInvite = list[0];
  else
    currentInvite = list.find(function (inv) { return inv.id === currentInvite.id; });
  if (currentInvite.type === "reservation") {
    $("invite-text").textContent = currentInvite.fromName + " is waiting for you and wants to play with you!";
    $("invite-accept").textContent = currentInvite.roomCode
      ? ((roomCode && !botMode && !spectating) ? "Leave & Join" : "Join Room")
      : "Leave Room";
    $("invite-decline").textContent = "Ignore";
  } else {
    $("invite-text").textContent = currentInvite.fromName + " invited you to play " + (currentInvite.gameType === "bluff" ? "Bluff" : "Thulla") + "!";
    $("invite-accept").textContent = (roomCode && !botMode && !spectating && roomCode !== currentInvite.roomCode)
      ? "Leave & Join" : "Join Room";
    $("invite-decline").textContent = "Decline";
  }
  $("invite-pop").classList.remove("hidden");
  var shownId = currentInvite.id, shownToken = currentInvite.token || "";
  var shownKey = shownId + "|" + shownToken + "|" + currentInvite.expiresAt;
  if (window._inviteTimerKey === shownKey) return;
  window._inviteTimerKey = shownKey;
  var waitMs = Math.max(1000, (currentInvite.expiresAt || now + INVITE_TTL_MS) - now);
  setTimeout(function () {
    if (currentInvite && currentInvite.id === shownId &&
        (currentInvite.token || "") === shownToken &&
        serverNow() >= (currentInvite.expiresAt || 0)) {
      pruneOldDoc("invites", shownId);
      if (window._pendingInvites) delete window._pendingInvites[shownId];
      currentInvite = null;
      window._inviteTimerKey = "";
      $("invite-pop").classList.add("hidden");
      toast("Invite expired");
      showNextInvite();
    }
  }, waitMs);
}

var prevOnlineIds = null;
function notify(title, body, chatPid) {
  // Notifications are on by default (no toggle button); the browser
  // permission below is the only gate. Prefer the service worker
  // registration (registered in wiring.js): page-constructor
  // notifications are blocked/ignored on Android Chrome, while
  // registration.showNotification works there and in background.
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  var opts = { body: body, icon: "icon-192.png", badge: "icon-192.png",
    tag: chatPid ? "thulla-dm-" + chatPid : "thulla-" + title,
    data: { chatPid: chatPid || "" } };
  if (window._swReg && window._swReg.showNotification) {
    window._swReg.showNotification(title, opts).catch(function () {});
    return;
  }
  try {
    var n = new Notification(title, opts);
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
  st.updatedAt = serverNow();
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
  // Listener re-delivery with no document changes: nothing to repaint.
  if (playersLoaded && snap.docChanges && !snap.docChanges().length) return;
  playersLoaded = true;
  // Our own server-stamped heartbeat calibrates serverNow().
  if (isServerSnap(snap)) snap.forEach(function (d) {
    if (d.id === me.id) noteServerTime(ownHeartbeatMs(d.data()));
  });
  var now = serverNow();
  onlinePlayers = []; allPlayers = [];
  var mineRaw = null;
  snap.forEach(function (d) {
    var p = d.data();
    if (d.id === me.id) mineRaw = p;
    if (!p.name || !p.username) return; // demo/old users hidden
    var eff = effectivePresence(p, d.id);
    var cappedAt = eff.onlineAt;
    var online = eff.online;
    var entry = { id: d.id, name: p.name, username: p.username || "", photo: p.photo || "",
      room: online ? eff.room : "", roomList: online ? eff.roomList : [],
      voice: online ? eff.voice : "",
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
    // Friend-online notifications: background only, at most once per
    // friend per 15 minutes, and only after they were genuinely away
    // (heartbeat flapping across the online window used to spam).
    window._onlineNotifiedAt = window._onlineNotifiedAt || {};
    window._offlineSince = window._offlineSince || {};
    Object.keys(prevOnlineIds).forEach(function (id) {
      if (!nowOnline[id] && !window._offlineSince[id]) window._offlineSince[id] = Date.now();
    });
    Object.keys(nowOnline).forEach(function (id) {
      var wasAway = window._offlineSince[id] && Date.now() - window._offlineSince[id] > 3 * 60 * 1000;
      if (!prevOnlineIds[id] && document.hidden && wasAway &&
          Date.now() - (window._onlineNotifiedAt[id] || 0) > 15 * 60 * 1000) {
        window._onlineNotifiedAt[id] = Date.now();
        notify("Thulla Game", nowOnline[id].name + " is online now 🟢");
      }
      if (nowOnline[id]) delete window._offlineSince[id];
    });
  }
  prevOnlineIds = nowOnline;
  /* Presence watchdog: if another tab/session of this account (or a
     late pagehide write) zeroed our presence or moved it out of the
     room we are visibly sitting in, reclaim it at once instead of
     waiting out the 60s heartbeat dedupe — that wait is what let the
     lobby prune kick the room creator and transfer host (v12.16).
     Only a visible session in a room reclaims, so a home tab never
     fights the app session that is actually playing. */
  if (mineRaw && me.name && !document.hidden &&
      !(snap.metadata && snap.metadata.hasPendingWrites)) {
    var expectedRoom = (botMode || spectating || window._creatingRoom) ? "" : (roomCode || "");
    var mySess = (mineRaw.sessions || {})[myPresenceSession];
    var sessBad = !mySess || !tsMs(mySess.onlineAt) ||
      (expectedRoom && (mySess.room || "") !== expectedRoom);
    if ((sessBad || !tsMs(mineRaw.onlineAt)) &&
        Date.now() - (window._hbWatchdogAt || 0) > 5000) {
      window._hbWatchdogAt = Date.now();
      resetHeartbeatSig(); heartbeat();
    }
  }
  renderOnline(); renderInviteList();
  if (screenVisible("lobby") || screenVisible("game")) renderVoice();
  if (roomCode && !botMode) connectVoicePeers();
  reprocessRooms();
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
var _roomFirstSeenAt = {}; // code -> serverNow when this client first saw it
var _roomsRenderSig = "";
/* Age of a room timestamp, clamped: a fast phone clock writes future
   timestamps (age would stay negative and the room would never clean
   up) and a slow clock writes old ones (a brand-new room looks stale
   and gets deleted). Future => age since first seen here; the
   first-seen guard in cleanupStaleRoom covers the slow-clock case. */
function roomAgeMs(code, ts) {
  ts = tsMs(ts);
  if (!ts) return Infinity;
  var age = serverNow() - ts;
  if (age < 0) {
    var seen = _roomFirstSeenAt[code];
    return seen ? Math.max(0, serverNow() - seen) : 0;
  }
  return age;
}
/* ---------- one user, one active room (duplicate open rooms) ----------
   A host could end up with two open lobby rooms at once (created one,
   went home / closed the app without leaving, created another; or two
   devices): createRoom only cleaned up the previous room of THIS
   session, and the Open rooms list happily showed both. Three layers:
   1. dedupeOpenRoomsByHost: the list shows one room per host — the
      room the viewer is in, else host-present, else member-present,
      else newest.
   2. cleanupOwnDuplicateRooms (every rooms snapshot): stale duplicate
      lobby/finished rooms hosted by me are closed safely — only my
      membership is removed; a sole room is deleted, a room with
      friends waiting continues under a transferred host. A duplicate
      another session of my account is actively sitting in, and any
      playing/live room, are never touched.
   3. closePreviousOwnRoomsAfterCreate (createRoom success): creating
      a room closes my previous own lobby/finished rooms (and ghost
      guest memberships), so the new room is my only active room. */
function myPresenceCodeMap() {
  var map = {};
  var eff = effectivePresence((window.playersDir || {})[me.id], me.id);
  (eff.roomList || []).forEach(function (c) { if (c) map[c] = true; });
  if (roomCode && !botMode && !spectating) map[roomCode] = true;
  return map;
}
/* Presence for room-list purposes. playerPresentInRoom answers for me
   only from THIS session's roomCode; a second device of my account
   sitting in my duplicate room must also count as present there. */
function roomPresenceFn() {
  var mine = myPresenceCodeMap();
  return function (pid, code) {
    if (pid === me.id) return !!mine[code];
    return playerPresentInRoom({ id: pid }, code);
  };
}
function openRoomRank(r, presentFn, currentCode) {
  var hostPresent = !!(r.hostId && presentFn(r.hostId, r.code));
  var memberPresent = (r.playerIds || []).some(function (pid) {
    return presentFn(pid, r.code);
  });
  return [r.code === currentCode ? 1 : 0, hostPresent ? 1 : 0,
    memberPresent ? 1 : 0, Math.max(r.updatedAt || 0, r.createdAt || 0),
    r.count || 0];
}
function openRoomOutranks(a, b, presentFn, currentCode) {
  var ra = openRoomRank(a, presentFn, currentCode);
  var rb = openRoomRank(b, presentFn, currentCode);
  for (var i = 0; i < ra.length; i++) {
    if (ra[i] !== rb[i]) return ra[i] > rb[i];
  }
  return String(a.code) > String(b.code); // deterministic tie-break
}
function dedupeOpenRoomsByHost(list, presentFn, currentCode) {
  var keeperByHost = {};
  list.forEach(function (r) {
    var key = r.hostId ? "host:" + r.hostId : "code:" + r.code;
    var cur = keeperByHost[key];
    if (!cur || openRoomOutranks(r, cur, presentFn, currentCode))
      keeperByHost[key] = r;
  });
  return list.filter(function (r) {
    var key = r.hostId ? "host:" + r.hostId : "code:" + r.code;
    return keeperByHost[key] === r;
  });
}
/* Which of MY duplicate host rooms may be auto-closed from a snapshot.
   docs: [{id, data}]. opts: {myId, activeCode, hostPresentCodes,
   memberPresentFn(code, pid), ageFn(code, ts), graceMs}.
   Returns {codes, deferred} — deferred means a candidate is only
   waiting out the grace window, so the caller should retry shortly. */
function ownDuplicateRoomCandidates(docs, opts) {
  var pool = [], closable = [];
  docs.forEach(function (d) {
    var r = d.data || {};
    if (r.type === "dm" || r.hostId !== opts.myId) return;
    if (r.status !== "lobby" && r.status !== "finished" &&
        r.status !== "playing") return;
    var entry = { code: d.id, data: r };
    pool.push(entry);
    if (r.status !== "playing") closable.push(entry);
  });
  function hostPresent(code) { return !!opts.hostPresentCodes[code]; }
  function othersPresent(entry) {
    return (entry.data.players || []).some(function (p) {
      return p.id !== opts.myId && opts.memberPresentFn(entry.code, p.id);
    });
  }
  var candidates = [];
  if (opts.activeCode) {
    /* I am active in a room (mine or a friend's): every other lobby/
       finished room I host is a duplicate. Friends waiting in it are
       protected by host transfer on close; a duplicate another
       session of my account is sitting in is left alone. */
    candidates = closable.filter(function (e) {
      return e.code !== opts.activeCode && !hostPresent(e.code);
    });
  } else if (closable.length) {
    /* At home / bots / spectating: keep one room — a playing room if
       I have one (never closable), else the best lobby/finished room
       (host-present, then friends waiting, then newest). Only
       duplicates with nobody in them at all are stale enough to
       auto-close; a duplicate with friends waiting stays until I
       enter the keeper, when the activeCode branch closes it. */
    var playing = pool.filter(function (e) { return e.data.status === "playing"; });
    var keeper = null;
    if (!playing.length) {
      var presentFn = function (pid, code) {
        return pid === opts.myId ? hostPresent(code)
          : opts.memberPresentFn(code, pid);
      };
      closable.forEach(function (e) {
        var pseudo = { code: e.code, hostId: e.data.hostId,
          playerIds: (e.data.players || []).map(function (p) { return p.id; }),
          createdAt: tsMs(e.data.createdAt),
          updatedAt: tsMs(e.data.updatedAt || e.data.createdAt),
          count: (e.data.players || []).length };
        if (!keeper || openRoomOutranks(pseudo, keeper.pseudo, presentFn, null))
          keeper = { entry: e, pseudo: pseudo };
      });
    }
    candidates = closable.filter(function (e) {
      if (keeper && e === keeper.entry) return false;
      return !hostPresent(e.code) && !othersPresent(e);
    });
  }
  var codes = [], deferred = false;
  candidates.forEach(function (e) {
    /* Grace on creation time: a duplicate created seconds ago may be
       another session whose presence heartbeat has not landed yet —
       closing it would kick that session out of its brand-new room. */
    var age = opts.ageFn(e.code, e.data.createdAt || e.data.updatedAt);
    if (age < opts.graceMs) { deferred = true; return; }
    codes.push(e.code);
  });
  return { codes: codes, deferred: deferred };
}
/* Previous own lobby/finished rooms to close after a successful
   create. Only rooms created before this create attempt started: two
   devices creating at the same moment must not delete each other's
   brand-new room (the snapshot dedupe + stale cleanup resolve that
   pair instead). Playing rooms are never closed here. */
function createCloseRoomCandidates(docs, myId, createdCode, prevCode, claimStartMs) {
  var codes = [];
  docs.forEach(function (d) {
    var r = d.data || {};
    if (r.type === "dm" || r.hostId !== myId) return;
    if (r.status !== "lobby" && r.status !== "finished") return;
    if (d.id === createdCode || d.id === prevCode) return;
    var created = tsMs(r.createdAt);
    if (created > claimStartMs) return;
    if (created === claimStartMs && String(d.id) > String(createdCode)) return;
    codes.push(d.id);
  });
  return codes;
}
/* Ghost guest memberships to drop after a successful create: lobby/
   finished rooms I am a member of but do not host, that no session of
   my account is present in, and that I did not join seconds ago
   (presence of another session may not have landed yet). */
function createCloseGuestRoomCandidates(docs, myId, createdCode, prevCode, myPresentCodes, nowMs) {
  var codes = [];
  docs.forEach(function (d) {
    var r = d.data || {};
    if (r.type === "dm" || r.hostId === myId) return;
    if (r.status !== "lobby" && r.status !== "finished") return;
    if (d.id === createdCode || d.id === prevCode) return;
    if (myPresentCodes[d.id]) return;
    var mine = (r.players || []).filter(function (p) { return p.id === myId; })[0];
    if (!mine) return;
    var joined = tsMs(mine.joinedAt);
    if (joined && nowMs - joined < 20000 && nowMs - joined > -20000) return;
    codes.push(d.id);
  });
  return codes;
}
var _dupRoomCloseAt = {};
/* Close one duplicate lobby/finished room safely: remove ONLY my
   membership in a transaction that rechecks the room is still
   lobby/finished (a room that started playing meanwhile, or that I
   re-entered, is never touched). Sole member -> room deleted; friends
   remaining -> host transfers to a present player / creator / next
   player, exactly like an explicit leave, so nobody waiting is
   kicked. My pending invites/reservations to a room that died or
   that I hosted are expired; guest invites to a continuing room stay
   valid. Throttled per room unless forced (explicit create). */
function closeOwnLobbyRoom(code, myId, force) {
  if (!code || !myId || OFFLINE) return Promise.resolve(false);
  var now = Date.now();
  if (!force && _dupRoomCloseAt[code] && now - _dupRoomCloseAt[code] < 30000)
    return Promise.resolve(false);
  _dupRoomCloseAt[code] = now;
  var ref = db.collection("rooms").doc(code);
  var result = null;
  return db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) return;
      var r = doc.data();
      if (r.type === "dm") return;
      if (r.status !== "lobby" && r.status !== "finished") return;
      if (code === roomCode) return; // I am in / watching it now
      if (window._creatingRoom === code) return;
      var players = r.players || [];
      if (!players.some(function (p) { return p.id === myId; })) return;
      var wasHost = r.hostId === myId;
      var kept = players.filter(function (p) { return p.id !== myId; });
      if (!kept.length) {
        tx.delete(ref);
        result = { deleted: true, wasHost: wasHost };
        return;
      }
      var upd = { players: kept, updatedAt: serverNow() };
      if (wasHost) {
        var keptPresent = kept.filter(function (p) {
          return playerPresentInRoom(p, code);
        });
        var nextHost = keptPresent.find(function (p) { return p.id === r.creatorId; }) ||
          keptPresent[0] ||
          kept.find(function (p) { return p.id === r.creatorId; }) || kept[0];
        upd.hostId = nextHost.id; upd.hostName = nextHost.name;
      }
      tx.update(ref, upd);
      result = { deleted: false, wasHost: wasHost };
    });
  }).then(function () {
    if (!result) return false;
    if (result.deleted || result.wasHost) expireMyPendingInvites(code);
    try {
      if (roomCode !== code &&
          localStorage.getItem("thulla-last-room") === code)
        localStorage.removeItem("thulla-last-room");
    } catch (e) {}
    return true;
  }).catch(function () { return false; });
}
function cleanupOwnDuplicateRooms(docs) {
  // playersLoaded: before the presence snapshot lands, another
  // session sitting in the duplicate reads as absent — never close
  // a room on unknown presence.
  if (!me.id || OFFLINE || !playersLoaded || busy.create || busy.join ||
      window._creatingRoom || window._createPrev) return;
  var res = ownDuplicateRoomCandidates(docs, {
    myId: me.id,
    activeCode: (!botMode && !spectating && roomCode) ? roomCode : null,
    hostPresentCodes: myPresenceCodeMap(),
    memberPresentFn: function (code, pid) {
      return playerPresentInRoom({ id: pid }, code);
    },
    ageFn: roomAgeMs,
    graceMs: 15000
  });
  res.codes.forEach(function (code) { closeOwnLobbyRoom(code, me.id, false); });
  if (res.deferred && !window._dupCleanupTimer) {
    window._dupCleanupTimer = setTimeout(function () {
      window._dupCleanupTimer = null;
      if (!_lastRoomsDocs) return;
      _roomsRenderSig = "";
      processRoomsSnapshot({ forEach: function (fn) {
        _lastRoomsDocs.forEach(function (d) {
          fn({ id: d.id, data: function () { return d.data; } });
        });
      } });
    }, 16000);
  }
}
/* After a successful create the new room is my only active room:
   close previous own lobby/finished rooms (server query by hostId —
   the snapshot may not have the ghost duplicate, or may be stale) and
   drop ghost guest memberships from the snapshot. The previous room
   of this session is excluded: cleanupCreatePrev already handled it
   (including a playing room the user confirmed leaving). Fire and
   forget: a cleanup failure never fails the create; the snapshot
   cleanup retries. */
function closePreviousOwnRoomsAfterCreate(myId, createdCode, prevCode, claimStartMs) {
  if (!myId || OFFLINE) return;
  try {
    db.collection("rooms").where("hostId", "==", myId)
      .get({ source: "server" }).then(function (snap) {
        var docs = [];
        snap.forEach(function (d) { docs.push({ id: d.id, data: d.data() }); });
        createCloseRoomCandidates(docs, myId, createdCode, prevCode, claimStartMs)
          .forEach(function (code) { closeOwnLobbyRoom(code, myId, true); });
      }).catch(function () {});
  } catch (e) {}
  if (playersLoaded) createCloseGuestRoomCandidates(_lastRoomsDocs || [], myId,
    createdCode, prevCode, myPresenceCodeMap(), serverNow())
    .forEach(function (code) { closeOwnLobbyRoom(code, myId, true); });
}
function processRoomsSnapshot(snap) {
  var docs = [];
  snap.forEach(function (d) { docs.push({ id: d.id, data: d.data() }); });
  _lastRoomsDocs = docs;
  var seenCodes = {};
  docs.forEach(function (d) {
    seenCodes[d.id] = true;
    if (!_roomFirstSeenAt[d.id]) _roomFirstSeenAt[d.id] = serverNow();
  });
  Object.keys(_roomFirstSeenAt).forEach(function (c) {
    if (!seenCodes[c]) delete _roomFirstSeenAt[c];
  });
  var nextOpen = [], nextLive = [];
  docs.forEach(function (d) {
    var r = d.data;
    if (cleanupStaleRoom(d.id, r)) return;
    if (!r.private && (r.status === "lobby" || r.status === "finished") && (r.players || []).length < 8) {
      nextOpen.push({ code: d.id, status: r.status, hostName: r.hostName, hostId: r.hostId, count: (r.players || []).length, gameType: r.gameType || "thulla",
        createdAt: tsMs(r.createdAt), updatedAt: tsMs(r.updatedAt || r.createdAt),
        players: r.players || [], playerIds: (r.players || []).map(function (pl) { return pl.id; }) });
    }
    if (!r.private && r.status === "playing") {
      nextLive.push({ code: d.id, hostName: r.hostName,
        count: (r.players || []).length,
        names: (r.players || []).map(function (p) { return p.name; }).join(", ") });
    }
  });
  // One room per host in the list: a duplicate ghost lobby of the
  // same host must not show twice (present room wins, else newest).
  nextOpen = dedupeOpenRoomsByHost(nextOpen, roomPresenceFn(),
    (!botMode && !spectating) ? roomCode : null);
  // Chat/emoji/move writes in any room re-deliver this snapshot; only
  // repaint the lists when what they show actually changed.
  var sig = nextOpen.map(function (r) {
    return [r.code, r.status, r.hostId, r.hostName, r.count, r.gameType, r.playerIds.join(",")].join(":");
  }).join("|") + "#" + nextLive.map(function (g) {
    return [g.code, g.hostName, g.count, g.names].join(":");
  }).join("|");
  nextOpen.forEach(function (r) {
    var mine = r.hostId === me.id || (r.playerIds || []).indexOf(me.id) !== -1;
    r._joinable = mine || hostPresentForJoin(r.hostId, r.code, r);
  });
  openRooms = nextOpen; liveGames = nextLive;
  // Close my own stale duplicate host rooms even when the deduped
  // list did not change (a ghost duplicate appearing does not change
  // the sig, so this must run before the sig early-return below).
  cleanupOwnDuplicateRooms(docs);
  if (sig === _roomsRenderSig) return;
  _roomsRenderSig = sig;
  renderRooms(); renderLiveGames();
}
function reprocessRooms() {
  if (!_lastRoomsDocs) return;
  /* Presence updates arrive with every heartbeat; only rebuild the
     list when a shown lobby has actually gone stale, otherwise the
     Request/Join buttons would be recreated under the user's finger. */
  var now = serverNow();
  var anyStale = openRooms.some(function (r) {
    if (r.code === roomCode) return false;
    var present = (r.playerIds || []).some(function (id) {
      return playerPresentInRoom({ id: id }, r.code);
    });
    return !present && (hostOfflineLong(r, r.updatedAt, now) ||
      roomAgeMs(r.code, r.updatedAt) > 5 * 60 * 1000);
  });
  // Host just left/returned to the room (or went offline/online): the
  // Join button must appear/disappear now, not only when the lobby
  // crosses the stale threshold.
  var presenceChanged = openRooms.some(function (r) {
    var mine = r.hostId === me.id || (r.playerIds || []).indexOf(me.id) !== -1;
    var joinable = mine || hostPresentForJoin(r.hostId, r.code, r);
    return joinable !== !!r._joinable;
  });
  var _presenceFn = roomPresenceFn();
  var _currentCode = (!botMode && !spectating) ? roomCode : null;
  var hiddenReturned = (_lastRoomsDocs || []).some(function (d) {
    var r = d.data;
    if (!r || r.private || (r.status !== "lobby" && r.status !== "finished")) return false;
    if ((r.players || []).length >= 8) return false;
    if (openRooms.some(function (x) { return x.code === d.id; })) return false;
    /* A duplicate suppressed by the one-room-per-host dedupe is not
       "returned" just because someone is present in it — that would
       reprocess on every presence tick. It only forces a rebuild
       when it now outranks the shown keeper (host moved into it). */
    var keeper = r.hostId ? openRooms.filter(function (x) {
      return x.hostId === r.hostId;
    })[0] : null;
    if (keeper) {
      var pseudo = { code: d.id, hostId: r.hostId,
        playerIds: (r.players || []).map(function (p) { return p.id; }),
        createdAt: tsMs(r.createdAt), updatedAt: tsMs(r.updatedAt || r.createdAt),
        count: (r.players || []).length };
      return openRoomOutranks(pseudo, keeper, _presenceFn, _currentCode);
    }
    return (r.players || []).some(function (p) { return playerPresentInRoom(p, d.id); });
  });
  // My own duplicate host room became closable (grace passed, other
  // session left it, I entered another room): rebuild so the snapshot
  // cleanup closes it without waiting for a rooms write.
  var ownDuplicate = false;
  if (me.id && !OFFLINE && playersLoaded && !busy.create && !busy.join &&
      !window._creatingRoom && !window._createPrev) {
    var dupRes = ownDuplicateRoomCandidates(_lastRoomsDocs || [], {
      myId: me.id,
      activeCode: _currentCode,
      hostPresentCodes: myPresenceCodeMap(),
      memberPresentFn: function (code, pid) {
        return playerPresentInRoom({ id: pid }, code);
      },
      ageFn: roomAgeMs,
      graceMs: 15000
    });
    ownDuplicate = dupRes.codes.length > 0;
  }
  if (!anyStale && !presenceChanged && !hiddenReturned && !ownDuplicate) return;
  _roomsRenderSig = ""; // force repaint with the new presence state
  processRoomsSnapshot({ forEach: function (fn) {
    _lastRoomsDocs.forEach(function (d) { fn({ id: d.id, data: function () { return d.data; } }); });
  } });
}
/* Polling fallback: guarantees fresh data even if the live listener stalls
   (some phone WebViews drop the realtime connection). */
/* Invite/request poll fallback (v12.24): these used to rely only on
   listeners. One listener death + restart backoff meant a 10s join
   request / 30s invite expired unseen — "invite show nahi ho raha,
   request host tak nahi ja rahi". Poll on listener error, manual
   refresh and app focus, reusing the exact listener handlers. */
function pollInviteRequestData(force) {
  var h = window._inviteReqHandlers;
  if (!isLoggedIn() || OFFLINE || !h || window._inviteReqPolling) return;
  if (!force && Date.now() - (window._inviteReqPollAt || 0) < 4000) return;
  if (force && Date.now() - (window._inviteReqPollAt || 0) < 1500) return;
  window._inviteReqPollAt = Date.now(); window._inviteReqPolling = true;
  // A hung promise must not disable polling forever (dead socket).
  setTimeout(function () { window._inviteReqPolling = false; }, 12000);
  var jobs = [
    db.collection("joinRequests").where("toHostId", "==", me.id).where("status", "==", "pending")
      .get({ source: "server" }).then(h.toReq),
    db.collection("joinRequests").where("fromId", "==", me.id)
      .get({ source: "server" }).then(h.fromReq),
    db.collection("invites").where("toId", "==", me.id).where("status", "==", "pending")
      .get({ source: "server" }).then(h.toInv),
    db.collection("invites").where("fromId", "==", me.id)
      .get({ source: "server" }).then(h.fromInv)
  ];
  if (roomCode && !botMode) {
    var code = roomCode;
    jobs.push(db.collection("joinRequests").where("roomCode", "==", code)
      .where("status", "==", "pending").get({ source: "server" }).then(function (snap) {
        if (roomCode !== code) return;
        var freshIds = {};
        snap.forEach(function (d) {
          var r = d.data(); r.id = d.id;
          if (docAgeMs(r.createdAt) >= JOIN_REQ_TTL_MS) return;
          freshIds[d.id] = true;
          var i = joinRequests.findIndex(function (x) { return x.id === r.id; });
          if (i === -1) joinRequests.push(r); else joinRequests[i] = r;
        });
        joinRequests = joinRequests.filter(function (r) {
          return r.roomCode !== code || freshIds[r.id] || docAgeMs(r.createdAt) < JOIN_REQ_TTL_MS;
        });
        _joinReqRenderKey = ""; renderJoinRequests();
      }));
  }
  Promise.all(jobs).catch(function () {}).finally(function () {
    window._inviteReqPolling = false;
  });
}
function pollLobbyData() {
  if (!isLoggedIn() || window._lobbyPolling) return;
  if (Date.now() - (window._lobbyPollAt || 0) < 10000) return; // tab-return burst guard
  window._lobbyPollAt = Date.now(); window._lobbyPolling = true;
  pollInviteRequestData(true);
  Promise.all([
    db.collection("players").get({ source: "server" }).then(function (snap) { window._playersLiveAt = Date.now(); applyPlayers(snap); }),
    roomsQuery().get({ source: "server" }).then(function (snap) { window._roomsLiveAt = Date.now(); processRoomsSnapshot(snap); })
  ]).catch(function () {}).finally(function () { window._lobbyPolling = false; });
}
var moveSyncPending = 0, moveSyncSettledAt = 0;
function pollRoom() {
  if (!roomCode || botMode || window._creatingRoom) return;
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
    var _pendP = ((room && room.chat) || []).filter(function (m) { return m.pending; });
    if (_pendP.length) {
      var _knownP = {};
      (fresh.chat || []).forEach(function (m) { _knownP[m.from + "|" + m.at + "|" + m.text] = true; });
      _pendP = _pendP.filter(function (m) { return !_knownP[m.from + "|" + m.at + "|" + m.text]; });
      if (_pendP.length) fresh.chat = (fresh.chat || []).concat(_pendP).slice(-30);
    }
    if (JSON.stringify(fresh) !== JSON.stringify(room)) { room = fresh; renderRoom(); }
  }).catch(function () {});
}
function resyncRoomFromServer(code) {
  if (!code || roomCode !== code || botMode || spectating || window._creatingRoom) return Promise.resolve(false);
  return db.collection("rooms").doc(code).get({ source: "server" }).then(function (doc) {
    if (!doc.exists || roomCode !== code || botMode || spectating) return false;
    var _freshR = doc.data();
    var _pendR = ((room && room.chat) || []).filter(function (m) { return m.pending; });
    if (_pendR.length) {
      var _knownR = {};
      (_freshR.chat || []).forEach(function (m) { _knownR[m.from + "|" + m.at + "|" + m.text] = true; });
      _pendR = _pendR.filter(function (m) { return !_knownR[m.from + "|" + m.at + "|" + m.text]; });
      if (_pendR.length) _freshR.chat = (_freshR.chat || []).concat(_pendR).slice(-30);
    }
    room = _freshR; renderRoom(); return true;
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
  if (now - roomPollAt < (quiet ? 8000 : 60000)) return; // listener is primary; poll is fallback only
  roomPollAt = now; pollRoom();
}, 2500);
function refreshPresenceAges() {
  var now = serverNow(), changed = false;
  allPlayers.forEach(function (p) {
    var online = isFreshOnline(p.onlineAt, now);
    if (p.online !== online) changed = true;
    p.online = online;
    if (!online && (p.room || p.voice)) { p.room = ""; p.roomList = []; p.voice = ""; changed = true; }
    var dir = (window.playersDir || {})[p.id];
    if (dir && !online && (dir.room || dir.voice)) { dir.room = ""; dir.roomList = []; dir.voice = ""; changed = true; }
  });
  onlinePlayers = allPlayers.filter(function (p) { return p.online; });
  reprocessRooms(); // host crossed the offline line: drop stale lobby now
  // Recheck timers: these used to run only on a fresh snapshot/render,
  // so a finished room with an offline host (Play Again stuck), a ghost
  // lobby player, or an expired join request could sit forever when
  // nothing else changed. This 5s tick re-evaluates all three.
  if (typeof pruneStaleLobbyPlayers === "function") pruneStaleLobbyPlayers();
  if (typeof maybeTransferFinishedHost === "function") maybeTransferFinishedHost();
  renderJoinRequests();
  if (changed) {
    prevOnlineIds = {};
    onlinePlayers.forEach(function (p) { prevOnlineIds[p.id] = p; });
    lastOnlineKey = ""; renderOnline(); renderInviteList();
    if (screenVisible("lobby") || screenVisible("game")) renderVoice();
    if (roomCode && !botMode) connectVoicePeers();
  } else renderOnline(); // reserve-ignore minute text / last-seen age
}
setInterval(function () { if (me.name && !document.hidden) refreshPresenceAges(); }, 5000);
setInterval(function(){ if (!document.hidden && me.name && (Date.now() - (window._playersLiveAt || 0) > 50000 || Date.now() - (window._roomsLiveAt || 0) > 50000)) pollLobbyData(); }, 25000);
/* Periodic invite/request poll (v12.25): a stalled listener meant a
   30s invite / 10s join request expired unseen — poll fallback only
   ran on error/focus. Visible app polls every 12s; a listener silent
   >75s restarts the whole lobby set. */
setInterval(function () {
  if (document.hidden || !me.name || OFFLINE) return;
  pollInviteRequestData(false);
  var silent = Date.now() - Math.max(window._invitesLiveAt || 0, window._joinReqLiveAt || 0);
  if ((window._invitesLiveAt || window._joinReqLiveAt) && silent > 75000 &&
      Date.now() - (window._lobbyWatchdogAt || 0) > 75000) {
    window._lobbyWatchdogAt = Date.now();
    listenLobbyData(); resetHeartbeatSig(); heartbeat();
  }
}, 12000);
function refreshNow() {
  window._presenceClosed = false;
  if (Date.now() - (window._refreshAt || 0) < 3000) return;
  window._refreshAt = Date.now();
  resetHeartbeatSig(); // returning to the app must reclaim presence now, not after the 60s dedupe
  heartbeat();
  if (typeof startDmListener === "function") startDmListener();
  pollInviteRequestData(false); showNextInvite(); renderJoinRequests();
  if (Date.now() - (window._playersLiveAt || 0) > 50000 || Date.now() - (window._roomsLiveAt || 0) > 50000) pollLobbyData();
  if (Date.now() - (window._roomLiveAt || 0) > 15000) pollRoom();
}
document.addEventListener("visibilitychange", function () {
  if (!document.hidden) { refreshNow(); if (voiceOn) connectVoicePeers(); }
  else { resetHeartbeatSig(); heartbeat(); } // FORCE fresh timestamp before backgrounding: dedupe made this a no-op and the host read offline minutes later (v12.25)
});
window.addEventListener("focus", refreshNow);
window.addEventListener("pageshow", refreshNow);
window.thullaRefresh = refreshNow;

var lastOnlineKey = "";
function renderOnline() {
  if (!$("online-list")) return;
  if (!screenVisible("home")) return; // repainted by show("home")
  if (OFFLINE) {
    var _se = $("players-stats"); if (_se) _se.innerHTML = "";
    $("online-list").innerHTML = '<div class="empty">Offline — the players list needs internet. Bot games are available below.</div>';
    return;
  }
  var key = (playersLoaded ? "L|" : "W|") + Object.keys(window.playersDir || {}).sort().map(function (id) {
    var p = (window.playersDir || {})[id] || {};
    var onlineNow = isFreshOnline(p.onlineAt);
    var ignoreLeft = Math.max(0, Math.ceil((reserveIgnoreUntil(id) - serverNow()) / 60000));
    return id + ":" + (onlineNow ? 1 : Math.floor((serverNow() - tsMs(p.onlineAt)) / 60000)) + ":" +
      (onlineNow ? (p.room || "") : "") + ":" + Math.ceil(inviteLockLeftMs(reservedUntil, id) / 1000) + ":" + ignoreLeft +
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
    var ignoreMins = Math.max(1, Math.ceil((ignoreUntil - serverNow()) / 60000));
    var reserveBtn = (p.online && p.room && p.room !== roomCode)
      ? '<button class="small" style="margin-left:auto" data-reserve="' + esc(p.id) + '"' +
        (reservedIds[p.id] || ignoreUntil ? " disabled" : "") + ">" +
        (ignoreUntil ? "Ignored · wait " + ignoreMins + "m" : reservedIds[p.id] ? "Reserved ✓ " + Math.ceil(inviteLockLeftMs(reservedUntil, p.id) / 1000) + "s" : "Reserve") + "</button>"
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
  return !!(info && isFreshOnline(info.onlineAt) &&
    (info.room === code || (info.roomList || []).indexOf(code) !== -1));
}
var _pruneAt = {};
/* Evidence a lobby member is genuinely gone (not just heartbeat lag):
   - clean close: onlineAt === 0 (app/Chrome closed without leaving;
     this used to NEVER prune because the check required onlineAt > 0)
   - online fresh but heartbeat says they are in a different room
   - heartbeat stale beyond the limit (host present: 10 min, else 5)
   - account deleted from the directory long after joining
   A short joinedAt grace + continuous-stale grace below protect a
   player who just joined or is mid-reload (pagehide also writes 0). */
function playerGoneEvidence(p, code, hostPresent) {
  if (playerPresentInRoom(p, code)) return false;
  var joinedAge = p.joinedAt ? serverNow() - tsMs(p.joinedAt) : Infinity;
  if (joinedAge > -60000 && joinedAge < 60000) return false; // just joined
  var info = (window.playersDir || {})[p.id];
  if (!info) return playersLoaded && joinedAge > 10 * 60 * 1000;
  if (!tsMs(info.onlineAt)) return true; // clean close
  if (isFreshOnline(info.onlineAt)) return true; // fresh presence but not in this room (home/bots/other room): gone after joined+continuous grace
  var limit = hostPresent ? 10 * 60 * 1000 : 5 * 60 * 1000;
  return serverNow() - tsMs(info.onlineAt) > limit;
}
/* Remove gone players from a lobby room. Room continues with remaining
   players; if host was removed, next player becomes host; if nobody is
   left, room is deleted. One deterministic actor runs it (host if
   present, else first present player, else smallest online observer
   id for an all-ghost room) so every client does not pay for the same
   transaction. Transaction rechecks evidence = race-safe. */
function pruneStalePlayers(code, r) {
  if (!r || r.status !== "lobby" || !playersLoaded) return;
  var players = r.players || [];
  var present = players.filter(function (p) { return playerPresentInRoom(p, code); });
  var hostPresent = present.some(function (p) { return p.id === r.hostId; });
  var actor = hostPresent ? r.hostId
    : present.length ? present.map(function (p) { return p.id; }).sort()[0]
    : [me.id].concat(onlinePlayers.map(function (p) { return p.id; })).sort()[0];
  if (actor !== me.id) return;
  var stale = players.filter(function (p) {
    return playerGoneEvidence(p, code, hostPresent);
  });
  window._staleSeen = window._staleSeen || {};
  players.forEach(function (p) {
    if (stale.indexOf(p) === -1) delete window._staleSeen[code + ":" + p.id];
  });
  if (!stale.length) return;
  var now = Date.now();
  if (_pruneAt[code] && now - _pruneAt[code] < 30000) return;
  // Grace: only prune someone seen gone continuously, so a reload
  // (pagehide writes onlineAt 0, heartbeat restores seconds later) or
  // a lagging heartbeat is never kicked. The HOST gets 120s: presence
  // can legitimately read offline for up to ~60s (heartbeat dedupe /
  // another tab of the same account closing), and pruning the host
  // transfers host away from the room creator (v12.16 UR2XAE bug).
  // A truly gone ghost host still prunes, just 75s later.
  var ready = stale.filter(function (p) {
    if (p.id === me.id && code !== roomCode) return true;
    var k = code + ":" + p.id;
    if (!window._staleSeen[k]) { window._staleSeen[k] = now; return false; }
    return now - window._staleSeen[k] >= (p.id === r.hostId ? 120000 : 60000);
  });
  if (!ready.length) return;
  _pruneAt[code] = now;
  var ref = db.collection("rooms").doc(code);
  db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) return;
      var cur = doc.data();
      if (cur.status !== "lobby") return;
      var curPresent = (cur.players || []).filter(function (p) { return playerPresentInRoom(p, code); });
      var curHostPresent = curPresent.some(function (p) { return p.id === cur.hostId; });
      var kept = (cur.players || []).filter(function (p) {
        var wasReady = ready.some(function (sp) { return sp.id === p.id; });
        return !wasReady || !playerGoneEvidence(p, code, curHostPresent);
      });
      if (kept.length === (cur.players || []).length) return;
      if (!kept.length) { tx.delete(ref); return; }
      var upd = { players: kept, updatedAt: serverNow() };
      if (!kept.some(function (p) { return p.id === cur.hostId; })) {
        // The room creator, if still here, takes host back before
        // seat order does — creator is the natural host.
        var keptPresent = kept.filter(function (p) { return playerPresentInRoom(p, code); });
        var nextHost = keptPresent.find(function (p) { return p.id === cur.creatorId; }) ||
          keptPresent[0] ||
          kept.find(function (p) { return p.id === cur.creatorId; }) || kept[0];
        upd.hostId = nextHost.id; upd.hostName = nextHost.name;
      }
      tx.update(ref, upd);
    });
  }).catch(function () {});
}
/* Called from lobby render + the 5s presence tick: host (or first
   present player if host is a ghost) prunes gone lobby players so the
   room can start without them, even if no snapshot arrives. */
function pruneStaleLobbyPlayers() {
  if (!room || room.status !== "lobby" || !roomCode || spectating || botMode) return;
  pruneStalePlayers(roomCode, room);
}
var _staleRoomDeletedAt = {};
function deleteStaleRoom(code) {
  var now = Date.now();
  if (_staleRoomDeletedAt[code] && now - _staleRoomDeletedAt[code] < 60000) return;
  // Slow-clock guard: a room this client first saw moments ago may be
  // brand new with old-looking timestamps; never delete it yet. Other
  // clients that have seen it longer, or this one after 2 minutes,
  // can still clean it up.
  var firstSeen = _roomFirstSeenAt[code];
  if (firstSeen && serverNow() - firstSeen < 2 * 60 * 1000) return;
  _staleRoomDeletedAt[code] = now;
  // Transactional recheck: the snapshot that decided "stale" may be cached
  // or raced by a join/chat. Only delete if still stale on the server.
  var ref = db.collection("rooms").doc(code);
  db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) return;
      var r = doc.data();
      if (r.type === "dm") return;
      var age = roomAgeMs(code, r.updatedAt || r.createdAt);
      var empty = !(r.players || []).length;
      if (!(age > 10 * 60 * 1000 || (empty && age > 2 * 60 * 1000))) return;
      // Presence recheck inside the transaction: a host/member who
      // returned after the stale decision must not lose their room.
      var memberIds = (r.players || []).map(function (p) { return p.id; });
      return Promise.all(memberIds.map(function (pid) {
        return tx.get(db.collection("players").doc(pid)).then(function (d) {
          return { id: pid, data: d.exists ? d.data() : null };
        });
      })).then(function (docs) {
        var someoneHere = docs.some(function (d) {
          if (!d.data) return false;
          var eff = effectivePresence(d.data, d.id);
          return eff.online && eff.roomList.indexOf(code) !== -1;
        });
        if (!someoneHere) tx.delete(ref);
      });
    });
  }).catch(function () {});
}
/* Host offline for over 2 minutes? Unknown host (presence not loaded
   yet) is NOT stale, so a fresh room never flickers or gets deleted
   before the players snapshot arrives. onlineAt 0 means the app was
   closed (markOfflineNow); its duration is unknown, so the room's
   clamped updatedAt age is used for that case. */
function hostOfflineLong(r, last, now) {
  if (!r.hostId) return false;
  now = now || serverNow();
  if (r.hostId === me.id) return roomAgeMs(r.code || roomCode, last) > 2 * 60 * 1000;
  var info = (window.playersDir || {})[r.hostId];
  if (!info) return false;
  if (tsMs(info.onlineAt) > 0) return now - tsMs(info.onlineAt) > 2 * 60 * 1000;
  return roomAgeMs(r.code || "", last) > 2 * 60 * 1000;
}
function cleanupStaleRoom(code, r) {
  if (r && r.type === "dm") return true; // DM thread doc, not a game room
  var players = r.players || [];
  var touchedAgo = roomAgeMs(code, r.updatedAt || r.createdAt);
  if (!players.length) {
    if (touchedAgo > 2 * 60 * 1000) deleteStaleRoom(code);
    return true;
  }
  var someonePresent = players.some(function (p) { return playerPresentInRoom(p, code); });
  var last = tsMs(r.updatedAt || r.createdAt);
  var now = serverNow();
  if (!someonePresent && code !== roomCode) {
    // All-ghost lobby: prune gone members (host transfers, or the room
    // is deleted when empty) instead of leaving it listed forever.
    if (r.status === "lobby") pruneStalePlayers(code, r);
    /* Stale lobby/finished room: host offline > 2 min, or room
       untouched > 5 min. Hide it from Open rooms; delete only when
       untouched a full 10 minutes (clamped age + first-seen guard, so
       a wrong phone clock cannot delete a fresh room). An active room
       (anyone present, incl. a waiting guest) is kept. */
    if ((r.status === "lobby" || r.status === "finished") &&
        (hostOfflineLong({ hostId: r.hostId, code: code }, last, now) || touchedAgo > 5 * 60 * 1000)) {
      if (touchedAgo > 10 * 60 * 1000) deleteStaleRoom(code);
      return true;
    }
    // All humans inactive/left: end the room. Bots must never keep a
    // game going on their own.
    if (touchedAgo > 10 * 60 * 1000) {
      deleteStaleRoom(code);
      return true;
    }
    return false;
  }
  if (!someonePresent) return false; // my own room: never self-delete
  // Someone is here: room continues (even if host left — host transfers
  // on leave/prune). Just remove gone lobby sitters.
  if (code !== roomCode) pruneStalePlayers(code, r);
  return false;
}
function renderRooms() {
  var el = $("rooms-list");
  if (!el || !screenVisible("home")) return; // repainted by show("home")
  if (!openRooms.length) { el.innerHTML = '<div class="empty">No open room right now. Create one!</div>'; return; }
  el.innerHTML = openRooms.map(function (r) {
    var sent = requestedRooms[r.code];
    var cooldownLeft = sent ? 0 : requestCooldownLeftMs(r.code);
    var mine = r.hostId === me.id || (r.playerIds || []).indexOf(me.id) !== -1;
    // Direct Join only while the host is present IN this room. Host
    // offline, at home, in bots or in another room: Request only, so
    // nobody walks into a room whose host is not there.
    var joinable = mine || hostPresentForJoin(r.hostId, r.code, r);
    r._joinable = joinable;
    var hostOffline = !mine && hostIsOffline(r.hostId);
    var joining = window._joiningCode === r.code;
    var requestBtn = mine ? "" :
      '<button class="small" data-request="' + esc(r.code) + '" data-host="' + esc(r.hostId) + '"' +
      (sent || cooldownLeft > 0 ? " disabled" : "") + ">" +
      (sent ? "Requested ✓" : cooldownLeft > 0 ? "Wait " + Math.ceil(cooldownLeft / 1000) + "s" : "Request") + "</button>";
    var joinBtn = !joinable ? "" :
      '<button class="small secondary" data-join="' + esc(r.code) + '"' + (joining ? " disabled" : "") + ">" +
      (joining ? "Joining…" : "Join") + "</button>";
    return '<div class="player-line">🎴 ' + esc(r.hostName) + "'s " + (r.gameType === "bluff" ? "Bluff" : "Thulla") + " room" +
      '<span class="badge">' + r.count + '/8 players</span>' +
      (hostOffline ? '<span class="badge">⚪ Host offline</span>'
        : !joinable ? '<span class="badge">Host away — request only</span>' : "") +
      requestBtn + joinBtn + '</div>';
  }).join("");
  el.querySelectorAll("[data-join]").forEach(function (b) {
    b.onclick = function () { if (window.primeMicFromGesture) primeMicFromGesture(); joinRoom(b.getAttribute("data-join")); };
  });
  el.querySelectorAll("[data-request]").forEach(function (b) {
    b.onclick = function () { sendJoinRequest(b.getAttribute("data-request"), b.getAttribute("data-host")); };
  });
}
function renderLiveGames() {
  if (!$("live-games-list") || !screenVisible("home")) return;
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
  if (busy.join || busy.create) { toast("Please wait…"); return; }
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
function inviteLockLeftMs(map, id) { return Math.max(0, (map[id] || 0) - Date.now()); }
function inviteDocId(type, toId, code) {
  // One refreshed doc per sender/receiver/room/type: re-inviting every
  // 5s must not pile up duplicates or leave the receiver queueing an
  // old copy. inviteToken distinguishes each refresh.
  return type + "_" + me.id + "_" + toId + "_" + (code || "home");
}
function renderInviteList() {
  var el = $("invite-list");
  if (!el || !room || !screenVisible("lobby")) return; // repainted by show("lobby")
  if (!playersLoaded) {
    if (_inviteListKey !== "loading") { _inviteListKey = "loading"; el.innerHTML = '<div class="empty">Loading friends…</div>'; }
    return;
  }
  if (room.private && room.hostId !== me.id) {
    if (_inviteListKey !== "private-guest") {
      _inviteListKey = "private-guest";
      el.innerHTML = '<div class="empty">Only the host can invite players to this private room</div>';
    }
    return;
  }
  var inRoom = (room.players || []).map(function (p) { return p.id; });
  var inRoomNames = (room.players || []).map(function (p) { return (p.username || "").toLowerCase(); }).filter(Boolean);
  // Recently-online friends stay invitable (v12.25): presence stale by
  // a few minutes hid the third friend from the invite list entirely,
  // although an invite doc needs no presence to be delivered.
  var list = allPlayers.filter(function (p) {
    return p.id !== me.id && inRoom.indexOf(p.id) === -1 &&
      (p.online || (tsMs(p.onlineAt) && serverNow() - tsMs(p.onlineAt) < 10 * 60 * 1000)) &&
      p.room !== roomCode && (p.roomList || []).indexOf(roomCode) === -1 &&
      inRoomNames.indexOf((p.username || "").toLowerCase()) === -1;
  });
  var _key = roomCode + "|" + list.map(function (p) {
    return p.id + ":" + (p.online ? 1 : 0) + ":" + (p.room || "") + ":" + (p.roomList || []).join("/") + ":" +
      Math.ceil(inviteLockLeftMs(invitedUntil, p.id) / 1000) + ":" +
      Math.ceil(inviteLockLeftMs(reservedUntil, p.id) / 1000) + ":" +
      (reserveIgnoreUntil(p.id) ? 1 : 0) + ":" + p.name;
  }).join(",");
  if (_key === _inviteListKey) return;
  _inviteListKey = _key;
  var _scroll = el.scrollTop;
  if (!list.length) { el.innerHTML = '<div class="empty">No friend online right now</div>'; return; }
  el.innerHTML = list.map(function (p) {
    // Already in another room: a plain invite would expire unseen, so
    // offer Reserve (the waiting-for-you flow) instead.
    var inAnotherRoom = (p.room && p.room !== roomCode) ||
      (p.roomList || []).some(function (c) { return c && c !== roomCode; });
    if (inAnotherRoom) {
      var ignoreUntil = reserveIgnoreUntil(p.id);
      var rSent = reservedIds[p.id];
      return '<div class="player-line clickable-player" data-profile="' + esc(p.id) + '" title="View profile">' + avatarHtml(p.name, p.photo) + esc(p.name) +
        '<span class="badge">in a room</span>' +
        '<button class="small" style="margin-left:auto" data-reserve-invite="' + esc(p.id) + '"' +
        (rSent || ignoreUntil ? " disabled" : "") + ">" +
        (ignoreUntil ? "Ignored" : rSent ? "Reserved ✓ " + Math.ceil(inviteLockLeftMs(reservedUntil, p.id) / 1000) + "s" : "Reserve") + "</button></div>";
    }
    var sent = invitedIds[p.id];
    return '<div class="player-line clickable-player" data-profile="' + esc(p.id) + '" title="View profile">' + avatarHtml(p.name, p.photo) + esc(p.name) +
      (p.online ? "" : '<span class="badge">recently online</span>') +
      '<button class="small" style="margin-left:auto" data-invite="' + esc(p.id) + '"' +
      (sent ? " disabled" : "") + ">" + (sent ? "Invited ✓ " + Math.ceil(inviteLockLeftMs(invitedUntil, p.id) / 1000) + "s" : "Invite") + "</button></div>";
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
  try {
  db.collection("invites").where("fromId", "==", me.id).where("status", "==", "pending").get()
    .then(function (snap) {
      snap.forEach(function (d) {
        if ((d.data() || {}).roomCode === code) pruneOldDoc("invites", d.id);
      });
    }).catch(function () {});
  } catch (e) { /* never let invite cleanup break leaving/joining */ }
}
function serverTimestampOrNow() {
  return (!OFFLINE && firebase.firestore.FieldValue)
    ? firebase.firestore.FieldValue.serverTimestamp() : serverNow();
}
function sendInvite(toId) {
  if (window._creatingRoom || !roomCode || botMode || spectating) { toast("Room is being created…"); return; }
  if (room && room.private && room.hostId !== me.id) {
    toast("Only the host can invite players to a private room"); return;
  }
  if (!room || (room.status !== "lobby" && room.status !== "finished")) { toast("Invites can only be sent from the lobby"); return; }
  if ((room.players || []).length >= 8) { toast("Your room is full (8 players)"); return; }
  if (invitedIds[toId] && inviteLockLeftMs(invitedUntil, toId) > 0) return;
  var inviteToken = "iv" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  invitedIds[toId] = inviteToken;
  invitedUntil[toId] = Date.now() + INVITE_RESEND_MS; renderInviteList();
  var sentRoom = roomCode;
  // Kashif v12.24: re-invite every 5 seconds. The invite itself stays
  // valid 30s; refreshing the same doc with a new token re-pops it on
  // the receiver instead of queueing duplicate docs.
  setTimeout(function () {
    if (invitedIds[toId] === inviteToken) {
      delete invitedIds[toId]; delete invitedUntil[toId]; renderInviteList();
    }
  }, INVITE_RESEND_MS);
  withTimeout(db.collection("invites").doc(inviteDocId("invite", toId, sentRoom)).set({
    toId: toId, fromId: me.id, fromName: me.name, type: "invite",
    roomCode: sentRoom, status: "pending", createdAt: serverTimestampOrNow(),
    expiresAt: serverNow() + INVITE_TTL_MS, inviteToken: inviteToken,
    gameType: (room && room.gameType === "bluff") ? "bluff" : "thulla"
  }), 12000, "invite-timeout").then(function () {
    toast("Invite sent — you can invite again in 5 seconds");
  }).catch(function () {
    toast("Invite failed, try again");
    if (invitedIds[toId] === inviteToken) { delete invitedIds[toId]; delete invitedUntil[toId]; }
    renderInviteList();
  });
}


function sendReservation(toId) {
  // No codeless reservation from a still-creating skeleton room: the
  // other player would leave their room with nowhere to join.
  if (window._creatingRoom) { toast("Room is being created — reserve in a moment"); return; }
  // Reserve means "come join me where I am waiting". A player mid-game
  // (real room, bot game or spectating) is not waiting: accepting would
  // try to join a room that rejects new players, land at home alone, or
  // drop the friend into a bot/spectated room that cannot take them.
  if (botMode || spectating || (roomCode && room && room.status === "playing")) {
    toast("Finish or leave your game before reserving a player"); return;
  }
  if (roomCode && room && (room.status === "lobby" || room.status === "finished") && (room.players || []).length >= 8) {
    toast("Your room is full (8 players) — free a seat before reserving"); return;
  }
  if (roomCode && room && room.private && room.hostId !== me.id) {
    toast("Only the host can invite players to a private room"); return;
  }
  var ignoreUntil = reserveIgnoreUntil(toId);
  if (ignoreUntil) {
    toast("This player ignored your reservation — try again in " +
      Math.max(1, Math.ceil((ignoreUntil - serverNow()) / 60000)) + " minutes");
    lastOnlineKey = ""; renderOnline(); return;
  }
  if (reservedIds[toId] && inviteLockLeftMs(reservedUntil, toId) > 0) return;
  var reserveToken = "rs" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  var reserveRoom = (roomCode && !botMode && !spectating) ? roomCode : "";
  reservedIds[toId] = reserveToken;
  reservedUntil[toId] = Date.now() + RESERVE_LOCK_MS;
  lastOnlineKey = ""; renderOnline(); renderInviteList();
  // Kashif v12.24: receiver in a room gets ONE reservation, then a
  // 30-second timer before another can be sent.
  setTimeout(function () {
    if (reservedIds[toId] === reserveToken) {
      delete reservedIds[toId]; delete reservedUntil[toId];
      lastOnlineKey = ""; renderOnline(); renderInviteList();
    }
  }, RESERVE_LOCK_MS);
  withTimeout(db.collection("invites").doc(inviteDocId("reservation", toId, reserveRoom)).set({
    toId: toId, fromId: me.id, fromName: me.name, type: "reservation",
    roomCode: reserveRoom,
    status: "pending", createdAt: serverTimestampOrNow(), expiresAt: serverNow() + INVITE_TTL_MS,
    inviteToken: reserveToken,
    gameType: (room && room.gameType === "bluff") ? "bluff" : "thulla"
  }), 12000, "reservation-timeout").then(function () {
    toast("Reservation sent — expires in 30 seconds");
  }).catch(function () {
    toast("Reservation failed, try again");
    if (reservedIds[toId] === reserveToken) { delete reservedIds[toId]; delete reservedUntil[toId]; }
    lastOnlineKey = ""; renderOnline(); renderInviteList();
  });
}

/* Local expiry for a sent request. The 10s validity runs from the
   server creation time; if the write was slow, re-check the doc once
   at local expiry and only expire (10s cooldown) when the server-side
   window really has passed or the request is no longer pending. */
function scheduleRequestExpiry(code, token, createdMs) {
  var myId = me.id;
  var base = createdMs || serverNow();
  var wait = Math.max(0, base + JOIN_REQ_TTL_MS - serverNow());
  setTimeout(function () {
    if (me.id !== myId || requestedRooms[code] !== token) return;
    var ref = db.collection("joinRequests").doc(code + "_" + myId);
    withTimeout(ref.get({ source: "server" }), 8000, "req-check-timeout").then(function (doc) {
      if (me.id !== myId || requestedRooms[code] !== token) return;
      if (doc.exists) {
        var r = doc.data();
        if (r.reqToken === token && r.status === "pending") {
          var remaining = tsMs(r.createdAt) + JOIN_REQ_TTL_MS - serverNow();
          if (remaining > 500) { scheduleRequestExpiry(code, token, tsMs(r.createdAt)); return; }
        }
        if (r.reqToken === token && r.status !== "pending") return; // listener handles result
      }
      expireLocalRequest(code, token);
    }).catch(function () {
      if (me.id === myId && requestedRooms[code] === token) expireLocalRequest(code, token);
    });
  }, wait);
}
function expireLocalRequest(code, token) {
  if (requestedRooms[code] !== token) return;
  requestedRooms[code] = false;
  startRequestCooldown(code, JOIN_REQ_EXPIRE_COOLDOWN_MS);
  toast("Join request expired — you can request again in 10 seconds");
}
function sendJoinRequest(code, hostId, reason) {
  if (!isLoggedIn()) { toast("Please log in first"); return false; }
  if (hostId === me.id) { joinRoom(code); return true; }
  if (requestedRooms[code]) { toast((reason ? reason + " " : "") + "Request already sent — waiting for the host"); return false; }
  var cooldownLeft = requestCooldownLeftMs(code);
  if (cooldownLeft > 0) {
    toast((reason ? reason + " " : "") + "Please wait " + Math.ceil(cooldownLeft / 1000) + " seconds before requesting again");
    renderRooms(); return false;
  }
  var token = "rq" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  var myId = me.id, epoch = sessionEpoch;
  requestedRooms[code] = token; renderRooms();
  // Expiry starts when the request actually lands (below), not at the
  // tap: a slow room read/write used to eat the host's whole window.
  // Verify the room fresh before sending: the Open rooms button may
  // carry an old host (host transferred / room recreated with the same
  // code). The request always goes to the room's CURRENT host.
  var roomRef = db.collection("rooms").doc(code);
  withTimeout(roomRef.get({ source: "server" }), 12000, "request-timeout").then(function (doc) {
    if (epoch !== sessionEpoch || me.id !== myId || requestedRooms[code] !== token) return null;
    if (!doc.exists) throw new Error("Room not found. Check the code.");
    var r = doc.data();
    if (r.type === "dm") throw new Error("Room not found. Check the code.");
    if ((r.players || []).some(function (p) { return p.id === myId; })) {
      requestedRooms[code] = false; joinRoom(code); return null;
    }
    if (r.status !== "lobby" && r.status !== "finished")
      throw new Error("Game already started in this room.");
    if ((r.players || []).length >= 8) throw new Error("Room is full (8 players).");
    // Deterministic doc id (one request per player per room): a reload
    // or double-tap overwrites the same doc instead of duplicating,
    // and re-requesting replaces the old declined/expired history.
    return withTimeout(db.collection("joinRequests").doc(code + "_" + myId).set({
      toHostId: r.hostId, fromId: myId, fromName: me.name,
      fromUsername: me.username, fromPhoto: me.photo || "",
      roomCode: code, status: "pending", createdAt: serverTimestampOrNow(),
      reqToken: token
    }), 12000, "request-timeout");
  }).then(function (written) {
    if (written === null || epoch !== sessionEpoch || me.id !== myId) return;
    if (requestedRooms[code] === token) {
      scheduleRequestExpiry(code, token, serverNow());
      toast((reason ? reason + " " : "") + "Request sent — the host has 10 seconds to accept");
    }
  }).catch(function (e) {
    if (requestedRooms[code] === token) requestedRooms[code] = false;
    if (epoch === sessionEpoch)
      toast(e && e.message === "request-timeout" ? "Request timed out. Please try again."
        : (e && e.message) || "Request failed. Please try again.");
    renderRooms();
  });
  return true;
}
var _joinReqRenderKey = "";

/* Host-transfer requests: a request is addressed to the host at send
   time. If host changes, the new host's toHostId listener never sees
   it and it expires unseen. While in a room, also listen by roomCode
   and merge; answerJoinRequest revalidates current host in its tx. */
var _roomReqUnsub = null, _roomReqCode = null;
function stopRoomJoinRequests() {
  if (_roomReqUnsub) { try { _roomReqUnsub(); } catch (e) {} }
  _roomReqUnsub = null; _roomReqCode = null;
}
function listenRoomJoinRequests(code) {
  if (!code || OFFLINE || _roomReqCode === code) return;
  stopRoomJoinRequests();
  _roomReqCode = code;
  try {
    _roomReqUnsub = db.collection("joinRequests")
      .where("roomCode", "==", code).where("status", "==", "pending")
      .onSnapshot(function (snap) {
        if (_roomReqCode !== code) return;
        var fresh = [], freshIds = {};
        snap.forEach(function (d) {
          var r = d.data(); r.id = d.id;
          if (docAgeMs(r.createdAt) < JOIN_REQ_TTL_MS) {
            fresh.push(r); freshIds[d.id] = true;
          }
        });
        joinRequests = joinRequests.filter(function (r) {
          return r.roomCode !== code || freshIds[r.id];
        });
        fresh.forEach(function (r) {
          var i = joinRequests.findIndex(function (x) { return x.id === r.id; });
          if (i === -1) joinRequests.push(r); else joinRequests[i] = r;
          // Host mid-game/finished: lobby box is not visible, so toast once.
          if (room && room.hostId === me.id && room.status === "playing") {
            window._reqToasted = window._reqToasted || {};
            var roomReqKey = r.id + "|" + (r.reqToken || "");
            if (!window._reqToasted[roomReqKey]) {
              window._reqToasted[roomReqKey] = true;
              toast("📩 " + r.fromName + " wants to join — 10 seconds to answer");
              notify("Thulla Game", r.fromName + " wants to join your room 🎴");
            }
          }
        });
        _joinReqRenderKey = ""; renderJoinRequests();
      }, function () {
        pollInviteRequestData(true);
        stopRoomJoinRequests();
        setTimeout(function () { if (roomCode === code) listenRoomJoinRequests(code); }, 3000);
      });
  } catch (e) {}
}
function renderJoinRequests() {
  var targets = [["requests-box", "requests-list"],
                 ["requests-box-game", "requests-list-game"],
                 ["requests-box-result", "requests-list-result"]]
    .map(function (pair) { return { box: $(pair[0]), el: $(pair[1]) }; })
    .filter(function (t) { return t.box && t.el; });
  if (!targets.length) return;
  if (!room || !isHost() || !(screenVisible("lobby") || screenVisible("game") || screenVisible("result"))) {
    if (_joinReqRenderKey !== "hidden") {
      _joinReqRenderKey = "hidden";
      targets.forEach(function (t) { t.box.classList.add("hidden"); });
    }
    return;
  }
  var inRoomIds = (room.players || []).map(function (p) { return p.id; });
  var seenFrom = {};
  var mine = joinRequests.filter(function (r) {
    if (r.roomCode !== roomCode || r.status !== "pending") return false;
    if (docAgeMs(r.createdAt) >= JOIN_REQ_TTL_MS) return false; // expired (10s)
    if (inRoomIds.indexOf(r.fromId) !== -1 || seenFrom[r.fromId]) return false;
    seenFrom[r.fromId] = true; return true;
  });
  // The 5s tick calls this to expire requests on time; only repaint
  // when the visible set (or answering state) actually changed, so
  // Accept/Decline are never recreated under the host's finger.
  window._answeringReq = window._answeringReq || {};
  var key = roomCode + "|" + mine.map(function (r) {
    return r.id + (window._answeringReq[r.id] ? ":busy" : "");
  }).join(",");
  if (key === _joinReqRenderKey) return;
  _joinReqRenderKey = key;
  var html = mine.map(function (r) {
    var busyReq = !!window._answeringReq[r.id];
    return '<div class="player-line">' + avatarHtml(r.fromName, r.fromPhoto) +
      "<span>" + esc(r.fromName) + (r.fromUsername ? '<br><span class="uname">@' + esc(r.fromUsername) + "</span>" : "") + "</span>" +
      '<button class="small" style="margin-left:auto" data-accept="' + esc(r.id) + '"' + (busyReq ? " disabled" : "") + ">" + (busyReq ? "Please wait…" : "Accept") + "</button>" +
      '<button class="small secondary" data-decline="' + esc(r.id) + '"' + (busyReq ? " disabled" : "") + ">Decline</button></div>";
  }).join("");
  targets.forEach(function (t) {
    t.box.classList.toggle("hidden", !mine.length);
    t.el.innerHTML = html;
    t.el.querySelectorAll("[data-accept]").forEach(function (b) {
      b.onclick = function () { answerJoinRequest(b.getAttribute("data-accept"), true); };
    });
    t.el.querySelectorAll("[data-decline]").forEach(function (b) {
      b.onclick = function () { answerJoinRequest(b.getAttribute("data-decline"), false); };
    });
  });
}
function answerJoinRequest(reqId, accept) {
  var req = joinRequests.find(function (r) { return r.id === reqId; });
  if (!req || req.roomCode !== roomCode) return;
  window._answeringReq = window._answeringReq || {};
  if (window._answeringReq[reqId]) return; // Accept+Decline can never both fire
  if (docAgeMs(req.createdAt) >= JOIN_REQ_TTL_MS) {
    pruneOldDoc("joinRequests", reqId);
    joinRequests = joinRequests.filter(function (r) { return r.id !== reqId; });
    _joinReqRenderKey = ""; renderJoinRequests(); toast("That join request expired"); return;
  }
  window._answeringReq[reqId] = true;
  _joinReqRenderKey = ""; renderJoinRequests();
  var roomRef = db.collection("rooms").doc(roomCode);
  var reqRef = db.collection("joinRequests").doc(reqId);
  var myId = me.id, code = roomCode;
  // One transaction for both answers: the request must still be pending
  // and addressed to me for this room, and Accept validates the room.
  // Accept = permission only; the requester adds themselves via
  // joinRoom, so cancelling elsewhere never leaves a ghost player.
  var txPromise = db.runTransaction(function (tx) {
    return Promise.all([tx.get(reqRef), tx.get(roomRef)]).then(function (docs) {
      var reqDoc = docs[0], doc = docs[1];
      if (!reqDoc.exists) throw new Error("That join request expired");
      if (!doc.exists) throw new Error("Room closed");
      var rq = reqDoc.data(), r = doc.data(), players = r.players || [];
      // Current host may answer even if the request was addressed to
      // the previous host (host transfer must not orphan requests).
      if (r.hostId !== myId) throw new Error("Only the host can answer requests");
      if (rq.status !== "pending" || rq.roomCode !== code)
        throw new Error("That join request was already answered");
      if (docAgeMs(rq.createdAt) >= JOIN_REQ_TTL_MS)
        throw new Error("That join request expired");
      if (!accept) { tx.update(reqRef, { status: "declined", toHostId: myId, declinedAt: serverNow() }); return; }
      if (!players.some(function (p) { return p.id === req.fromId; })) {
        if (r.status !== "lobby" && r.status !== "finished") throw new Error("Game already started");
        if (players.length >= 8) throw new Error("Room is full");
      }
      tx.update(reqRef, { status: "accepted", toHostId: myId });
    });
  });
  withTimeout(txPromise, 12000, "answer-timeout").then(function () {
    joinRequests = joinRequests.filter(function (r) { return r.id !== reqId; });
    toast(accept ? req.fromName + " accepted — joining the room" : "Request declined");
    if (accept) pollRoom();
  }).catch(function (e) {
    toast(e && e.message === "answer-timeout" ? "Could not answer — check internet and try again"
      : (e && e.message) || "Could not answer the request");
  }).finally(function () {
    delete window._answeringReq[reqId];
    _joinReqRenderKey = ""; renderJoinRequests();
  });
}
