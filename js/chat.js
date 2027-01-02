/* Player profile + direct messages — split from index.html v12.9. Load order matters: see index.html. */
"use strict";
/* One Firestore doc per pair: rooms/dm_{idA__idB} with a messages array.
   WHY rooms: the deployed Firestore rules deny the dms collection
   (PERMISSION_DENIED on read/write, verified 2027-01-01 — that was the
   "Message not sent" bug), while rooms is the one fully-writable
   collection in the deployed rules. DM docs carry type:"dm",
   status:"dm", private:true so they never show as open/live rooms, and
   cleanupStaleRoom skips them. updatedAt is pushed far into the future
   so OLD (<=v12.5) clients, which do not know type:"dm", never treat a
   quiet DM thread as a stale room and delete it.
   Retention: only the latest DM_CAP (500) messages are kept. Every send
   trims the array inside the same transaction, and the inbox listener
   auto-cleans any older over-cap thread it sees, so storage can never
   grow past the cap. Text is capped at 200 chars like room chat. */
var DM_CAP = 500;
var dmThreads = {};        // threadId -> thread data
var dmUnsub = null, dmListenerFor = "";
var _dmRestartCount = 0, _dmUnsubHooked = null;
var profileOpenId = "";    // player whose profile modal is open
var chatOpenId = "";       // player whose full-screen chat window is open
var dmLastSentAt = 0;
var _dmTrimAt = {};
var dmDrafts = {}, dmDraftOwner = ""; // per-chat unsent text, memory only
function saveDmDraft() {
  if (dmDraftOwner !== me.id) { dmDrafts = {}; dmDraftOwner = me.id; }
  var input = $("dm-input");
  if (chatOpenId && input) dmDrafts[chatOpenId] = input.value;
}
/* DM notification: prefer a service-worker registration when one exists
   (new Notification() throws on Android Chrome and is unavailable to iOS
   PWAs; registration.showNotification is the supported path there).
   There is no SW in the project yet — see the bug-4 note in the report —
   so this falls back to notify() today and starts working the moment a
   SW is registered, with data.chatPid for the click deep-link. */
function dmNotify(who, text, pid) {
  var title = "💬 " + who, body = String(text || "").slice(0, 120);
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
    navigator.serviceWorker.getRegistration().then(function (reg) {
      if (reg && reg.showNotification) {
        return reg.showNotification(title, { body: body, icon: "icon-192.png",
          tag: "dm-" + pid, data: { chatPid: pid } });
      }
      notify(title, body, pid);
    }).catch(function () { notify(title, body, pid); });
  } else notify(title, body, pid);
}
/* Ding: tone() drops the sound if the AudioContext is still suspended/
   interrupted (common right after voice switches the iOS audio session),
   because ensureAudio()'s resume() settles after the ding was scheduled.
   Wait for the resume, with one delayed retry, instead of losing it. */
function dmDing() {
  if (document.hidden || typeof soundNotify !== "function") return;
  var dinged = false;
  function ding() { if (!dinged && !document.hidden) { dinged = true; soundNotify(); } }
  try {
    var ctx = typeof ensureAudio === "function" ? ensureAudio() : null;
    if (ctx && ctx.state !== "running" && ctx.resume) {
      ctx.resume().then(ding).catch(function () {});
      setTimeout(function () { if (ctx.state === "running") ding(); }, 450);
      return;
    }
  } catch (e) {}
  ding();
}
function dmThreadId(a, b) { return [String(a), String(b)].sort().join("__"); }
function dmDocId(id) { return "dm_" + id; }
function dmRef(id) { return db.collection("rooms").doc(dmDocId(id)); }
function isBotPlayerId(pid) { return /^bot[1-9]$/.test(String(pid || "")); }
function dmOtherId(thread) {
  var ps = (thread && thread.participants) || [];
  return ps[0] === me.id ? (ps[1] || "") : (ps[0] || "");
}
function dmUnreadCount() {
  var n = 0;
  Object.keys(dmThreads).forEach(function (id) {
    var t = dmThreads[id];
    if (t && t.lastFrom && t.lastFrom !== me.id &&
        tsMs(t.lastAt) > tsMs((t.readAt || {})[me.id])) n++;
  });
  return n;
}
function renderDmBadge() {
  var b = $("dm-unread-badge"); if (!b) return;
  var n = dmUnreadCount();
  b.textContent = n > 9 ? "9+" : String(n);
  b.classList.toggle("hidden", !n);
}
function dmTimeText(at) {
  var d = new Date(tsMs(at)); if (!tsMs(at)) return "";
  var today = new Date();
  var hm = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === today.toDateString() ? hm
    : d.toLocaleDateString([], { day: "numeric", month: "short" }) + " " + hm;
}
/* Auto-clean: a thread that somehow holds more than DM_CAP messages
   (old data / another client) is trimmed back to the latest DM_CAP.
   Throttled per thread so the listener cannot loop on its own write. */
