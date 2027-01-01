/* Game rendering (Thulla + Bluff UI) — split from index.html v12.9. Load order matters: see index.html. */
"use strict";
var bluffSelected = [];
var bluffSelHandKey = "";
var bluffSelVer = 0;
/* Bug 52: renderRoom fires on every snapshot/poll, and rebuilding the
   opponents + hand DOM (with fresh onclick bindings) each time is the
   main render cost — including while the game screen is not even the
   visible one. Skip the rebuild when nothing the DOM shows has
   changed: game version/event, my selection, spectating and who is
   online (presence dots) fully determine this screen. */
var _renderSig = "";
function gameRenderSig(game) {
  var online = (typeof onlinePlayers !== "undefined" && onlinePlayers)
    ? onlinePlayers.map(function (p) { return p.id; }).sort().join(",") : "";
  return [game.type || "thulla", game.version, game.status, game.turn,
    game.event || "", spectating ? 1 : 0, online,
    (game.players || []).map(function (p) {
      var dir = (window.playersDir || {})[p.id] || {};
      return p.id + ":" + p.hand.length + ":" + (p.out ? 1 : 0) + ":" + (p.left ? 1 : 0) + ":" +
        (p.finish || 0) + ":" + (p.name || "") + ":" + (dir.photo || "").length + ":" + (dir.equipped || "");
    }).join("|"),
    game.type === "bluff" ? bluffSelected.join(",") : (typeof selectedCard !== "undefined" ? selectedCard || "" : "")
  ].join("#");
}
document.addEventListener("visibilitychange", function () {
  // A render skipped while backgrounded must not leave a stale table.
  if (!document.hidden && typeof room !== "undefined" && room && room.game &&
      (room.status === "playing" || room.status === "finished")) {
    _renderSig = "";
    if (typeof renderRoom === "function") renderRoom();
  }
});
function renderBluff(game) {
  var sig = gameRenderSig(game);
  if (sig === _renderSig) return;
  _renderSig = sig;
  var myIdx = game.players.findIndex(function (p) { return p.id === me.id; });
  $("opponents").innerHTML = game.players.map(function (p, i) {
    if (p.id === me.id) return "";
    var cls = "opp" + (game.turn === i && game.status === "playing" ? " turn" : "") + (p.out ? " out" : "");
    var info = playerInfo(p.id, p);
    var isOn = onlinePlayers.some(function (x) { return x.id === p.id; });
    return '<div class="' + cls + ' clickable-player" data-profile="' + esc(p.id) + '" title="View profile">' + avatarPresenceHtml(info.name, info.photo, isOn, p.id, i + 1) +
       '<div class="nm">' + esc(p.name) + '</div><div class="ct">' + (p.left ? "🚪 Left" : p.out ? "✅ Safe #" + esc(p.finish || "") : esc(p.hand.length) + (p.hand.length === 1 ? " card" : " cards")) + '</div></div>';
  }).join("");
  // Show card codes such as H-10 the way they look on the cards.
  $("event").textContent = (game.event || "").replace(/\b([SHCD])-(10|[2-9AKQJ])(?![0-9A-Za-z])/g, function (m, su, r) { return r + SUIT_GLYPH[su]; });
  var trickEl = $("trick"); trickEl.className = "trick";
  var lp = game.lastPlay, rev = game.revealed;
  var lpName = lp ? ((game.players.find(function (p) { return p.id === lp.pid; }) || {}).name || "") : "";
  var backs = lp ? Array(Math.min(Number(lp.count) || 0, 4)).fill('<div class="pcard back"><div class="crown"><svg viewBox="0 0 28 24" aria-hidden="true"><path d="M3 19 L5 8 L10 13 L14 4 L18 13 L23 8 L25 19 Z M4 21.5 H24" fill="#d4af37" stroke="#d4af37" stroke-width="1.6"/></svg></div><div class="bname">THULLA</div></div>').join("") : "";
  var shown = rev ? rev.cards.map(function (c) { return cardHtml(c, rev.honest ? "legal" : "thulla"); }).join("") : "";
  trickEl.innerHTML = '<div class="empty">🃏 Bluff pile: <b>' + esc((game.pile || []).length) + ((game.pile || []).length === 1 ? " card</b>" : " cards</b>") +
    (game.claimRank ? "<br>Claimed rank: <b>" + esc(game.claimRank) + "</b>" : "<br>No claim yet") +
    (lp ? "<br>" + esc(lpName) + " played " + esc(lp.count) + (lp.count === 1 ? " face-down card" : " face-down cards") + " claiming <b>" + esc(lp.claimRank) + "</b>" : "") +
    (rev ? "<br>" + (rev.honest ? "✅ Honest!" : "🚨 Bluff caught!") + " " + esc(rev.name) + " claimed " + esc(rev.claimRank) + " — shown below. " + esc(rev.pickerName) + " picked up " + esc(rev.pileCount) + (rev.pileCount === 1 ? " card" : " cards") : "") +
    "</div>" +
    (backs ? '<div style="display:flex;gap:8px;justify-content:center;margin-top:10px;flex-wrap:wrap">' + backs + "</div>" : "") +
    (shown ? '<div style="display:flex;gap:8px;justify-content:center;margin-top:10px;flex-wrap:wrap">' + shown + "</div>" : "");
  var myTurn = game.status === "playing" && game.turn === myIdx && !spectating;
  var turnPlayer = game.players[game.turn];
  setYourPlayerLabel(myIdx);
  $("turn-banner").textContent = myTurn ? "⭐ Your turn"
    : turnPlayer ? (spectating ? "👀 " : "▶ ") + turnPlayer.name : "";
  var meP = game.players[myIdx];
  var handKey = meP ? meP.hand.join(",") : "";
  // Clear selection only when my hand actually changes. A version jump
  // (two quick bot moves) must not wipe a selection mid-pick.
  if (handKey !== bluffSelHandKey) { bluffSelected = []; bluffSelHandKey = handKey; }
  bluffSelVer = game.version;
  bluffSelected = bluffSelected.filter(function (i) { return meP && i >= 0 && i < meP.hand.length; });
  ($("hand-count")||{}).textContent = meP ? (meP.out ? "✅ Safe #" + (meP.finish || "") : meP.hand.length + (meP.hand.length === 1 ? " card" : " cards")) : "";
  $("hand").innerHTML = spectating ? '<div class="empty">You are spectating this game</div>'
    : meP ? meP.hand.map(function (card, idx) {
        var sel = bluffSelected.indexOf(idx) !== -1 ? " selected" : "";
        return '<div data-bluff-idx="' + idx + '">' + cardHtml(card, (myTurn ? "legal" : "") + sel) + "</div>";
      }).join("") : "";
  $("hand").querySelectorAll("[data-bluff-idx]").forEach(function (el) {
    el.onclick = function () {
      var c = parseInt(el.getAttribute("data-bluff-idx"), 10);
      var i = bluffSelected.indexOf(c);
      if (i !== -1) bluffSelected.splice(i, 1);
      else if (bluffSelected.length < 4) bluffSelected.push(c);
      else { toast("Maximum 4 cards"); return; }
      soundSwipe(); renderBluff(game);
    };
  });
  $("throw-card").classList.add("hidden");
  $("bluff-controls").classList.toggle("hidden", spectating);
  var claimSel = $("bluff-claim");
  // Pending-confirm: my play confirms the empty hand and starts a NEW
  // claim, so the rank selector must be enabled for a fresh rank.
  var pendingConfirm = !!(game.pendingWin && game.pendingWin !== me.id && myTurn);
  if (game.claimRank && !pendingConfirm) { claimSel.value = game.claimRank; claimSel.disabled = true; }
  else claimSel.disabled = !myTurn;
  // Bug 30: already threw in this claim — only Challenge/Pass now.
  var alreadyThrew = !pendingConfirm && !!game.claimRank && !!game.lastPlay &&
    (game.lastPlay.pid === me.id || (game.claimPlayed || []).indexOf(me.id) !== -1 ||
     (game.claimPlays || []).some(function (pl) { return pl.pid === me.id; }));
  $("bluff-play").disabled = !myTurn || !bluffSelected.length || alreadyThrew;
  $("bluff-play").title = alreadyThrew
    ? "You already played this claim — Challenge (Show) or Pass. Pass discards the pile and the claim leader leads a new claim"
    : "";
  $("bluff-challenge").disabled = !myTurn || !game.lastPlay;
  $("bluff-pass").disabled = !myTurn || !game.lastPlay;
  $("bluff-play").onclick = function () { submitBluff("play"); };
  $("bluff-challenge").onclick = function () { submitBluff("challenge"); };
  $("bluff-pass").onclick = function () { submitBluff("pass"); };
}
function submitBluff(action, pid, cards, claim) {
  if (spectating || !room || !room.game) return;
  pid = pid || me.id;
  var bluffGuardKey = (botMode ? "bots" : (roomCode||"")) + ":" + room.game.version + ":" + pid + ":" + action;
  if (window._bluffGuardKey === bluffGuardKey && Date.now() - (window._bluffGuardAt||0) < 800) return;
  var game = JSON.parse(JSON.stringify(room.game));
  try {
    if (action === "play") {
      var playCards = cards;
      if (!playCards) {
        if (!bluffSelected.length) { toast("Select 1-4 cards first"); return; }
        var meHand = (game.players.find(function(p){return p.id===me.id;})||{}).hand || [];
        playCards = bluffSelected.map(function(i){ return meHand[i]; }).filter(Boolean);
      }
      E.bluffPlay(game, pid, playCards, claim || $("bluff-claim").value);
      if (pid === me.id) bluffSelected = [];
    } else if (action === "challenge") E.bluffChallenge(game, pid);
    else E.bluffPass(game, pid);
  } catch (e) { toast(e.message || "Invalid move"); return; }
  window._bluffGuardKey = bluffGuardKey; window._bluffGuardAt = Date.now();
  if (botMode) botObserveBluff(room.game, game, action, pid, playCards);
  var status = game.status === "finished" ? "finished" : "playing";
  room.game = game; room.status = status; renderRoom();
  if (botMode) { saveBotGame(); scheduleBots(); return; }
  if (pid === me.id) heartbeat(); // a move proves presence (sig-deduped)
  var code = roomCode, ref = db.collection("rooms").doc(code);
  var expected = game.version - 1, applied = false;
  moveSyncPending++;
  // Timeout, same as Thulla moves: moveSyncPending must always clear or
  // pollRoom blocks every later server state and the game diverges.
  withTimeout(db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) return;
      var r = doc.data();
      if (!r.game || r.game.version !== expected) return;
      applied = true;
      tx.update(ref, { game: game, status: status, updatedAt: Date.now() });
    });
  }), 15000, "move-timeout").then(function () {
    if (!applied) {
      // Bug 36: failed move must not arm the guard against a correct retry.
      if (window._bluffGuardKey === bluffGuardKey) { window._bluffGuardKey = ""; window._bluffGuardAt = 0; }
      toast("Move not saved — resyncing"); return resyncRoomFromServer(code);
    }
  }).catch(function () {
    if (window._bluffGuardKey === bluffGuardKey) { window._bluffGuardKey = ""; window._bluffGuardAt = 0; }
    toast("Move not saved — resyncing"); return resyncRoomFromServer(code);
  }).finally(function () {
    moveSyncPending = Math.max(0, moveSyncPending - 1); moveSyncSettledAt = Date.now();
  });
}
function renderGame(game) {
  if (game && game.type === "bluff") { renderBluff(game); return; }
  var sig = gameRenderSig(game);
  if (sig === _renderSig) return;
  _renderSig = sig;
  var bc = $("bluff-controls"); if (bc) bc.classList.add("hidden");
  var myIdx = game.players.findIndex(function (p) { return p.id === me.id; });
  $("opponents").innerHTML = game.players.map(function (p, i) {
    if (p.id === me.id) return "";
    var cls = "opp" + (game.turn === i && game.status === "playing" ? " turn" : "") + (p.out ? " out" : "");
    var label = p.left ? "🚪 Left" : p.out ? "✅ Safe" : esc(p.hand.length) + (p.hand.length === 1 ? " card" : " cards");
    var info = playerInfo(p.id, p);
    var isOn = onlinePlayers.some(function (x) { return x.id === p.id; });
    return '<div class="' + cls + ' clickable-player" data-profile="' + esc(p.id) + '" title="View profile">' + avatarPresenceHtml(info.name, info.photo, isOn, p.id, i + 1) +
      '<div class="nm">' + esc(p.name) + '</div><div class="ct">' + label + "</div></div>";
  }).join("");

  $("event").textContent = game.event || "";
  var shown = game.trick.length ? game.trick : (game.lastTrick || []);
  var led = shown.length ? E.suitOf(shown[0].card) : null;
  var trickEl = $("trick");
  trickEl.className = "trick" + (game.trick.length ? "" : " last");
  trickEl.innerHTML = shown.length ?
    (game.trick.length ? "" : '<div class="trick-label" style="flex-basis:100%">Last trick:</div>') +
    shown.map(function (t, i) {
      var p = game.players.find(function (x) { return x.id === t.pid; });
      var thulla = E.suitOf(t.card) !== led ? "thulla" : "";
      var latest = i === shown.length - 1 ? " latest" : "";
      return '<div class="slot' + latest + '">' + cardHtml(t.card, thulla) + esc(p ? p.name : "") + "</div>";
    }).join("")
    : '<div class="empty">Table is empty — leader plays first</div>';

  var myTurn = game.status === "playing" && game.turn === myIdx;
  var turnPlayer = game.players[game.turn];
  setYourPlayerLabel(myIdx);
  $("turn-banner").textContent = myTurn ? "⭐ Your turn"
    : turnPlayer ? "▶ " + turnPlayer.name : "";

  var meP = game.players[myIdx];
  var legal = myTurn ? E.legalCards(game, me.id) : [];
  ($("hand-count")||{}).textContent = meP ? (meP.out ? "✅ Safe" : meP.hand.length + (meP.hand.length === 1 ? " card" : " cards")) : "";
  $("hand").innerHTML = meP ? meP.hand.map(function (card) {
    var cls = myTurn ? (legal.indexOf(card) !== -1 ? "legal" : "illegal") : "";
    return '<div data-card="' + esc(card) + '">' + cardHtml(card, cls + (card === selectedCard ? " selected" : "")) + "</div>";
  }).join("") : "";
  $("hand").querySelectorAll("[data-card]").forEach(function (el) {
    el.onclick = function () {
      soundSwipe(); submitMove(me.id, el.getAttribute("data-card"));
    };
  });
  var throwBtn = $("throw-card");
  if (throwBtn) {
    throwBtn.classList.add("hidden");
    throwBtn.onclick = function () {
      if (!selectedCard) return;
      var c = selectedCard; selectedCard = null;
      soundSwipe(); submitMove(me.id, c);
    };
  }
  if (meP && meP.out) $("turn-banner").textContent = "✅ You are safe";
  if (spectating) {
    $("turn-banner").textContent = turnPlayer ? "👀 " + turnPlayer.name : "";
    ($("hand-count")||{}).textContent = "";
    $("hand").innerHTML = '<div class="empty">You are spectating this game</div>';
  }
}


