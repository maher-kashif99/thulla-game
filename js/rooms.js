/* Rooms: create/join/leave, lobby sync — split from index.html v12.9. Load order matters: see index.html. */
"use strict";
function makeCode() {
  var chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789", code = "";
  for (var i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}
function setRoomCreatingSkeleton(on) {
  var el = $("room-creating");
  if (el) el.classList.toggle("hidden", !on);
  ["copy-code", "share-code", "refresh-lobby"].forEach(function (id) {
    var b = $(id); if (b) b.disabled = !!on;
  });
}
function createRoom() {
  if (!requireLogin()) return;
  if (OFFLINE || !navigator.onLine) { toast("Offline — multiplayer rooms need internet. Bot games are available."); return; }
  if (busy.create || busy.join) { toast("Please wait…"); return; }
  if ((roomCode && !spectating) || botMode) {
    if (!confirm(botMode ? "Leave the bot game and create a room?"
        : "Leave your current room and create a new room?")) return;
  }
  busy.create = true;
  var epoch = sessionEpoch, myId = me.id, myName = me.name,
      myUsername = me.username, myPhoto = me.photo || "";
  var gameType = window.selectedGameType || "thulla";
  var isPrivate = !!window.selectedPrivate;
  if (roomCode || botMode || spectating) leaveRoom(true);
  $("create-room").disabled = true;
  invitedIds = {};
  var token = (window._createToken = (window._createToken || 0) + 1);
  var tries = 0;
  function showSkeleton(code) {
    // Instant lobby (Kashif: click -> skeleton, processing in background).
    // Placeholder only: invites/share/start/chat stay locked until the
    // transactional claim confirms this exact code on the server.
    roomCode = code;
    room = { hostId: myId, hostName: myName, status: "lobby", private: isPrivate,
      gameType: gameType, bluffDecks: 1,
      players: [{ id: myId, name: myName, username: myUsername, photo: myPhoto, joinedAt: Date.now() }],
      game: null, chat: [], createdAt: Date.now(), updatedAt: Date.now() };
    window._creatingRoom = code;
    show("lobby"); renderRoom(); setRoomCreatingSkeleton(true);
  }
  var attempt = function () {
    var code = makeCode();
    if (window._createToken === token && epoch === sessionEpoch) showSkeleton(code);
    var ref = db.collection("rooms").doc(code);
    // Transactional claim: get-then-set could overwrite another room that
    // claimed the same code at the same moment.
    return db.runTransaction(function (tx) {
      return tx.get(ref).then(function (doc) {
        if (doc.exists) throw new Error("code-taken");
        tx.set(ref, {
          hostId: myId, hostName: myName, status: "lobby", private: isPrivate, gameType: gameType, bluffDecks: 1,
          players: [{ id: myId, name: myName, username: myUsername, photo: myPhoto, joinedAt: Date.now() }],
          game: null, createdAt: Date.now(), updatedAt: Date.now()
        });
      });
    }).then(function () { return code; }).catch(function (e) {
      if (e && e.message === "code-taken" && ++tries < 5) return attempt();
      throw e;
    });
  };
  window._roomCreatedAt = Date.now();
  attempt().then(function (createdCode) {
      var cancelled = window._createToken !== token;
      if (window._creatingRoom === createdCode) window._creatingRoom = null;
      setRoomCreatingSkeleton(false);
      if (cancelled || epoch !== sessionEpoch || me.id !== myId) {
        // Left/logged out while creating: never resurrect into the room;
        // remove the just-claimed orphan membership.
        if (roomCode === createdCode) { roomCode = null; room = null; }
        removePlayerFromRoom(createdCode, myId, null);
        return;
      }
      roomCode = createdCode;
      window._roomCreatedAt = Date.now(); enterRoom(); heartbeat();
      if (typeof showNextInvite === "function") showNextInvite();
    })
    .catch(function () {
      var cancelled = window._createToken !== token;
      window._creatingRoom = null; setRoomCreatingSkeleton(false);
      if (cancelled || epoch !== sessionEpoch) return;
      toast("Could not create room. Check internet.");
      roomCode = null; room = null; show("home");
      if (typeof showNextInvite === "function") showNextInvite();
    })
    .finally(function () { busy.create = false; $("create-room").disabled = false; });
}
function joinRoom(code, opts) {
  if (!requireLogin()) return Promise.resolve(false);
  if (OFFLINE || !navigator.onLine) { toast("Offline — multiplayer rooms need internet. Bot games are available."); return Promise.resolve(false); }
  if (busy.join || busy.create) { toast("Please wait…"); return Promise.resolve(false); }
  code = (code || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) { toast("Enter a valid 6-character room code"); return Promise.resolve(false); }
  busy.join = true;
  var joinBtn = $("join-room"), joinBtnText = joinBtn ? joinBtn.textContent : "";
  if (joinBtn) { joinBtn.disabled = true; joinBtn.textContent = "Joining…"; }
  var epoch = sessionEpoch, myId = me.id, myName = me.name,
      myUsername = me.username, myPhoto = me.photo || "";
  var requestHostId = null; // set when the gate below turns Join into a request
  var ref;
  try { ref = db.collection("rooms").doc(code); }
  catch (e) { busy.join = false; if (joinBtn) { joinBtn.disabled = false; joinBtn.textContent = joinBtnText; } toast("Could not join room."); return Promise.resolve(false); }
  // Validate first: a wrong/full code must not kick us out of our current room.
  return ref.get({ source: "server" }).then(function (pre) {
    if (!pre.exists) throw new Error("Room not found. Check the code.");
    var pr = pre.data(), pp = pr.players || [];
    if (!pp.some(function (x) { return x.id === myId; })) {
      if (pr.status !== "lobby" && pr.status !== "finished") throw new Error("Game already started in this room.");
      if (pp.length >= 8) throw new Error("Room is full (8 players).");
    }
    if (epoch !== sessionEpoch || me.id !== myId) throw new Error("session-changed");
    /* Direct-join gate (Kashif): a private room, or a room whose host
       is offline (closed the app/Chrome), can NOT be joined directly —
       Join turns into a join request the host must accept. Members
       rejoining, host-invited guests and accepted requests pass. */
    var alreadyMember = pp.some(function (x) { return x.id === myId; });
    var permitted = alreadyMember || pr.hostId === myId ||
      !!(opts && (opts.viaInvite || opts.viaRequest));
    requestHostId = pr.hostId;
    function proceedJoin() {
    if (!opts || !opts.skipConfirm) {
      if (botMode && !confirm("Leave the bot game and join this room?")) throw new Error("join-cancelled");
      if (!botMode && !spectating && roomCode && roomCode !== code &&
          !confirm("Leave your current room and join this room?")) throw new Error("join-cancelled");
    }
    if (botMode || spectating || (roomCode && roomCode !== code)) leaveRoom(true);
    return db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) throw new Error("Room not found. Check the code.");
      var r = doc.data();
      var players = r.players || [];
      if (players.some(function (p) { return p.id === myId; })) return; // rejoin own room
      if (!permitted && r.private) throw new Error("request-required"); // became private meanwhile
      // Finished room: new friend joins for the next game; host Play Again
      // deals them in (playAgain reads r.players). Only a live game blocks.
      if (r.status !== "lobby" && r.status !== "finished") throw new Error("Game already started in this room.");
      if (players.length >= 8) throw new Error("Room is full (8 players).");
      players.push({ id: myId, name: myName, username: myUsername, photo: myPhoto, joinedAt: Date.now() });
      tx.update(ref, { players: players, updatedAt: Date.now() });
    });
    }).then(function () {
      if (epoch !== sessionEpoch || me.id !== myId) {
        removePlayerFromRoom(code, myId, null); // stale session: undo membership
        return;
      }
      roomCode = code; enterRoom(); heartbeat(); return true;
    });
    }
    if (!permitted && (pr.private || hostIsOffline(pr.hostId))) {
      sendJoinRequest(code, pr.hostId, pr.private
        ? (hostIsOffline(pr.hostId) ? "This is a private room and the host is offline." : "This is a private room.")
        : "The host is offline.");
      return false;
    }
    if (!permitted && pr.hostId) {
      // Local presence may lag the host closing the app: verify on the
      // server before letting a direct Join through.
      return db.collection("players").doc(pr.hostId).get({ source: "server" }).then(function (hdoc) {
        if (epoch !== sessionEpoch || me.id !== myId) return false;
        var hostOnline = hdoc.exists && isFreshOnline(cappedOnlineAt(pr.hostId, hdoc.data().onlineAt));
        if (!hostOnline) { sendJoinRequest(code, pr.hostId, "The host is offline."); return false; }
        return proceedJoin();
      }).catch(function () { return proceedJoin(); }); // read failed: local presence said online
    }
    return proceedJoin();
  }).catch(function (e) {
      if (e && e.message === "request-required") {
        sendJoinRequest(code, requestHostId, "This is a private room.");
        return false;
      }
      if (e && (e.message === "join-cancelled" || e.message === "session-changed")) return false;
      if (epoch !== sessionEpoch) return false;
      toast(e.message || "Could not join room."); return false;
    })
    .finally(function () { busy.join = false; if (joinBtn) { joinBtn.disabled = false; joinBtn.textContent = joinBtnText; } });
}
function enterRoom() {
  if (leftRoomCode === roomCode) leftRoomCode = null; // explicit (re)entry
  window._backLeaveArmed = false; window._backLeaveArmedFor = null;
  if (window._backLeaveTimer) { clearTimeout(window._backLeaveTimer); window._backLeaveTimer = null; }
  lastEmojiAt = 0; lastChatKey = ""; // no stale emoji/chat from previous room
  localStorage.setItem("thulla-last-room", roomCode);
  var enteredCode = roomCode;
  var enteredAt = Date.now();
  window._roomEnteredAt = enteredAt;
  var missingChecks = 0, missingTimer = null;
  function verifyRoomGone() {
    if (roomCode !== enteredCode || botMode || spectating) return;
    db.collection("rooms").doc(enteredCode).get({ source: "server" }).then(function (doc) {
      if (roomCode !== enteredCode) return;
      if (doc.exists) { missingChecks = 0; missingTimer = null; room = doc.data(); renderRoom(); return; }
      // Truly gone only after repeated server checks over ~10 seconds.
      if (++missingChecks < 5) { missingTimer = setTimeout(verifyRoomGone, 2000); return; }
      missingTimer = null;
      toast("Room closed"); leaveRoom(false);
    }).catch(function () {
      if (roomCode !== enteredCode) return;
      if (++missingChecks < 5) missingTimer = setTimeout(verifyRoomGone, 2000);
      else missingTimer = null; // chain ended: a later deletion must re-arm verify
    });
  }
  if (!botMode && !spectating) setTimeout(function () { if (!voiceOn && roomCode === enteredCode && !botMode && !spectating) startVoice(); }, 600);
  prevGameSnap = null;
  window._roomLiveAt = 0;
  if (roomUnsub) roomUnsub();
  roomUnsub = db.collection("rooms").doc(roomCode).onSnapshot(function (doc) {
    if (isServerSnap(doc)) window._roomLiveAt = Date.now();
    if (!doc.exists) {
      // A guest's phone may not have this room in its local cache yet, so
      // the first snapshot can say "does not exist" (from cache) right
      // after joining. Never close on that: verify on the server first.
      if (roomCode !== enteredCode) return;
      if (doc.metadata && doc.metadata.fromCache) { if (!missingTimer) verifyRoomGone(); return; }
      if (Date.now() - enteredAt < 15000) { if (!missingTimer) verifyRoomGone(); return; }
      if (!missingTimer) verifyRoomGone();
      return;
    }
    missingChecks = 0;
    if (missingTimer) { clearTimeout(missingTimer); missingTimer = null; }
    var fresh = doc.data();
    if (room && fresh.status === room.status &&
        JSON.stringify(fresh.game || null) === JSON.stringify(room.game || null) &&
        JSON.stringify(fresh.players || []) === JSON.stringify(room.players || []) &&
        (fresh.bluffDecks || 1) === (room.bluffDecks || 1) &&
        fresh.hostId === room.hostId) {
      room.emoji = fresh.emoji; room.chat = fresh.chat;
      room.updatedAt = fresh.updatedAt; room.hostName = fresh.hostName;
      room.private = fresh.private; room.gameType = fresh.gameType;
      wireEmojiChat(); renderChat();
      if (room.emoji && room.emoji.at > lastEmojiAt) {
        lastEmojiAt = room.emoji.at;
        var _eAge = Date.now() - room.emoji.at;
        if (room.emoji.from !== me.id && _eAge >= -5000 && _eAge < 10000)
          showFloatEmoji(room.emoji.emoji, room.emoji.name);
      }
      return;
    }
    var _pendChat = ((room && room.chat) || []).filter(function (m) { return m.pending; });
    room = fresh;
    if (_pendChat.length) {
      var _known = {};
      (room.chat || []).forEach(function (m) { _known[m.from + "|" + m.at + "|" + m.text] = true; });
      _pendChat = _pendChat.filter(function (m) { return !_known[m.from + "|" + m.at + "|" + m.text]; });
      if (_pendChat.length) room.chat = (room.chat || []).concat(_pendChat).slice(-30);
    }
    renderRoom();
  }, function () { pollRoom(); });
}
/* Remove a player from room + game in one transaction. Used for explicit
   leave and for an away/disconnected turn player (removed, never bot-played).
   expectedVersion guards against removing on stale state. */