function dmTrimIfOverCap(id, thread) {
  var msgs = (thread && thread.messages) || [];
  if (msgs.length <= DM_CAP || OFFLINE) return;
  if (Date.now() - (_dmTrimAt[id] || 0) < 60000) return;
  _dmTrimAt[id] = Date.now();
  var ref = dmRef(id);
  db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) return;
      var cur = doc.data(), list = cur.messages || [];
      if (list.length <= DM_CAP) return;
      tx.update(ref, { messages: list.slice(-DM_CAP) });
    });
  }).catch(function () {});
}
function startDmListener() {
  if (!isLoggedIn() || OFFLINE) return;
  if (dmUnsub && dmListenerFor === me.id) return; // already listening
  if (dmUnsub) { try { dmUnsub(); } catch (e) {} dmUnsub = null; }
  var myId = me.id, epoch = sessionEpoch, first = true;
  dmListenerFor = myId;
  dmUnsub = db.collection("rooms").where("participants", "array-contains", myId)
    .onSnapshot(function (snap) {
      if (me.id !== myId || sessionEpoch !== epoch) return; // stale session
      _dmRestartCount = 0; // healthy listener: next death restarts fast
      var next = {}, fresh = [];
      snap.forEach(function (d) {
        var t = d.data();
        if (t.type !== "dm") return; // rooms collection also holds game rooms
        var tid = d.id.replace(/^dm_/, "");
        t.id = tid; next[tid] = t;
        var prev = dmThreads[tid];
        if (!first && t.lastFrom && t.lastFrom !== myId &&
            tsMs(t.lastAt) > tsMs(prev && prev.lastAt) &&
            // An open chat only suppresses the alert while it is actually
            // on screen; backgrounded with that chat open still notifies.
            (chatOpenId !== dmOtherId(t) || profileOpenId || document.hidden)) fresh.push(t);
        dmTrimIfOverCap(tid, t);
      });
      // Keep optimistic pending bubbles the server snapshot does not know
      // yet, or an incoming message makes our sending bubble vanish/reappear.
      Object.keys(dmThreads).forEach(function (tid) {
        var pend = ((dmThreads[tid] || {}).messages || []).filter(function (m) { return m.pending; });
        if (!pend.length) return;
        if (!next[tid]) { next[tid] = dmThreads[tid]; return; }
        var known = {};
        (next[tid].messages || []).forEach(function (m) { known[m.from + "|" + m.at + "|" + m.text] = true; });
        pend = pend.filter(function (m) { return !known[m.from + "|" + m.at + "|" + m.text]; });
        if (pend.length) next[tid].messages = (next[tid].messages || []).concat(pend).slice(-DM_CAP);
      });
      dmThreads = next; first = false;
      renderDmBadge(); renderInbox();
      if (chatOpenId) { renderDmThread(false); if (!document.hidden && !profileOpenId) markDmRead(chatOpenId); }
      fresh.forEach(function (t) {
        var who = (t.participantNames || {})[t.lastFrom] || "A friend";
        if (document.hidden) {
          dmNotify(who, t.lastText, t.lastFrom);
        } else {
          toast("💬 " + who + ": " + String(t.lastText || "").slice(0, 60));
          dmDing();
        }
      });
    }, function () {
      // Listener death must not be permanent: clear + restart. Backoff,
      // not a flat 5s: a permanent error (permission) used to restart
      // this listener forever at 12/min.
      if (dmListenerFor === myId) { dmUnsub = null; dmListenerFor = ""; }
      var delay = Math.min(60000, 5000 * Math.pow(2, Math.min(4, _dmRestartCount)));
      _dmRestartCount++;
      setTimeout(function () { if (me.id === myId && sessionEpoch === epoch) startDmListener(); }, delay);
    });
  /* Hook the lobby teardown once per lobbyUnsubs generation: every DM
     restart used to push another closure, growing the array without
     bound. listenLobbyData replaces the array, so re-hook then. */
  if (_dmUnsubHooked !== lobbyUnsubs) {
    _dmUnsubHooked = lobbyUnsubs;
    lobbyUnsubs.push(function () {
      if (dmUnsub) { try { dmUnsub(); } catch (e) {} dmUnsub = null; dmListenerFor = ""; }
    });
  }
}
function profileData(pid) {
  if (pid === me.id) {
    var mine = (window.playersDir || {})[me.id] || {};
    return { id: me.id, name: me.name, username: me.username, photo: me.photo,
      online: true, onlineAt: serverNow(), room: roomCode || "", stats: botStats(),
      equipped: mine.equipped || "" };
  }
  var dir = (window.playersDir || {})[pid];
  if (dir) return { id: pid, name: dir.name, username: dir.username || "",
    photo: dir.photo || "", online: isFreshOnline(dir.onlineAt),
    onlineAt: dir.onlineAt, room: dir.room || "", stats: dir.stats || null,
    equipped: dir.equipped || "" };
  var found = playerInfo(pid, null);
  if (!found || !found.name) {
    // Bots / room-only players are not in the directory: use room data.
    var pool = ((typeof room !== "undefined" && room && room.players) || [])
      .concat((typeof room !== "undefined" && room && room.game && room.game.players) || []);
    found = pool.find(function (x) { return x.id === pid; }) || found;
  }
  if (found && found.name) return { id: pid, name: found.name,
    username: found.username || "", photo: found.photo || "",
    online: onlinePlayers.some(function (x) { return x.id === pid; }),
    onlineAt: 0, room: "", stats: null, equipped: "" };
  return null;
}
function openProfile(pid) {
  if (!pid) return;
  if (!isLoggedIn() && !isBotPlayerId(pid)) { requireLogin(); return; }
  var p = profileData(pid);
  if (!p) { toast("Player profile not available"); return; }
  profileOpenId = pid;
  var st = p.stats || {};
  var num = function (v) { return Math.max(0, Math.floor(Number(v) || 0)); };
  var status = isBotPlayerId(pid) ? "🤖 Computer player"
    : p.online ? "🟢 Online" + (p.room ? " — in a room" : "")
    : "⚪ Offline — last seen " + lastSeenText(p.onlineAt);
  var frame = "";
  try {
    var it = (typeof SHOP_ITEMS !== "undefined" && p.equipped)
      ? SHOP_ITEMS.find(function (x) { return x.id === p.equipped; }) : null;
    if (it && !(it.id === "frame-royal" && p.username !== "kashif99"))
      frame = '<div style="margin-top:6px"><span class="badge">' + it.icon + " " + esc(it.name) + "</span></div>";
  } catch (e) {}
  $("profile-body").innerHTML =
    '<div style="text-align:center;padding-right:34px">' +
    avatarPresenceHtml(p.name, p.photo, p.online, pid) +
    '<h2 style="color:#ffd54d;margin:10px 0 2px">' + esc(p.name) + "</h2>" +
    (p.username ? '<div class="uname">@' + esc(p.username) + "</div>" : "") +
    '<div style="margin-top:6px" class="status-text ' + (p.online ? "on" : "off") + '">' + esc(status) + "</div>" +
    frame + "</div>" +
    '<div class="stats-row" style="margin-top:14px">' +
    '<div class="stat"><div class="num">' + num(st.points) + '</div><div class="lbl">⭐ POINTS</div></div>' +
    '<div class="stat"><div class="num">' + num(st.games) + '</div><div class="lbl">🎴 GAMES</div></div>' +
    '<div class="stat online"><div class="num">' + num(st.wins) + '</div><div class="lbl">🏆 WINS</div></div>' +
    '<div class="stat offline"><div class="num">' + num(st.bhabhi) + '</div><div class="lbl">😄 BHABHI</div></div></div>';
  var canDm = pid !== me.id && !isBotPlayerId(pid) && isLoggedIn() && !OFFLINE &&
    /^[A-Za-z0-9_-]{1,64}$/.test(String(pid));
  var mb = $("profile-message");
  mb.classList.toggle("hidden", pid === me.id);
  mb.disabled = !canDm;
  mb.textContent = canDm ? "💬 Message " + p.name
    : isBotPlayerId(pid) ? "🤖 Bots cannot receive messages"
    : OFFLINE ? "💬 Messages need internet" : "💬 Messaging unavailable";
  $("profile-overlay").classList.remove("hidden");
}
function closeProfile() {
  profileOpenId = "";
  $("profile-overlay").classList.add("hidden");
  if (chatOpenId && !document.hidden) markDmRead(chatOpenId);
}
function openChat(pid) {
  if (!pid || pid === me.id || isBotPlayerId(pid)) return;
  if (!requireLogin()) return;
  var p = profileData(pid);
  if (!p) { toast("Player profile not available"); return; }
  saveDmDraft(); // previous chat's unsent text stays with that chat
  chatOpenId = pid; _dmRenderKey = "";
  closeProfile(); closeInbox();
  var status = p.online ? "🟢 Online" : "⚪ Offline — last seen " + lastSeenText(p.onlineAt);
  $("chat-who").innerHTML = "<b>" + esc(p.name) + "</b><span>" + esc(status) + "</span>";
  var canDm = !OFFLINE && /^[A-Za-z0-9_-]{1,64}$/.test(String(pid));
  $("dm-input").disabled = !canDm; $("dm-send").disabled = !canDm;
  $("dm-input").placeholder = canDm ? "Type a message…" : "Messages need internet";
  $("dm-input").value = (dmDraftOwner === me.id && dmDrafts[pid]) || "";
  $("chat-overlay").classList.remove("hidden");
  fitChatOverlay();
  renderDmThread(true);
  if (!document.hidden) markDmRead(pid);
}
function closeChat() {
  saveDmDraft();
  chatOpenId = ""; _dmRenderKey = "";
  var input = $("dm-input"); if (input) input.value = "";
  $("chat-overlay").classList.add("hidden");
  fitChatOverlay();
}
/* WhatsApp-style ticks with ZERO extra Firestore writes:
   ✓  = sending (optimistic local copy, not saved yet)
   ✓✓ = delivered (message is saved in the thread on the server)
   ✓✓ blue = read (the other player's existing readAt covers it —
   readAt was already written when they opened the chat). */
