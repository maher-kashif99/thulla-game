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
/* Drop the previous room/bot membership after a successful create (or
   when the skeleton lobby is abandoned). Mirrors leaveRoom's cleanup
   for a room that is no longer the global one. */
function cleanupCreatePrev(prev, newCode) {
  if (!prev) return;
  if (prev.botMode) {
    botMode = false; clearTimeout(botTimer);
    try { localStorage.removeItem("thulla-bot-save"); } catch (e) {}
    if (isProfileDirty()) syncProfileToCloud();
    return;
  }
  if (prev.spectating) { spectating = false; return; }
  if (prev.code && prev.code !== newCode) {
    if (typeof expireMyPendingInvites === "function") expireMyPendingInvites(prev.code);
    recordLeaveStats(prev.code, prev.room);
    leftRoomCode = prev.code;
    removePlayerFromRoom(prev.code, me.id, null);
  }
}
function restoreCreatePrev(prev) {
  invitedIds = prev.invitedIds || {};
  if (prev.botMode) {
    botMode = true; spectating = false;
    roomCode = prev.code; room = prev.room; prevGameSnap = null;
    renderRoom();
    if (typeof scheduleBots === "function") scheduleBots();
    if (typeof showNextInvite === "function") showNextInvite();
    return;
  }
  botMode = false; spectating = !!prev.spectating;
  if (prev.code && prev.room) {
    roomCode = prev.code; room = prev.room;
    if (prev.spectating) {
      // Re-subscribe as spectator via the normal watch path.
      spectating = false; roomCode = null; room = null;
      watchGame(prev.code);
    } else enterRoom();
    heartbeat();
    if (typeof showNextInvite === "function") showNextInvite();
    return;
  }
  roomCode = null; room = null; show("home"); heartbeat();
  if (typeof showNextInvite === "function") showNextInvite();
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
  // Do NOT leave the current room/bot game yet: if creation fails or
  // times out, the player goes back to exactly where they were. The
  // previous membership is only dropped after the new room is claimed
  // (cleanupCreatePrev), or immediately if they abandon the skeleton
  // lobby (leaveRoom).
  var prev = { code: roomCode, room: room, botMode: botMode,
    spectating: spectating, invitedIds: invitedIds };
  window._createPrev = prev;
  if (roomUnsub) { roomUnsub(); roomUnsub = null; }
  stopVoice();
  $("create-room").disabled = true;
  invitedIds = {}; invitedUntil = {};
  // Rooms I hosted before this attempt are previous duplicates to
  // close on success; a room another device creates during this
  // attempt is newer and must not be closed by me (mutual delete).
  var claimStartMs = serverNow();
  var token = (window._createToken = (window._createToken || 0) + 1);
  window._busyCreateToken = token; // owner of busy.create (v12.25)
  prev.token = token;
  var tries = 0;
  function showSkeleton(code) {
    // Instant lobby (Kashif: click -> skeleton, processing in background).
    // Placeholder only: invites/share/start/chat stay locked until the
    // transactional claim confirms this exact code on the server.
    roomCode = code;
    room = { hostId: myId, hostName: myName, creatorId: myId, creatorName: myName, status: "lobby", private: isPrivate,
      gameType: gameType, bluffDecks: 1,
      players: [{ id: myId, name: myName, username: myUsername, photo: myPhoto, joinedAt: serverNow() }],
      game: null, chat: [], createdAt: serverNow(), updatedAt: serverNow() };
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
          hostId: myId, hostName: myName, creatorId: myId, creatorName: myName, status: "lobby", private: isPrivate, gameType: gameType, bluffDecks: 1,
          players: [{ id: myId, name: myName, username: myUsername, photo: myPhoto, joinedAt: serverNow() }],
          game: null, createdAt: serverNow(), updatedAt: serverNow()
        });
      });
    }).then(function () { return code; }).catch(function (e) {
      if (e && e.message === "code-taken" && ++tries < 5) return attempt();
      throw e;
    });
  };
  window._roomCreatedAt = Date.now();
  var attemptPromise = attempt();
  var createTimedOut = false;
  // Late claim after a timeout: remove the orphan membership so the
  // player is not a ghost host in a room they were told failed.
  attemptPromise.then(function (lateCode) {
    if (createTimedOut) removePlayerFromRoom(lateCode, myId, null);
  }).catch(function () {});
  withTimeout(attemptPromise, 15000, "create-timeout").then(function (createdCode) {
      var cancelled = window._createToken !== token;
      if (window._creatingRoom === createdCode) window._creatingRoom = null;
      setRoomCreatingSkeleton(false);
      if (cancelled || epoch !== sessionEpoch || me.id !== myId) {
        // Left/logged out while creating: never resurrect into the room;
        // remove the just-claimed orphan membership.
        if (window._createPrev === prev) { window._createPrev = null; cleanupCreatePrev(prev, createdCode); }
        if (roomCode === createdCode) { roomCode = null; room = null; }
        removePlayerFromRoom(createdCode, myId, null);
        return;
      }
      if (window._createPrev === prev) window._createPrev = null;
      cleanupCreatePrev(prev, createdCode);
      roomCode = createdCode;
      window._roomCreatedAt = Date.now(); enterRoom(); heartbeat();
      // One user, one active room: close my previous own lobby/
      // finished rooms (ghost duplicates from an earlier session or
      // device) and ghost guest memberships. Playing/live rooms and
      // the just-created room are never touched; friends waiting in
      // a closed duplicate keep the room under a transferred host.
      if (typeof closePreviousOwnRoomsAfterCreate === "function")
        closePreviousOwnRoomsAfterCreate(myId, createdCode, prev.code, claimStartMs);
      if (typeof showNextInvite === "function") showNextInvite();
    })
    .catch(function (e) {
      if (e && e.message === "create-timeout") {
        createTimedOut = true;
        window._createToken = (window._createToken || 0) + 1; // late claim = orphan, cleaned above
      }
      var cancelled = !createTimedOut && window._createToken !== token;
      window._creatingRoom = null; setRoomCreatingSkeleton(false);
      if (cancelled || epoch !== sessionEpoch || me.id !== myId) {
        if (window._createPrev === prev) { window._createPrev = null; cleanupCreatePrev(prev, null); }
        return;
      }
      // Restore the room/bot game the player came from.
      if (window._createPrev === prev) window._createPrev = null;
      toast(e && e.message === "create-timeout"
        ? "Room creation timed out. Check internet." : "Could not create room. Check internet.");
      restoreCreatePrev(prev);
    })
    .finally(function () {
      // Owner-token check, NOT _createToken: a create timeout bumps
      // _createToken, so the old guard never matched and busy.create
      // stayed true forever — join/create/start/watch all stuck on
      // "Please wait…" until reload (v12.25).
      if (window._busyCreateToken === token) {
        window._busyCreateToken = null; busy.create = false; $("create-room").disabled = false;
      }
    });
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
  window._joiningCode = code; renderRooms(); // Joining… skeleton on the list button too
  var joinToken = (window._joinToken = (window._joinToken || 0) + 1);
  var epoch = sessionEpoch, myId = me.id, myName = me.name,
      myUsername = me.username, myPhoto = me.photo || "";
  var requestHostId = null; // set when the gate below turns Join into a request
  var ref;
  try { ref = db.collection("rooms").doc(code); }
  catch (e) {
    busy.join = false; window._joiningCode = null; renderRooms();
    if (joinBtn) { joinBtn.disabled = false; joinBtn.textContent = joinBtnText; }
    toast("Could not join room."); return Promise.resolve(false);
  }
  // Validate against the SERVER copy first: a cached pre-read used to reject
  // a valid join ("Room is full" / "Game already started" / "Room not found")
  // from an old local snapshot before the authoritative transaction ran.
  // The previous room/bot game is only left AFTER the join transaction
  // succeeds, so a failed join loses nothing.
  return withTimeout(ref.get({ source: "server" }), 12000, "join-timeout").then(function (pre) {
    if (!pre.exists) throw new Error("Room not found. Check the code.");
    var pr = pre.data(), pp = pr.players || [];
    if (pr.type === "dm") throw new Error("Room not found. Check the code.");
    if (!pp.some(function (x) { return x.id === myId; })) {
      if (pr.status !== "lobby" && pr.status !== "finished") throw new Error("Game already started in this room.");
      if (pp.length >= 8) throw new Error("Room is full (8 players).");
    }
    if (epoch !== sessionEpoch || me.id !== myId) throw new Error("session-changed");
    /* Direct-join gate (Kashif): a private room, or a room whose host
       is not present IN that room (offline, at home, in bots, or in
       another room), can NOT be joined directly — Join turns into a
       join request the host must accept. Members rejoining,
       host-invited guests and accepted requests pass. The transaction
       rechecks host presence on the server, so no serial pre-read of
       the host document is needed here. */
    var alreadyMember = pp.some(function (x) { return x.id === myId; });
    // A private-room invite only permits direct join when the HOST sent
    // it; a guest's invite must not bypass the host's private room.
    var invitePermitted = !!(opts && opts.viaInvite &&
      (!pr.private || opts.inviteFromId === pr.hostId));
    var permitted = alreadyMember || pr.hostId === myId || invitePermitted ||
      !!(opts && opts.viaRequest);
    requestHostId = pr.hostId;
    // Share-link race: on page load playersDir may not be loaded yet, so
    // hostPresentForJoin reads the host as away and an OPEN room join
    // became a request. When presence is unknown, let the transaction's
    // server-side presence recheck decide instead of pre-gating.
    var presenceUnknown = !playersLoaded && !pr.private;
    if (!permitted && !presenceUnknown && (pr.private || !hostPresentForJoin(pr.hostId, code, pr))) {
      sendJoinRequest(code, pr.hostId, pr.private
        ? (hostIsOffline(pr.hostId) ? "This is a private room and the host is offline." : "This is a private room.")
        : hostIsOffline(pr.hostId) ? "The host is offline." : "The host is not in the room right now.");
      return false;
    }
    if (!opts || !opts.skipConfirm) {
      if (botMode && !confirm("Leave the bot game and join this room?")) {
        if (opts) opts.cancelled = true;
        throw new Error("join-cancelled");
      }
      if (!botMode && !spectating && roomCode && roomCode !== code &&
          !confirm("Leave your current room and join this room?")) {
        if (opts) opts.cancelled = true;
        throw new Error("join-cancelled");
      }
    }
    var hadPrev = botMode || spectating || (roomCode && roomCode !== code);
    var txPromise = db.runTransaction(function (tx) {
      return tx.get(ref).then(function (doc) {
        if (!doc.exists) throw new Error("Room not found. Check the code.");
        var r = doc.data();
        var players = r.players || [];
        if (players.some(function (p) { return p.id === myId; })) return; // rejoin own room
        function requestRequired() {
          var err = new Error("request-required");
          err.hostId = r.hostId;
          return err;
        }
        // Recompute permission from the transaction's own copy. The pre-read
        // may have cached "already a member" or an old hostId; trusting it
        // here could bypass the private-room / host-present gate.
        var txPermitted = !!(opts && (opts.viaRequest ||
          (opts.viaInvite && (!r.private || opts.inviteFromId === r.hostId))));
        if (!txPermitted && r.hostId !== myId && r.private) throw requestRequired(); // became private meanwhile
        // Finished room: new friend joins for the next game; host Play Again
        // deals them in (playAgain reads r.players). Only a live game blocks.
        if (r.status !== "lobby" && r.status !== "finished") throw new Error("Game already started in this room.");
        if (players.length >= 8) throw new Error("Room is full (8 players).");
        function addMe() {
          players.push({ id: myId, name: myName, username: myUsername, photo: myPhoto, joinedAt: serverNow() });
          tx.update(ref, { players: players, updatedAt: serverNow() });
        }
        if (txPermitted || r.hostId === myId) { addMe(); return; }
        /* Presence gate recheck WITHOUT reading member player docs
           (v12.25): the old transaction read every member's player
           doc, and Firestore retries a transaction when ANY read doc
           changes — with 4-6 members heartbeating/voice-writing, the
           third join retried until the 15s timeout and the late
           success was then undone. Transaction now touches only the
           room doc; presence/activity evidence comes from
           hostPresentForJoin (playersDir + room-activity) on the
           transaction's fresh room copy. */
        if (!hostPresentForJoin(r.hostId, code, r)) throw requestRequired();
        addMe();
      });
    });
    var joinTimedOut = false;
    // Late transaction after a timeout: undo the membership unless the
    // player has since started another join (which decides for itself).
    txPromise.then(function () {
      if (joinTimedOut && window._joinToken === joinToken && roomCode !== code)
        removePlayerFromRoom(code, myId, null);
    }).catch(function () {});
    return withTimeout(txPromise, 15000, "join-timeout").catch(function (e) {
      if (e && e.message === "join-timeout") joinTimedOut = true;
      throw e;
    }).then(function () {
      if (epoch !== sessionEpoch || me.id !== myId) {
        removePlayerFromRoom(code, myId, null); // stale session: undo membership
        return false;
      }
      if (hadPrev || botMode || spectating || (roomCode && roomCode !== code)) {
        window._suppressInvitePop = true;
        leaveRoom(true);
        window._suppressInvitePop = false;
      }
      botMode = false; spectating = false;
      roomCode = code;
      if (typeof closeChat === "function") closeChat();
      if (typeof closeProfile === "function") closeProfile();
      if (typeof closeInbox === "function") closeInbox();
      enterRoom(); heartbeat();
      if (typeof showNextInvite === "function") showNextInvite();
      return true;
    });
  }).catch(function (e) {
      if (epoch !== sessionEpoch || me.id !== myId) return false;
      if (e && e.message === "request-required") {
        sendJoinRequest(code, e.hostId || requestHostId, "The host is not in the room right now.");
        return false;
      }
      if (e && (e.message === "join-cancelled" || e.message === "session-changed")) return false;
      if (epoch !== sessionEpoch) return false;
      var jmsg = (e && e.message) || "Could not join room.";
      if (e && e.message === "join-timeout") jmsg = "Joining timed out. Check internet and try again.";
      else if (e && (e.code === "unavailable" || e.code === "deadline-exceeded" ||
          /offline|network|Failed to get document/i.test(jmsg)))
        jmsg = "Could not reach the room. Check internet and try again.";
      toast(jmsg);
      return false;
    })
    .finally(function () {
      busy.join = false;
      if (window._joiningCode === code) window._joiningCode = null;
      renderRooms();
      if (joinBtn) { joinBtn.disabled = false; joinBtn.textContent = joinBtnText; }
    });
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
      // Keep retrying with backoff: stopping here stranded the user on a
      // dead room screen with no later snapshot to re-arm verification.
      missingTimer = setTimeout(verifyRoomGone, Math.min(15000, 2000 * Math.max(1, missingChecks)));
    });
  }
  if (typeof listenRoomJoinRequests === "function") listenRoomJoinRequests(enteredCode);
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
      room.emoji = fresh.emoji;
      var _pendKeep = (room.chat || []).filter(function (m) { return m.pending; });
      room.chat = fresh.chat;
      if (_pendKeep.length) {
        var _knownC = {};
        (room.chat || []).forEach(function (m) { _knownC[m.from + "|" + m.at + "|" + m.text] = true; });
        _pendKeep = _pendKeep.filter(function (m) { return !_knownC[m.from + "|" + m.at + "|" + m.text]; });
        if (_pendKeep.length) room.chat = (room.chat || []).concat(_pendKeep).slice(-30);
      }
      room.updatedAt = fresh.updatedAt; room.hostName = fresh.hostName;
      room.private = fresh.private; room.gameType = fresh.gameType;
      wireEmojiChat(); renderChat();
      if (room.emoji && room.emoji.at > lastEmojiAt) {
        lastEmojiAt = room.emoji.at;
        var _eAge = serverNow() - room.emoji.at;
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
        var chatAge = lastChat ? serverNow() - (lastChat.at || 0) : Infinity;
        var emojiAge = (r.emoji && r.emoji.from === pid) ? serverNow() - (r.emoji.at || 0) : Infinity;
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
      var upd = { players: players, updatedAt: serverNow() };
      if (r.hostId === pid) {
        var presentPlayers = players.filter(function (p) {
          return typeof playerPresentInRoom === "function" && playerPresentInRoom(p, code);
        });
        var nextHost = presentPlayers.find(function (p) { return p.id === r.creatorId; }) ||
          presentPlayers[0] ||
          players.find(function (p) { return p.id === r.creatorId; }) || players[0];
        upd.hostId = nextHost.id; upd.hostName = nextHost.name;
      }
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
/* Leaving a running game counts as Bhabhi/last for the leaver (they
   never see the result screen; away auto-removal by others does not
   run this path). Recorded exactly once per leave, for BOTH the unsafe
   leaver and the already-safe leaver (keeps their finish points). */
function recordLeaveStats(code, roomObj) {
  if (!code || !roomObj || roomObj.status !== "playing" || !roomObj.game ||
      roomObj.game.status !== "playing") return;
  var meG = (roomObj.game.players || []).find(function (p) { return p.id === me.id; });
  if (!meG || meG.left || (roomObj.game.leftOrder || []).indexOf(me.id) !== -1) return;
  var recKey = "thulla-leave-recorded-" + (me.username || me.id) + "-" + code + "-" + roomObj.game.version;
  var already = false;
  try { already = !!localStorage.getItem(recKey); if (!already) localStorage.setItem(recKey, "1"); } catch (e) {}
  if (already) return;
  var st = botStats();
  st.games = (st.games || 0) + 1;
  var _pendingWin = roomObj.game.pendingWin === me.id && (meG.hand || []).length === 0;
  if (meG.out || _pendingWin) {
    if ((meG.finish || 0) === 1 || (roomObj.game.finishOrder || [])[0] === me.id ||
        (_pendingWin && !(roomObj.game.finishOrder || []).length)) {
      st.wins = (st.wins || 0) + 1; st.points = (st.points || 0) + 50;
    } else st.points = (st.points || 0) + 20;
  } else st.bhabhi = (st.bhabhi || 0) + 1;
  st.updatedAt = serverNow(); saveStats(st); markProfileDirty();
  syncProfileToCloud(); renderStats();
}
function leaveRoom(removeMe) {
  if (typeof stopRoomJoinRequests === "function") stopRoomJoinRequests();
  if (removeMe && roomCode && typeof expireMyPendingInvites === "function") expireMyPendingInvites(roomCode);
  if (window._creatingRoom) {
    window._createToken = (window._createToken || 0) + 1;
    window._creatingRoom = null; setRoomCreatingSkeleton(false);
    busy.create = false; var _cb = $("create-room"); if (_cb) _cb.disabled = false;
    // Abandoning the skeleton lobby also abandons the room/bot game
    // creation was deferred from: drop that membership now so it does
    // not linger as a ghost.
    if (window._createPrev) {
      var cp = window._createPrev; window._createPrev = null;
      cleanupCreatePrev(cp, roomCode);
    }
  }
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
  if (removeMe && !spectating) recordLeaveStats(code, room);
  if (removeMe && code) leftRoomCode = code; // intentional: no lobby auto-rejoin
  if (removeMe && window._hostSeatFor === code) window._hostSeatFor = null; // explicit leave gives up the host seat
  if (roomUnsub) { roomUnsub(); roomUnsub = null; }
  roomCode = null; room = null; invitedIds = {}; invitedUntil = {}; prevGameSnap = null;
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
    .update({ emoji: { from: me.id, name: me.name, emoji: emoji, at: serverNow() }, updatedAt: serverNow() })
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
  var msg = { from: me.id, name: me.name, text: text, at: serverNow(),
    mid: "m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) };
  if (botMode) {
    room.chat = (room.chat || []).concat([msg]).slice(-30);
    renderChat();
    setTimeout(function () {
      room.chat = room.chat.concat([{ from: "bot1", name: BOT_NAMES[0],
        text: "Nice move! 😄", at: serverNow() }]).slice(-30);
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
    // Timeout the queue step, same as DMs: one hung transaction must not
    // block every later room message behind it forever.
    return withTimeout(db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) throw new Error("room-missing");
      var existing = (doc.data() || {}).chat || [];
      // Idempotent by client message id: a transaction retry/timeout
      // landing late must never duplicate the same message.
      if (existing.some(function (m) { return m.mid && m.mid === msg.mid; })) return;
      var chat = existing.concat([msg]).slice(-30);
      tx.update(ref, { chat: chat, updatedAt: serverNow() });
    });
    }), 15000, "chat-send-timeout");
  }).catch(function (err) {
    // Timeout is ambiguous: the write may still land. Keep the pending
    // bubble and verify by message id instead of telling the user to
    // resend (which created duplicates when the first copy landed).
    if (err && err.message === "chat-send-timeout") {
      toast("Message sending… checking");
      var tries = 0;
      (function verifyChat() {
        ref.get({ source: "server" }).then(function (doc) {
          var chat = doc.exists ? ((doc.data() || {}).chat || []) : [];
          if (chat.some(function (m) { return m.mid === msg.mid; })) {
            if (room && roomCode === _chatRoomCode) {
              room.chat = chat.slice(-30); lastChatKey = ""; renderChat();
            }
            return;
          }
          if (++tries < 6) { setTimeout(verifyChat, 4000); return; }
          if (room && roomCode === _chatRoomCode) {
            room.chat = (room.chat || []).filter(function (m) { return m.mid !== msg.mid; });
            lastChatKey = ""; renderChat();
          }
          toast("Message not sent — check internet");
          if (roomCode === _chatRoomCode && !input.value) input.value = text;
        }).catch(function () {
          if (++tries < 6) setTimeout(verifyChat, 4000);
        });
      })();
      return;
    }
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
    var _emojiAge = serverNow() - room.emoji.at;
    if (room.emoji.from !== me.id && _emojiAge >= -5000 && _emojiAge < 10000)
      showFloatEmoji(room.emoji.emoji, room.emoji.name);
  }
  if (room.status === "lobby") {
    show("lobby");
    $("lobby-code").textContent = roomCode + (window._creatingRoom ? " (creating…)" : "") + "  •  " + (room.gameType === "bluff" ? "🃏 Bluff" : "♠ Thulla") + (room.private ? "  •  🔒 Private" : "  •  🌐 Open");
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
    // Remember that I held the host seat here (legacy rooms have no
    // creatorId). Cleared when I am a member but no longer host, and
    // on explicit leave; kept while pruned-out so auto-rejoin below
    // can restore seat + host instead of returning as guest #last.
    if ((room.players || []).some(function (p) { return p.id === me.id; }))
      window._hostSeatFor = isHost() ? roomCode : null;
    if (!spectating && !botMode && roomCode && roomCode !== leftRoomCode && !(room.players || []).some(function (p) { return p.id === me.id; }) && !window._rejoining) {
      /* Cooldown: prune<->auto-rejoin could cycle at snapshot speed
         (pruned for a presence glitch, rejoin, pruned again...), each
         cycle a transaction + host transfer. First attempt is immediate;
         repeats are spaced 10s, with a timer so a blocked attempt still
         retries even if no further snapshot arrives. */
      if (Date.now() - (window._rejoinAt || 0) < 10000) {
        if (!window._rejoinTimer) {
          var _rcWait = roomCode;
          window._rejoinTimer = setTimeout(function () {
            window._rejoinTimer = null;
            if (roomCode === _rcWait && room && room.status === "lobby") renderRoom();
          }, 10500);
        }
      } else {
      window._rejoinAt = Date.now();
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
          var meEntry = { id: me.id, name: me.name, username: me.username, photo: me.photo || "", joinedAt: serverNow() };
          var upd = { updatedAt: serverNow() };
          /* Pruned while present (presence glitch): the creator / the
             player who held the host seat gets seat #1 and host back,
             instead of rejoining at the end as a guest while the
             transfer-host keeps the room they created (v12.16). */
          if (r.creatorId === me.id || window._hostSeatFor === rc) {
            ps.unshift(meEntry);
            upd.hostId = me.id; upd.hostName = me.name;
          } else ps.push(meEntry);
          upd.players = ps;
          tx.update(ref, upd);
        });
      }).then(function () { pollRoom(); }).catch(function () {}).finally(function () { window._rejoining = false; });
      }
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
  var _goneKey = roomCode + ":" + room.hostId;
  if (window._finishedHostGoneKey !== _goneKey) {
    window._finishedHostGoneKey = _goneKey; window._finishedHostGoneSince = 0;
  }
  if (isHost()) { window._finishedHostGoneSince = 0; return; }
  var hostPresent = playerPresentInRoom({ id: room.hostId }, roomCode);
  if (hostPresent) { window._finishedHostGoneSince = 0; return; }
  // Definitive evidence (clean close onlineAt 0, or online in another
  // room) transfers after 120s continuously gone, regardless of room
  // activity. 30s was shorter than a presence glitch (another tab of
  // the host's account closing zeroes presence for up to ~60s), which
  // stole host from a present creator in the lobby prune (v12.16).
  // Mere heartbeat staleness keeps the slower thresholds.
  var hostPlayer = (room.players || []).find(function (p) { return p.id === room.hostId; }) || { id: room.hostId };
  var info = (window.playersDir || {})[room.hostId];
  var definitive = !!info && (!tsMs(info.onlineAt) ||
    (isFreshOnline(info.onlineAt) && ((info.roomList && info.roomList.length) || info.room) && !playerPresentInRoom({ id: room.hostId }, roomCode)));
  var touchedAgo = roomAgeMs(roomCode, room.updatedAt || room.createdAt);
  if (definitive) {
    if (!window._finishedHostGoneSince) window._finishedHostGoneSince = Date.now();
    if (Date.now() - window._finishedHostGoneSince < 120000) return;
  } else {
    window._finishedHostGoneSince = 0;
    if (!(touchedAgo > 60000)) return;
    if (!hostOfflineLong({ hostId: room.hostId, code: roomCode }, room.updatedAt || room.createdAt, serverNow()) &&
        !(touchedAgo > 2 * 60 * 1000)) return;
  }
  var present = (room.players || []).filter(function (p) { return playerPresentInRoom(p, roomCode); })
    .map(function (p) { return p.id; }).sort();
  // Creator present? Host returns to the creator, not seat order.
  var actor = present.indexOf(room.creatorId) !== -1 ? room.creatorId : present[0];
  if (!present.length || actor !== me.id) return;
  if (Date.now() - (window._hostTransferAt || 0) < 30000) return;
  window._hostTransferAt = Date.now();
  var code = roomCode, oldHost = room.hostId, ref = db.collection("rooms").doc(code);
  db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) return;
      var r = doc.data();
      if (r.status !== "finished" || r.hostId !== oldHost) return;
      if (playerPresentInRoom({ id: oldHost }, code)) return; // host came back
      if (!(r.players || []).some(function (p) { return p.id === me.id; })) return;
      tx.update(ref, { hostId: me.id, hostName: me.name, updatedAt: serverNow() });
    });
  }).then(function () { if (roomCode === code) pollRoom(); }).catch(function () {});
}
function startGame() {
  if (window._creatingRoom) { toast("Room is being created…"); return; }
  if (spectating || !isHost() || busy.start || busy.join || busy.create) { if (busy.join || busy.create) toast("Please wait…"); return; } busy.start = true;
  $("start-game").disabled = true;
  prevGameSnap = null;
  var code = roomCode, ref = db.collection("rooms").doc(code);
  // Transaction: a plain get-then-update could deal in a player who left
  // (or miss one who just joined) between the read and the write.
  withTimeout(db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) throw new Error("Room closed");
      var r = doc.data();
      if (r.hostId !== me.id) throw new Error("Only the host can start");
      if (r.status !== "lobby") throw new Error("already-started");
      if ((r.players || []).length < 2) throw new Error((r.gameType === "bluff" ? "Bluff" : "Thulla") + " needs at least 2 players — wait for 1 more");
      var game = (r.gameType === "bluff") ? E.startBluff(r.players, r.bluffDecks === 2 ? 2 : 1) : E.startGame(r.players);
      if (r.game && game.version <= r.game.version) game.version = r.game.version + 1000;
      tx.update(ref, { status: "playing", game: game, updatedAt: serverNow() });
    });
  }), 15000, "start-timeout").then(function () {
    // Starting invalidates every pending invite to this room at once instead
    // of letting invitees tap a dead invite until the 30s TTL elapses.
    if (roomCode === code && typeof expireMyPendingInvites === "function") expireMyPendingInvites(code);
  }).catch(function (e) {
    if (e && e.message === "already-started") { pollRoom(); return; }
    toast(e && e.message === "start-timeout" ? "Start timed out. Check internet."
      : (e && e.message) || "Could not start. Check internet.");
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
  if (spectating || !isHost() || busy.playAgain || busy.join || busy.create) { if (busy.join || busy.create) toast("Please wait…"); return; }
  if (!room || room.status !== "finished") return;
  if (room.players.length < 2) { toast("At least 2 players are needed to play again"); return; }
  busy.playAgain = true;
  prevGameSnap = null;
  var code = roomCode, ref = db.collection("rooms").doc(code);
  withTimeout(db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) throw new Error("Room closed");
      var r = doc.data();
      if (r.hostId !== me.id) throw new Error("Only the host can restart");
      if (r.status !== "finished") throw new Error("already-started");
      if ((r.players || []).length < 2) throw new Error("At least 2 players are needed to play again");
      var game = (r.gameType === "bluff") ? E.startBluff(r.players, r.bluffDecks === 2 ? 2 : 1) : E.startGame(r.players);
      if (r.game && game.version <= r.game.version) game.version = r.game.version + 1000;
      tx.update(ref, { status: "playing", game: game, updatedAt: serverNow() });
    });
  }), 15000, "restart-timeout").then(function () {
    if (roomCode === code && typeof expireMyPendingInvites === "function") expireMyPendingInvites(code);
  }).catch(function (e) {
    if (e && e.message === "already-started") { pollRoom(); return; }
    toast(e && e.message === "restart-timeout" ? "Restart timed out. Check internet."
      : (e && e.message) || "Could not restart. Check internet.");
    if (roomCode === code) pollRoom();
  }).finally(function () { busy.playAgain = false; });
}