function removePlayerFromRoom(code, pid, expectedVersion) {
  var ref = db.collection("rooms").doc(code);
  var removed = false;
  return db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) return;
      var r = doc.data();
      if (expectedVersion != null && (!r.game || r.game.version !== expectedVersion)) return;
      if (expectedVersion != null) {
        // Turn player's own recent chat/emoji = present, even though it
        // does not change game version. Others' chat does not block.
        var lastChat = (r.chat || []).filter(function (m) { return m.from === pid; }).pop();
        var chatAge = lastChat ? Date.now() - (lastChat.at || 0) : Infinity;
        var emojiAge = (r.emoji && r.emoji.from === pid) ? Date.now() - (r.emoji.at || 0) : Infinity;
        if ((chatAge >= 0 && chatAge < 60000) || (emojiAge >= 0 && emojiAge < 60000)) return;
      }
      removed = (r.players || []).some(function (p) { return p.id === pid; });
      // No updatedAt activity guard here: expectedVersion already aborts
      // if any move landed since the away watch started, and chat/emoji
      // refreshing updatedAt let a chatting room block removal forever
      // (false "removed" toast every cycle). Presence+activity grace is
      // enforced by the away timers before this is called.
      var players = (r.players || []).filter(function (p) { return p.id !== pid; });
      if (!players.length) { tx.delete(ref); return; }
      var upd = { players: players, updatedAt: Date.now() };
      if (r.hostId === pid) { upd.hostId = players[0].id; upd.hostName = players[0].name; }
      if (r.game && r.status === "playing") {
        var game = JSON.parse(JSON.stringify(r.game));
        E.removePlayer(game, pid);
        upd.game = game;
        upd.status = game.status === "finished" ? "finished" : "playing";
      }
      tx.update(ref, upd);
    });
  }).then(function () { return removed; }).catch(function () { return false; });
}
function leaveRoom(removeMe) {
  if (removeMe && roomCode && typeof expireMyPendingInvites === "function") expireMyPendingInvites(roomCode);
  if (window._creatingRoom) { window._createToken = (window._createToken || 0) + 1; window._creatingRoom = null; setRoomCreatingSkeleton(false); }
  lastEmojiAt = 0; lastChatKey = "";
  window._backLeaveArmed = false; window._backLeaveArmedFor = null;
  if (window._backLeaveTimer) { clearTimeout(window._backLeaveTimer); window._backLeaveTimer = null; }
  stopVoice();
  if (spectating) {
    spectating = false;
    if (roomUnsub) { roomUnsub(); roomUnsub = null; }
    roomCode = null; room = null; prevGameSnap = null;
    show("home"); showNextInvite(); return;
  }
  if (botMode) {
    botMode = false; clearTimeout(botTimer);
    try { localStorage.removeItem("thulla-bot-save"); } catch (e) {}
    if (isProfileDirty()) syncProfileToCloud();
    roomCode = null; room = null; prevGameSnap = null;
    heartbeat(); show("home"); showNextInvite(); return;
  }
  var code = roomCode;
  // Leaving a running game counts as Bhabhi/last for the leaver (they never
  // see the result screen, so record it here; away auto-removal by others
  // does not run this path). Safe/finished players are not counted.
  if (removeMe && code && room && room.status === "playing" && room.game &&
      room.game.status === "playing" && !spectating) {
    var _meG = (room.game.players || []).find(function (p) { return p.id === me.id; });
    if (_meG && !_meG.left && (room.game.leftOrder || []).indexOf(me.id) === -1) {
      // Record exactly once per leave (dedupe key), for BOTH the unsafe
      // leaver (counts Bhabhi/last) and the already-safe leaver (keeps
      // their finish points instead of losing them by leaving early).
      var _recKey = "thulla-leave-recorded-" + (me.username || me.id) + "-" + code + "-" + room.game.version;
      var _already = false;
      try { _already = !!localStorage.getItem(_recKey); if (!_already) localStorage.setItem(_recKey, "1"); } catch (e) {}
      if (!_already) {
        var _st = botStats();
        _st.games = (_st.games || 0) + 1;
        if (_meG.out) {
          if ((_meG.finish || 0) === 1 || room.game.finishOrder[0] === me.id) {
            _st.wins = (_st.wins || 0) + 1; _st.points = (_st.points || 0) + 50;
          } else _st.points = (_st.points || 0) + 20;
        } else _st.bhabhi = (_st.bhabhi || 0) + 1;
        _st.updatedAt = Date.now(); saveStats(_st); markProfileDirty();
        syncProfileToCloud(); renderStats();
      }
    }
  }
  if (removeMe && code) leftRoomCode = code; // intentional: no lobby auto-rejoin
  if (roomUnsub) { roomUnsub(); roomUnsub = null; }
  roomCode = null; room = null; invitedIds = {}; prevGameSnap = null;
  localStorage.removeItem("thulla-last-room");
  if (removeMe && code) {
    // Leave = removed from the game, cards discarded, NO bot plays for
    // the leaver (host or not). Remaining players continue.
    removePlayerFromRoom(code, me.id, null);
  }
  heartbeat(); show("home"); showNextInvite();
}
function isHost() { return room && room.hostId === me.id; }