function dmTickHtml(m, thread) {
  if (!m || m.from !== me.id) return "";
  if (m.pending) return '<span class="dm-tick" title="Sending">✓</span>';
  var other = dmOtherId(thread || {});
  var read = other && tsMs(((thread || {}).readAt || {})[other]) >= tsMs(m.at) && tsMs(m.at) > 0;
  return '<span class="dm-tick' + (read ? " read" : "") + '" title="' +
    (read ? "Read" : "Delivered") + '">✓✓</span>';
}
var _dmRenderKey = "";
function renderDmThread(scroll) {
  var list = $("dm-list"); if (!list || !chatOpenId) return;
  var t = dmThreads[dmThreadId(me.id, chatOpenId)];
  var msgs = ((t && t.messages) || []).slice(-DM_CAP);
  var _last = msgs[msgs.length - 1] || {};
  var _pend = 0;
  msgs.forEach(function (m) { if (m.pending) _pend++; });
  // Pending count belongs in the key: when my ✓ bubble was not the last
  // message, its ✓ -> ✓✓ change altered nothing else in the key and the
  // re-render was skipped, leaving the tick stuck on ✓.
  var _key = chatOpenId + "|" + msgs.length + "|" + (_last.at || 0) + "|" + (_last.text || "") +
    "|" + _pend + "|" + tsMs(((t || {}).readAt || {})[chatOpenId]);
  if (!scroll && _key === _dmRenderKey) return; // no 500-bubble rebuild when unchanged
  _dmRenderKey = _key;
  if (!msgs.length) {
    list.innerHTML = '<div class="empty">No messages yet. Say hello!</div>'; return;
  }
  var nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  list.innerHTML = msgs.map(function (m) {
    var mine = m.from === me.id;
    return '<div class="dm-msg' + (mine ? " mine" : "") + '"><div class="dm-bubble">' +
      esc(String(m.text || "").slice(0, 200)) +
      '<span class="dm-time">' + esc(dmTimeText(m.at)) + dmTickHtml(m, t) + "</span></div></div>";
  }).join("");
  if (scroll || nearBottom) list.scrollTop = list.scrollHeight;
}
var _dmReadAt = {}, _dmReadRetry = {};
function markDmRead(pid) {
  var id = dmThreadId(me.id, pid), t = dmThreads[id];
  if (!t || OFFLINE) return;
  if (!(tsMs(t.lastAt) > tsMs((t.readAt || {})[me.id]))) return;
  if (Date.now() - (_dmReadAt[id] || 0) < 3000) return;
  _dmReadAt[id] = Date.now();
  var prevReadAt = tsMs((t.readAt || {})[me.id]);
  var readAt = Math.max(serverNow(), tsMs(t.lastAt));
  t.readAt = t.readAt || {}; t.readAt[me.id] = readAt; renderDmBadge();
  var upd = {}; upd["readAt." + me.id] = readAt;
  dmRef(id).update(upd).then(function () {
    delete _dmReadRetry[id];
  }).catch(function () {
    // Blue tick must not die on one failed write: the optimistic local
    // readAt made every later markDmRead() return early, so the sender
    // never saw ✓✓ blue while we sat in the chat. Roll back and retry
    // with backoff for as long as this chat stays open and visible.
    // (Still zero extra writes on the success path.)
    var cur = dmThreads[id];
    if (cur && tsMs((cur.readAt || {})[me.id]) === readAt) {
      cur.readAt[me.id] = prevReadAt; renderDmBadge();
    }
    var st = _dmReadRetry[id] || { attempts: 0, timer: null };
    st.attempts++; _dmReadRetry[id] = st;
    if (st.attempts > 6) { _dmReadAt[id] = Date.now() + 55000; return; }
    _dmReadAt[id] = 0;
    if (st.timer) clearTimeout(st.timer);
    st.timer = setTimeout(function () {
      if (chatOpenId === pid && !document.hidden) markDmRead(pid);
    }, Math.min(30000, 3000 * Math.pow(2, st.attempts - 1)));
  });
}
function sendDm() {
  var pid = chatOpenId, input = $("dm-input");
  if (!pid || pid === me.id || isBotPlayerId(pid) || !input) return;
  var text = input.value.trim().slice(0, 200);
  if (!text) return;
  if (!requireLogin()) return;
  if (OFFLINE) { toast("Messages need internet"); return; }
  if (Date.now() - dmLastSentAt < 1000) { toast("Slow down — wait a second between messages"); return; }
  dmLastSentAt = Date.now();
  var myId = me.id, myName = me.name, epoch = sessionEpoch;
  var other = profileData(pid) || { name: "Player" };
  var id = dmThreadId(me.id, pid), ref = dmRef(id);
  var msg = { from: myId, name: myName, text: text, at: serverNow(),
    mid: "m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) };
  input.value = "";
  if (dmDraftOwner === myId) delete dmDrafts[pid];
  // Optimistic local echo; the snapshot replaces it with the saved copy.
  var _prevLast = dmThreads[id] ? { lastAt: dmThreads[id].lastAt, lastFrom: dmThreads[id].lastFrom, lastText: dmThreads[id].lastText } : null;
  var local = dmThreads[id] || { participants: [myId, pid].sort(), messages: [] };
  var pendingMsg = { from: msg.from, name: msg.name, text: msg.text, at: msg.at, mid: msg.mid, pending: true };
  local.messages = (local.messages || []).concat([pendingMsg]).slice(-DM_CAP);
  local.lastAt = msg.at; local.lastFrom = myId; local.lastText = text;
  dmThreads[id] = local; renderDmThread(true);
  window._dmSendQueue = (window._dmSendQueue || Promise.resolve()).then(function () {
    if (epoch !== sessionEpoch || me.id !== myId) throw new Error("session-changed");
    /* Timeout the QUEUE step (the transaction itself may still land and
       then shows via snapshot): a transaction that never settles on a
       dead socket used to block every later DM behind it forever. */
    return withTimeout(db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      var cur = doc.exists ? doc.data() : {};
      var names = cur.participantNames || {};
      names[myId] = myName; names[pid] = other.name || names[pid] || "Player";
      var readAt = cur.readAt || {}; readAt[myId] = Math.max(tsMs(readAt[myId]), msg.at);
      // Retention cap: appending then keeping only the latest DM_CAP
      // deletes the oldest messages in the same write.
      var existingMsgs = cur.messages || [];
      var messages = existingMsgs.some(function (m) { return m.mid && m.mid === msg.mid; })
        ? existingMsgs.slice(-DM_CAP)
        : existingMsgs.concat([msg]).slice(-DM_CAP);
      tx.set(ref, {
        type: "dm", status: "dm", private: true,
        players: [{ id: myId }, { id: pid }],
        participants: [myId, pid].sort(), participantNames: names,
        messages: messages,
        lastText: msg.at >= tsMs(cur.lastAt) ? text : (cur.lastText || text),
        lastFrom: msg.at >= tsMs(cur.lastAt) ? myId : (cur.lastFrom || myId),
        lastAt: Math.max(msg.at, tsMs(cur.lastAt)), readAt: readAt,
        // Far-future updatedAt: old clients must never stale-delete DMs.
        updatedAt: msg.at + 10 * 365 * 24 * 60 * 60 * 1000
      }, { merge: true });
    });
    }), 15000, "dm-send-timeout");
  }).then(function () {
    // Transaction saved = delivered (✓✓) by definition. Clear the ✓
    // locally at once instead of waiting for a snapshot whose merge/key
    // could leave the tick stuck on ✓.
    var cur2 = dmThreads[id], changed = false;
    if (cur2) (cur2.messages || []).forEach(function (m) {
      if (m.pending && m.at === msg.at && m.text === text) { delete m.pending; changed = true; }
    });
    if (changed) { _dmRenderKey = ""; renderDmThread(false); renderInbox(); }
  }).catch(function (err) {
    // Timeout is ambiguous (write may land late): keep the pending
    // bubble and verify by message id; only roll back + restore the
    // text when the server copy really never arrived. Resending on a
    // false "not sent" created duplicate DMs.
    if (err && err.message === "dm-send-timeout") {
      toast("Message sending… checking");
      var tries = 0;
      (function verifyDm() {
        ref.get({ source: "server" }).then(function (doc) {
          var msgs = doc.exists ? ((doc.data() || {}).messages || []) : [];
          if (msgs.some(function (m) { return m.mid === msg.mid; })) {
            var cur3 = dmThreads[id];
            if (cur3) (cur3.messages || []).forEach(function (m) {
              if (m.mid === msg.mid) delete m.pending;
            });
            _dmRenderKey = ""; renderDmThread(false); renderInbox();
            return;
          }
          if (++tries < 6) { setTimeout(verifyDm, 4000); return; }
          var cur4 = dmThreads[id];
          if (cur4) {
            cur4.messages = (cur4.messages || []).filter(function (m) { return m.mid !== msg.mid; });
            _dmRenderKey = ""; renderDmThread(false); renderInbox(); renderDmBadge();
          }
          toast("Message not sent — check internet");
          if (chatOpenId === pid && !input.value) input.value = text;
          else if (chatOpenId !== pid && dmDraftOwner === myId && !dmDrafts[pid]) dmDrafts[pid] = text;
        }).catch(function () {
          if (++tries < 6) setTimeout(verifyDm, 4000);
        });
      })();
      return;
    }
    toast("Message not sent — check internet");
    // Roll back the optimistic bubble so a failed message never looks sent.
    var cur = dmThreads[id];
    if (cur) {
      cur.messages = (cur.messages || []).filter(function (m) {
        return !(m.pending && m.at === msg.at && m.text === text);
      });
      var _tail = cur.messages[cur.messages.length - 1];
      if (_tail) { cur.lastAt = _tail.at; cur.lastFrom = _tail.from; cur.lastText = _tail.text; }
      else if (_prevLast) { cur.lastAt = _prevLast.lastAt; cur.lastFrom = _prevLast.lastFrom; cur.lastText = _prevLast.lastText; }
      _dmRenderKey = ""; renderDmThread(false); renderInbox(); renderDmBadge();
    }
    if (chatOpenId === pid && !input.value) input.value = text;
    else if (chatOpenId !== pid && dmDraftOwner === myId && !dmDrafts[pid])
      dmDrafts[pid] = text; // failed text returns to ITS chat, not the open one
  });
}
function renderInbox() {
  var el = $("inbox-list"); if (!el) return;
  var ov = $("inbox-overlay");
  if (ov && ov.classList.contains("hidden")) return; // openInbox renders on open
  var threads = Object.keys(dmThreads).map(function (id) { return dmThreads[id]; })
    .filter(function (t) { return t && (t.messages || []).length; })
    .sort(function (a, b) { return tsMs(b.lastAt) - tsMs(a.lastAt); });
  if (!threads.length) {
    el.innerHTML = '<div class="empty">No messages yet. Tap any player to message them.</div>';
    return;
  }
  el.innerHTML = threads.map(function (t) {
    var pid = dmOtherId(t), p = profileData(pid);
    var name = (p && p.name) || (t.participantNames || {})[pid] || "Player";
    var unread = t.lastFrom !== me.id &&
      tsMs(t.lastAt) > tsMs((t.readAt || {})[me.id]);
    var _lastMsg = (t.messages || [])[(t.messages || []).length - 1] || {};
    var tick = t.lastFrom === me.id
      ? dmTickHtml({ from: me.id, at: t.lastAt,
          // Optimistic last message is not saved yet: inbox showed ✓✓
          // (even blue) for a message still only ✓ in the thread.
          pending: !!(_lastMsg.pending && _lastMsg.from === me.id &&
            tsMs(_lastMsg.at) === tsMs(t.lastAt)) }, t) : "";
    return '<div class="player-line clickable-player" data-chat="' + esc(pid) + '">' +
      avatarPresenceHtml(name, p ? p.photo : "", !!(p && p.online), pid) +
      "<span><b>" + esc(name) + "</b>" + (unread ? '<span class="dm-unread">new</span>' : "") +
      '<br><span class="uname">' + tick + esc(String(t.lastText || "").slice(0, 60)) + "</span></span>" +
      '<span class="badge">' + esc(dmTimeText(t.lastAt)) + "</span></div>";
  }).join("");
}
function openInbox() {
  if (!requireLogin()) return;
  // Unhide BEFORE rendering: renderInbox() skips work while the overlay
  // is hidden, so rendering first opened an empty/stale inbox.
  $("inbox-overlay").classList.remove("hidden");
  renderInbox();
}
function closeInbox() { $("inbox-overlay").classList.add("hidden"); }
/* Tap any player (home list, lobby, invite list, opponents, result,
   inbox) to open their profile. Buttons inside the row (Invite /
   Reserve) keep their own action and never open the profile. */