function playerInfo(pid, fallback) {
  if (pid === me.id) return { name: me.name, username: me.username, photo: me.photo };
  var found = allPlayers.find(function (p) { return p.id === pid; });
  if (found) return found;
  return fallback || { name: "Player", username: "", photo: "" };
}
function renderMyProfile() {
  var el = $("my-profile");
  if (!el) return;
  el.innerHTML = '<div class="player-line clickable-player" data-profile="' + esc(me.id) + '" title="View profile">' + avatarPresenceHtml(me.name, me.photo, true, me.id) +
    "<span><b>" + esc(me.name) + '</b> <span class="uname">@' + esc(me.username) + "</span>" +
    '<br><span class="status-text on">🟢 Online</span> ' + (function(){ var sh = (typeof shopState === "function") ? shopState() : {}; var it = (typeof SHOP_ITEMS !== "undefined" && sh[sh.equipped]) ? SHOP_ITEMS.find(function(x){ return x.id === sh.equipped; }) : null; return it ? '<span class="badge">' + it.icon + " " + it.name + "</span>" : ""; })() + '</span>' +
    '<span class="badge">your ID</span></div>';
  renderStats();
}
var lastEmojiAt = 0;
function showFloatEmoji(emoji, who) {
  var d = document.createElement("div");
  d.className = "float-emoji";
  d.innerHTML = esc(emoji) + '<span class="who">' + esc(who || "") + "</span>";
  document.body.appendChild(d);
  setTimeout(function () { d.remove(); }, 2300);
}
var lastEmojiSentAt = 0;
function sendEmoji(emoji) {
  if (window._creatingRoom) { toast("Room is being created…"); return; }
  if (spectating && room && room.status === "playing") { toast("Spectators cannot send emoji during the game"); return; }
  var now = Date.now();
  if (now - lastEmojiSentAt < 2000) {
    if (now - (window._emojiLimitToastAt || 0) > 2000) { window._emojiLimitToastAt = now; toast("Slow down — 1 emoji every 2 seconds"); }
    return;
  }
  lastEmojiSentAt = now;
  showFloatEmoji(emoji, me.name);
  if (botMode || !roomCode) return;
  db.collection("rooms").doc(roomCode)
    .update({ emoji: { from: me.id, name: me.name, emoji: emoji, at: Date.now() }, updatedAt: Date.now() })
    .catch(function () {});
}
var lastChatSentAt = 0;
function sendChat(where) {
  if (window._creatingRoom) { toast("Room is being created…"); return; }
  if (spectating && room && room.status === "playing") { toast("Spectators cannot chat during the game"); return; }
  var input0 = $("chat-input-" + where);
  if (!input0 || !input0.value.trim()) return; // empty Send must not arm the rate limit
  if (Date.now() - lastChatSentAt < 1000) {
    if (Date.now() - (window._chatLimitToastAt || 0) > 2000) { window._chatLimitToastAt = Date.now(); toast("Slow down — wait a second between messages"); }
    return;
  }
  if (!botMode && !roomCode) { toast("Join a room first to chat"); return; }
  lastChatSentAt = Date.now();
  var input = $("chat-input-" + where);
  var text = input.value.trim().slice(0, 200);
  if (!text) return;
  input.value = "";
  var msg = { from: me.id, name: me.name, text: text, at: Date.now() };
  if (botMode) {
    room.chat = (room.chat || []).concat([msg]).slice(-30);
    renderChat();
    setTimeout(function () {
      room.chat = room.chat.concat([{ from: "bot1", name: BOT_NAMES[0],
        text: "Nice move! 😄", at: Date.now() }]).slice(-30);
      renderChat();
    }, 1200);
    return;
  }
  if (!roomCode) return;
  var _chatRoomCode = roomCode;
  if (room) { room.chat = (room.chat || []).concat([Object.assign({}, msg, { pending: true })]).slice(-30); lastChatKey = ""; renderChat(); }
  // Keep only the last 30 messages in the document: arrayUnion grew the
  // room doc without limit, and chat must count as room activity.
  var ref = db.collection("rooms").doc(_chatRoomCode);
  window._roomChatQueue = (window._roomChatQueue || Promise.resolve()).then(function () {
    return db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) throw new Error("room-missing");
      var chat = ((doc.data() || {}).chat || []).concat([msg]).slice(-30);
      tx.update(ref, { chat: chat, updatedAt: Date.now() });
    });
    });
  }).catch(function (err) {
    if (room && roomCode === _chatRoomCode) {
      room.chat = (room.chat || []).filter(function (m) {
        return !(m.pending && m.at === msg.at && m.text === text);
      });
      lastChatKey = ""; renderChat();
    }
    toast(err && err.code === "permission-denied"
      ? "Message not sent — server permission issue"
      : "Message not sent — check internet");
    if (roomCode === _chatRoomCode && !input.value) input.value = text; // do not lose / misdirect the typed message
  });
}
var lastChatKey = "";
function renderChat() {
  var msgs = (room && room.chat) || [];
  var lastMsg = msgs[msgs.length - 1] || {};
  var key = msgs.length + ":" + (lastMsg.at || 0) + ":" + (lastMsg.from || "") + ":" + (lastMsg.text || "");
  if (key === lastChatKey) return;
  lastChatKey = key;
  ["lobby", "game"].forEach(function (where) {
    var el = $("chat-list-" + where);
    if (!el) return;
    var nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    el.innerHTML = msgs.length ? msgs.slice(-30).map(function (m) {
      return '<div class="msg"><b>' + esc(m.name) + ":</b> " + esc(m.text) + "</div>";
    }).join("") : '<div class="empty">No messages yet</div>';
    if (nearBottom) el.scrollTop = el.scrollHeight;
  });
}
var emojiChatWired = false;
function wireEmojiChat() {
  if (emojiChatWired) return; emojiChatWired = true;
  var emojis = ["😂", "😭", "😎", "🔥", "👏", "😱", "🤔", "💪", "🎉"];
  ["lobby", "game"].forEach(function (where) {
    var bar = $("emoji-bar-" + where);
    if (bar && !bar.children.length) {
      bar.innerHTML = emojis.map(function (e) {
        return '<button data-emoji="' + e + '">' + e + "</button>";
      }).join("");
      bar.querySelectorAll("[data-emoji]").forEach(function (b) {
        b.onclick = function () { sendEmoji(b.getAttribute("data-emoji")); };
      });
    }
    var send = $("chat-send-" + where);
    if (send) send.onclick = function () { sendChat(where); };
    var input = $("chat-input-" + where);
    if (input) input.onkeydown = function (e) { if (e.key === "Enter") sendChat(where); };
  });
}
function playerNoLabel(idx, name) { return "#" + (idx + 1) + " " + name; }
function renderRoom() {
  if (!room) return;
  wireEmojiChat(); renderChat();
  if (room.emoji && room.emoji.at > lastEmojiAt) {
    lastEmojiAt = room.emoji.at;
    var _emojiAge = Date.now() - room.emoji.at;
    if (room.emoji.from !== me.id && _emojiAge >= -5000 && _emojiAge < 10000)
      showFloatEmoji(room.emoji.emoji, room.emoji.name);
  }
  if (room.status === "lobby") {
    show("lobby");
    $("lobby-code").textContent = (window._creatingRoom ? "••••••" : roomCode) + "  •  " + (room.gameType === "bluff" ? "🃏 Bluff" : "♠ Thulla") + (room.private ? "  •  🔒 Private" : "  •  🌐 Open");
    $("lobby-count").textContent = room.players.length;
    $("lobby-players").innerHTML = room.players.map(function (p, pIdx) {
      var info = playerInfo(p.id, p);
      var isOn = p.id === me.id || onlinePlayers.some(function (x) { return x.id === p.id; });
      return '<div class="player-line clickable-player" data-profile="' + esc(p.id) + '" title="View profile">' + avatarPresenceHtml(info.name, info.photo, isOn, p.id, pIdx + 1) +
        "<span><b>" + esc(info.name) + "</b>" +
        (info.username ? '<br><span class="uname">@' + esc(info.username) + "</span>" : "") + "</span>" +
        (p.id === room.hostId ? '<span class="badge">host</span>' : "") +
        (p.id === me.id ? '<span class="badge">you</span>' : "") + "</div>";
    }).join("");
    $("start-game").classList.toggle("hidden", !isHost());
    $("start-game").disabled = !!busy.start || !!window._creatingRoom || room.players.length < 2;
    $("start-game").textContent = room.players.length < 2
      ? "Start Game (need 1 more)" : "Start Game (" + room.players.length + " players)";
    $("lobby-wait").classList.toggle("hidden", isHost());
    var deckBox = $("bluff-deck-box");
    if (deckBox) {
      var isBluff = room.gameType === "bluff";
      deckBox.classList.toggle("hidden", !isBluff);
      if (isBluff) {
        var decks = room.bluffDecks === 2 ? 2 : 1;
        $("bluff-deck-1").className = decks === 1 ? "" : "secondary";
        $("bluff-deck-2").className = decks === 2 ? "" : "secondary";
        $("bluff-deck-1").disabled = !isHost();
        $("bluff-deck-2").disabled = !isHost();
        $("bluff-deck-note").textContent = isHost()
          ? "Host chooses how many decks to play with:"
          : "Host selected " + decks + (decks === 1 ? " deck (52 cards)" : " decks (104 cards)");
      }
    }
    renderInviteList(); renderJoinRequests(); connectVoicePeers();
    if (!spectating && !botMode && roomCode && roomCode !== leftRoomCode && !(room.players || []).some(function (p) { return p.id === me.id; }) && !window._rejoining) {
      window._rejoining = true;
      var rc = roomCode;
      db.runTransaction(function (tx) {
        var ref = db.collection("rooms").doc(rc);
        return tx.get(ref).then(function (doc) {
          if (!doc.exists) return;
          var r = doc.data();
          if (r.status !== "lobby") return;
          var ps = r.players || [];
          if (ps.some(function (p) { return p.id === me.id; })) return;
          if (ps.length >= 8) return; // room cap also applies to auto-rejoin
          ps.push({ id: me.id, name: me.name, username: me.username, photo: me.photo || "", joinedAt: Date.now() });
          tx.update(ref, { players: ps, updatedAt: Date.now() });
        });
      }).then(function () { pollRoom(); }).catch(function () {}).finally(function () { window._rejoining = false; });
    }
    pruneStaleLobbyPlayers();
  } else if (room.status === "playing" && room.game) {
    if (!prevGameSnap) soundShuffle();
    gameSounds(room.game);
    show("game"); renderGame(room.game); connectVoicePeers();
  } else if (room.status === "finished" && room.game) {
    gameSounds(room.game);
    show("result"); renderResult(room.game);
    maybeTransferFinishedHost();
  }
}