document.addEventListener("click", function (e) {
  var t = e.target;
  if (!t || !t.closest) return;
  if (t.closest("button, input, select, a")) return;
  var chatRow = t.closest("[data-chat]");
  if (chatRow) { openChat(chatRow.getAttribute("data-chat")); return; }
  var row = t.closest("[data-profile]");
  if (row) { closeInbox(); openProfile(row.getAttribute("data-profile")); }
});
/* Keyboard covers the DM input: #chat-overlay is fixed inset:0, and the
   iOS keyboard overlays fixed elements without shrinking the layout
   viewport, so the input bar sat behind the keyboard. Size/position the
   overlay to the visual viewport while the chat is open. (A CSS/meta
   fix — interactive-widget=resizes-content — belongs in index/patches.) */
function fitChatOverlay() {
  var ov = $("chat-overlay"); if (!ov) return;
  var vv = window.visualViewport;
  if (!chatOpenId || !vv) {
    ov.style.height = ""; ov.style.top = ""; ov.style.bottom = "";
    return;
  }
  var list = $("dm-list");
  var nearBottom = !list ||
    list.scrollHeight - list.scrollTop - list.clientHeight < 120;
  ov.style.bottom = "auto";
  ov.style.top = vv.offsetTop + "px";
  ov.style.height = vv.height + "px";
  if (list && nearBottom) list.scrollTop = list.scrollHeight;
}
if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", fitChatOverlay);
  window.visualViewport.addEventListener("scroll", fitChatOverlay);
}
window.addEventListener("resize", fitChatOverlay);
/* Returning to the app with a chat open: messages that arrived while
   backgrounded are read now (blue tick + badge), not on the next message. */
document.addEventListener("visibilitychange", function () {
  if (!document.hidden && chatOpenId) {
    _dmRenderKey = ""; renderDmThread(false); markDmRead(chatOpenId);
  }
});
/* Service-worker notification click (when a SW exists): it focuses a
   client and posts {type:"open-chat", chatPid}; open that DM here. */
if (navigator.serviceWorker && navigator.serviceWorker.addEventListener) {
  navigator.serviceWorker.addEventListener("message", function (e) {
    var d = e && e.data;
    if (d && (d.type === "open-chat" || d.type === "thulla-open-chat") && d.chatPid) openChat(d.chatPid);
  });
}
/* Room chat own-message flicker: rooms.js snapshot paths replace
   room.chat with the server copy (the game/players-unchanged branch and
   pollRoom), dropping our optimistic pending bubble until the saved copy
   arrives — message disappears, then returns. The proper fix is in
   rooms.js (preserve pending like its other branch does); until then,
   remember our pending room messages here and re-add any the snapshot
   dropped, expiring them once confirmed or after 15s. */
(function () {
  if (typeof sendChat !== "function" || typeof renderChat !== "function") return;
  var pendingRoomChat = []; // {code, msg, seenAt}
  var oldSendChat = sendChat, oldRenderChat = renderChat;
  function chatKey(m) { return m.from + "|" + m.at + "|" + m.text; }
  sendChat = function (where) {
    oldSendChat(where);
    if (botMode || !roomCode || !room) return;
    (room.chat || []).forEach(function (m) {
      if (m.pending && m.from === me.id &&
          !pendingRoomChat.some(function (x) { return x.code === roomCode && chatKey(x.msg) === chatKey(m); }))
        pendingRoomChat.push({ code: roomCode, msg: m, seenAt: Date.now() });
    });
  };
  renderChat = function () {
    if (room && roomCode && !botMode && pendingRoomChat.length) {
      var msgs = room.chat || [], known = {}, confirmed = {};
      msgs.forEach(function (m) {
        known[chatKey(m)] = true;
        if (!m.pending) confirmed[chatKey(m)] = true;
      });
      var add = [];
      pendingRoomChat = pendingRoomChat.filter(function (x) {
        if (x.code !== roomCode || Date.now() - x.seenAt > 15000) return false;
        if (confirmed[chatKey(x.msg)]) return false; // saved copy is here
        // Send failed and rooms.js restored the typed text: stop
        // resurrecting the bubble it deliberately rolled back.
        var inp = $("chat-input-lobby"), inp2 = $("chat-input-game");
        if ((inp && inp.value === x.msg.text) || (inp2 && inp2.value === x.msg.text)) {
          if (Date.now() - x.seenAt > 1200) return false;
        }
        if (!known[chatKey(x.msg)]) add.push(x.msg);
        return true;
      });
      if (add.length) {
        room.chat = msgs.concat(add).slice(-30);
        lastChatKey = ""; // force the render below to include them
      }
    }
    oldRenderChat();
  };
})();

$("profile-close").onclick = closeProfile;
$("profile-overlay").onclick = function (e) { if (e.target === $("profile-overlay")) closeProfile(); };
$("inbox-close").onclick = closeInbox;
$("inbox-overlay").onclick = function (e) { if (e.target === $("inbox-overlay")) closeInbox(); };
$("profile-message").onclick = function () { if (profileOpenId) openChat(profileOpenId); };
$("chat-back").onclick = closeChat;
$("chat-who").onclick = function () { if (chatOpenId) openProfile(chatOpenId); };
$("dm-send").onclick = sendDm;
$("dm-input").onkeydown = function (e) { if (e.key === "Enter") sendDm(); };
$("dm-input").addEventListener("focus", function () {
  setTimeout(fitChatOverlay, 350);
});
$("dm-input").addEventListener("blur", function () {
  saveDmDraft();
  setTimeout(fitChatOverlay, 350);
});
/* Room chat inputs live in the page flow; keep the focused one above the
   keyboard instead of letting the browser leave it covered. */
document.addEventListener("focusin", function (e) {
  var t = e.target;
  if (t && (t.id === "chat-input-lobby" || t.id === "chat-input-game")) {
    setTimeout(function () {
      try { t.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (err) {}
    }, 350);
  }
});