/* Finished room whose host went stale/offline: transfer host to a present
   player so Play Again is not stuck waiting for someone who left. One
   deterministic present player runs the transaction; rechecked inside. */
function maybeTransferFinishedHost() {
  if (!room || room.status !== "finished" || !roomCode || botMode || spectating) return;
  if (isHost()) return;
  var hostPresent = playerPresentInRoom({ id: room.hostId }, roomCode);
  var touchedAgo = Date.now() - (room.updatedAt || room.createdAt || 0);
  if (hostPresent || !(touchedAgo > 60000)) return;
  if (!hostOfflineLong(room, room.updatedAt || room.createdAt || 0, Date.now()) &&
      !(touchedAgo > 2 * 60 * 1000)) return;
  var present = (room.players || []).filter(function (p) { return playerPresentInRoom(p, roomCode); })
    .map(function (p) { return p.id; }).sort();
  if (!present.length || present[0] !== me.id) return;
  if (Date.now() - (window._hostTransferAt || 0) < 30000) return;
  window._hostTransferAt = Date.now();
  var code = roomCode, oldHost = room.hostId, ref = db.collection("rooms").doc(code);
  db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) return;
      var r = doc.data();
      if (r.status !== "finished" || r.hostId !== oldHost) return;
      if (!(r.players || []).some(function (p) { return p.id === me.id; })) return;
      tx.update(ref, { hostId: me.id, hostName: me.name, updatedAt: Date.now() });
    });
  }).then(function () { if (roomCode === code) pollRoom(); }).catch(function () {});
}
function startGame() {
  if (window._creatingRoom) { toast("Room is being created…"); return; }
  if (spectating || !isHost() || busy.start) return; busy.start = true;
  $("start-game").disabled = true;
  prevGameSnap = null;
  var code = roomCode, ref = db.collection("rooms").doc(code);
  // Transaction: a plain get-then-update could deal in a player who left
  // (or miss one who just joined) between the read and the write.
  db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) throw new Error("Room closed");
      var r = doc.data();
      if (r.hostId !== me.id) throw new Error("Only the host can start");
      if (r.status !== "lobby") throw new Error("already-started");
      if ((r.players || []).length < 2) throw new Error((r.gameType === "bluff" ? "Bluff" : "Thulla") + " needs at least 2 players — wait for 1 more");
      var game = (r.gameType === "bluff") ? E.startBluff(r.players, r.bluffDecks === 2 ? 2 : 1) : E.startGame(r.players);
      if (r.game && game.version <= r.game.version) game.version = r.game.version + 1000;
      tx.update(ref, { status: "playing", game: game, updatedAt: Date.now() });
    });
  }).catch(function (e) {
    if (e && e.message === "already-started") { pollRoom(); return; }
    toast((e && e.message) || "Could not start. Check internet.");
    if (roomCode === code) pollRoom();
  }).finally(function () {
    busy.start = false;
    // Re-enable after a failed start even if no fresh snapshot re-renders.
    if (roomCode === code && room && room.status === "lobby" && isHost())
      $("start-game").disabled = (room.players || []).length < 2;
  });
}
function playAgain() {
  if (botMode) { startBotGame(); return; }
  if (spectating || !isHost() || busy.playAgain) return;
  if (!room || room.status !== "finished") return;
  if (room.players.length < 2) { toast("At least 2 players are needed to play again"); return; }
  busy.playAgain = true;
  prevGameSnap = null;
  var code = roomCode, ref = db.collection("rooms").doc(code);
  db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) throw new Error("Room closed");
      var r = doc.data();
      if (r.hostId !== me.id) throw new Error("Only the host can restart");
      if (r.status !== "finished") throw new Error("already-started");
      if ((r.players || []).length < 2) throw new Error("At least 2 players are needed to play again");
      var game = (r.gameType === "bluff") ? E.startBluff(r.players, r.bluffDecks === 2 ? 2 : 1) : E.startGame(r.players);
      if (r.game && game.version <= r.game.version) game.version = r.game.version + 1000;
      tx.update(ref, { status: "playing", game: game, updatedAt: Date.now() });
    });
  }).catch(function (e) {
    if (e && e.message === "already-started") { pollRoom(); return; }
    toast((e && e.message) || "Could not restart. Check internet.");
    if (roomCode === code) pollRoom();
  }).finally(function () { busy.playAgain = false; });
}


