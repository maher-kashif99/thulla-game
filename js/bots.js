/* Bot AI, bot games, move submit, result — split from index.html v12.9. Load order matters: see index.html. */
"use strict";
var BOT_NAMES = ["Bot Ali", "Bot Sheru", "Bot Raja", "Bot Munna", "Bot Goga", "Bot Billa", "Bot Chotu"];
window.botLevel = localStorage.getItem("thulla-bot-level") || "medium";
/* ---------- bot AI ----------
   Bots never read another player's hidden cards. They only use their own hand,
   hand sizes and what has already been shown on the table. */
var BOT_SUITS = ["S", "H", "C", "D"];
function botRandom(list) { return list[Math.floor(Math.random() * list.length)]; }
function botMemory(game) {
  if (!game.botMem) game.botMem = { voids: {}, known: {}, thrown: {}, seen: {}, gone: {}, shows: {}, lies: {} };
  return game.botMem;
}

/* Thulla: remember who is void in which suit and who picked up which cards. */
function botObserveThulla(prev, next, pid, card) {
  var mem = botMemory(next), suit = E.suitOf(card);
  mem.known[pid] = (mem.known[pid] || []).filter(function (c) { return c !== card; });
  if (prev.trick.length && suit !== E.suitOf(prev.trick[0].card)) {
    (mem.voids[pid] = mem.voids[pid] || {})[E.suitOf(prev.trick[0].card)] = true;
  }
  // Bug 35: a leader who drew a waste card holds an unknown card, so
  // every remembered void for them is stale — clear it.
  if ((next.event || "").indexOf("cannot leave yet") !== -1) {
    var drawer = next.players[next.turn];
    if (drawer) delete mem.voids[drawer.id];
  }
  if ((next.event || "").indexOf("Thulla!") === 0) {
    var cards = prev.trick.map(function (t) { return t.card; }).concat(card);
    next.players.forEach(function (p) {
      if (p.hand.indexOf(cards[0]) === -1) return;
      mem.known[p.id] = (mem.known[p.id] || []).concat(cards);
      cards.forEach(function (c) { if (mem.voids[p.id]) delete mem.voids[p.id][E.suitOf(c)]; });
    });
  }
  // Bug 35 cleanup: known cards must still be in that player's hand —
  // drop duplicates, cards now in the waste/on the table, and any
  // excess over the player's actual hand size.
  var wasteSet = {}; (next.waste || []).forEach(function (c) { wasteSet[c] = true; });
  var trickSet = {}; (next.trick || []).forEach(function (t) { trickSet[t.card] = true; });
  Object.keys(mem.known).forEach(function (who) {
    var holder = next.players.find(function (p) { return p.id === who; });
    if (!holder || holder.out) { delete mem.known[who]; return; }
    var seenK = {};
    mem.known[who] = mem.known[who].filter(function (c) {
      if (seenK[c] || wasteSet[c] || trickSet[c]) return false;
      seenK[c] = true; return true;
    });
    if (mem.known[who].length > holder.hand.length)
      mem.known[who] = holder.hand.length ? mem.known[who].slice(-holder.hand.length) : [];
  });
}

/* Card-shedding heuristic. voids is null for a bot that does not count voids. */
function botThullaSmart(game, pid, voids) {
  var legal = E.legalCards(game, pid);
  if (legal.length < 2) return legal[0] || null;
  var idx = game.players.findIndex(function (p) { return p.id === pid; });
  var hand = game.players[idx].hand, n = game.players.length;
  var counts = { S: 0, H: 0, C: 0, D: 0 }, used = { S: 0, H: 0, C: 0, D: 0 };
  hand.forEach(function (c) { counts[E.suitOf(c)]++; });
  (game.waste || []).forEach(function (c) { used[E.suitOf(c)]++; });
  var played = game.trick.map(function (t) { return t.pid; });
  var after = [];
  for (var s = 1; s < n; s++) {
    var p = game.players[(idx + s) % n];
    if (!p.out && played.indexOf(p.id) === -1) after.push(p);
  }
  // Chance that somebody still to play cannot follow this suit.
  function danger(suit) {
    if (game.trickNo === 1 || !after.length) return 0;
    if (voids && after.some(function (p) { return (voids[p.id] || {})[suit]; })) return 1;
    var out = 13 - used[suit] - counts[suit];
    game.trick.forEach(function (t) { if (E.suitOf(t.card) === suit) out--; });
    if (out < after.length) return 0.95;
    return Math.min(0.9, after.length * after.length / (out * out) + used[suit] * 0.02);
  }
  var low = legal.slice().sort(function (a, b) { return E.valueOf(a) - E.valueOf(b); });
  if (!game.trick.length) {
    var best = null, bestScore = Infinity;
    low.forEach(function (c) {
      var suit = E.suitOf(c), v = E.valueOf(c), higherOut = 14 - v, d = danger(suit);
      for (var i = 0; i < hand.length; i++) if (E.suitOf(hand[i]) === suit && E.valueOf(hand[i]) > v) higherOut--;
      (game.waste || []).forEach(function (w) { if (E.suitOf(w) === suit && E.valueOf(w) > v) higherOut--; });
      var pickUp = higherOut <= 0 ? 1 : Math.pow(0.5, higherOut);
      // Safe suit: shed a high card. Risky suit: lead low so someone else is highest.
      var score = d * pickUp * 40 + d * 6 - (1 - d) * v * 0.6 + counts[suit] * 0.4;
      if (score < bestScore) { bestScore = score; best = c; }
    });
    return best;
  }
  var led = E.suitOf(game.trick[0].card);
  if (E.suitOf(low[0]) !== led) {
    // Giving a thulla: dump high cards first, especially from short suits.
    return low.slice().sort(function (a, b) {
      return (E.valueOf(b) * 2 - counts[E.suitOf(b)]) - (E.valueOf(a) * 2 - counts[E.suitOf(a)]);
    })[0];
  }
  var top = 0;
  game.trick.forEach(function (t) { if (E.suitOf(t.card) === led) top = Math.max(top, E.valueOf(t.card)); });
  var under = low.filter(function (c) { return E.valueOf(c) < top; });
  if (danger(led) < 0.3) return low[low.length - 1];
  if (under.length) return under[under.length - 1];
  return after.length ? low[0] : low[low.length - 1];
}

function botClone(game) {
  return {
    status: game.status, trickNo: game.trickNo, turn: game.turn, leader: game.leader,
    version: 0, event: "", bhabhi: null, lastTrick: [],
    trick: game.trick.map(function (t) { return { pid: t.pid, card: t.card }; }),
    trickPlayers: (game.trickPlayers || []).slice(),
    waste: (game.waste || []).slice(), finishOrder: (game.finishOrder || []).slice(),
    players: game.players.map(function (p) {
      return { id: p.id, name: p.name, out: p.out, finish: p.finish, hand: p.hand.slice() };
    })
  };
}

/* Deal the unseen cards to opponents in a way that matches everything observed. */
function botSampleWorld(game, pid) {
  var mem = game.botMem || { voids: {}, known: {} }, seen = {};
  function see(c) { seen[c] = true; }
  game.players.forEach(function (p) { if (p.id === pid) p.hand.forEach(see); });
  (game.waste || []).forEach(see);
  game.trick.forEach(function (t) { see(t.card); });
  var world = botClone(game), need = [];
  world.players.forEach(function (p, i) {
    if (p.id === pid) return;
    var size = game.players[i].hand.length;
    p.hand = (mem.known[p.id] || []).filter(function (c) { return !seen[c]; }).slice(0, size);
    p.hand.forEach(see);
    need.push({ p: p, size: size, voids: mem.voids[p.id] || {} });
  });
  var pool = [];
  BOT_SUITS.forEach(function (s) {
    E.RANKS.forEach(function (r) { if (!seen[s + "-" + r]) pool.push(s + "-" + r); });
  });
  for (var i = pool.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1)), t = pool[i]; pool[i] = pool[j]; pool[j] = t;
  }
  // Most restricted players are dealt first.
  need.sort(function (a, b) { return Object.keys(b.voids).length - Object.keys(a.voids).length; });
  need.forEach(function (q) {
    for (var k = 0; k < pool.length && q.p.hand.length < q.size; k++) {
      if (!q.voids[E.suitOf(pool[k])]) { q.p.hand.push(pool[k]); pool.splice(k, 1); k--; }
    }
  });
  need.forEach(function (q) { while (q.p.hand.length < q.size && pool.length) q.p.hand.push(pool.pop()); });
  return world;
}

/* Play a sampled world to the end. Returns a penalty: 0 is best, 1 is
   Bhabhi, or null if the slice deadline passed (partial sample dropped
   so it cannot bias the averages). */
function botRollout(world, pid, card, deadline) {
  var me0 = world.players.find(function (p) { return p.id === pid; });
  var voids = {}, move = card, actor = pid;
  for (var step = 0; step < 300; step++) {
    if (deadline && step % 24 === 23 && Date.now() >= deadline) return null;
    var led = world.trick.length ? E.suitOf(world.trick[0].card) : null;
    if (led && E.suitOf(move) !== led) (voids[actor] = voids[actor] || {})[led] = true;
    var size = world.trick.length;
    E.playCard(world, actor, move);
    if (world.event.indexOf("Thulla!") === 0 && size) {
      // The collector now holds this suit again.
      var who = world.players[world.turn];
      if (who && voids[who.id]) delete voids[who.id][led];
    }
    world.event = "";
    if (me0.out) return 0.03 * me0.finish;
    if (world.status !== "playing") return world.bhabhi === pid ? 1 : 0;
    actor = world.players[world.turn].id;
    if (Math.random() < 0.05) move = botRandom(E.legalCards(world, actor));
    else move = botThullaSmart(world, actor, voids);
  }
  return Math.min(0.9, 0.3 + me0.hand.length / 40);
}

/* Hard: simulate many possible deals and keep the card that loses least
   often. Bug 31: this used to run ~150ms in one synchronous block,
   freezing the UI (taps/animations) on every hard-bot turn. The work
   is now a resumable state machine: step() runs one short slice
   (~12ms) and the caller yields with setTimeout between slices, so
   the same total thinking happens without ever blocking the UI. */
function botThullaHardState(game, pid) {
  var legal = E.legalCards(game, pid);
  var base = legal.length > 1 ? botThullaSmart(game, pid, (game.botMem || {}).voids || {}) : legal[0];
  return {
    game: game, pid: pid, legal: legal, base: base,
    totals: legal.map(function (c) { return c === base ? -0.5 : 0; }),
    counts: legal.map(function () { return 0; }),
    sample: 0, cardIdx: 0, world: null,
    endAt: Date.now() + (window.botThinkMs || 140)
  };
}
function botThullaHardStep(st, sliceMs) {
  if (st.legal.length < 2) return true;
  var sliceEnd = Date.now() + (sliceMs || 12);
  while (st.sample < 160 && Date.now() < st.endAt) {
    if (!st.world) { st.world = botSampleWorld(st.game, st.pid); st.cardIdx = 0; }
    while (st.cardIdx < st.legal.length) {
      if (Date.now() >= sliceEnd) return false; // yield to the UI
      var r = botRollout(botClone(st.world), st.pid, st.legal[st.cardIdx],
        Math.min(sliceEnd + 4, st.endAt + 4));
      if (r === null) return false; // slice over mid-rollout; retry this card next slice
      st.totals[st.cardIdx] += r; st.counts[st.cardIdx]++; st.cardIdx++;
    }
    st.world = null; st.sample++;
    if (Date.now() >= sliceEnd) return false;
  }
  return true;
}
function botThullaHardResult(st) {
  if (st.legal.length < 2) return st.legal[0] || null;
  var avgs = st.totals.map(function (t, i) { return st.counts[i] ? t / st.counts[i] : (st.legal[i] === st.base ? -0.5 : 0.5); });
  return st.legal[avgs.indexOf(Math.min.apply(null, avgs))];
}
function botThullaHard(game, pid) {
  // Synchronous fallback (tests / non-UI callers): same slices, no yield,
  // but a smaller total budget so it can never block for ~150ms.
  var st = botThullaHardState(game, pid);
  st.endAt = Date.now() + Math.min(window.botThinkMs || 140, 60);
  while (!botThullaHardStep(st, 60)) { /* bounded by endAt */ }
  return botThullaHardResult(st);
}

function botChoose(game, pid) {
  var legal = E.legalCards(game, pid);
  if (!legal.length) return null;
  var level = window.botLevel || "medium";
  if (level === "hard") return botThullaHard(game, pid);
  if (level === "easy") return Math.random() < 0.45 ? botRandom(legal) : botThullaSmart(game, pid, null);
  return Math.random() < 0.08 ? botRandom(legal) : botThullaSmart(game, pid, null);
}
/* Async choose for the live bot scheduler: hard thinking is chunked
   across setTimeout slices so the UI stays responsive. cb(card) may
   be called with null if the game moved on while thinking. */
function botChooseAsync(game, pid, cb) {
  if ((window.botLevel || "medium") !== "hard" || !game || game.type === "bluff") {
    cb(botChoose(game, pid)); return;
  }
  var st = botThullaHardState(game, pid);
  if (st.legal.length < 2) { cb(st.legal[0] || null); return; }
  (function slice() {
    var done;
    try { done = botThullaHardStep(st, 10); } catch (e) { cb(st.base); return; }
    if (done) cb(botThullaHardResult(st));
    else setTimeout(slice, 0);
  })();
}

/* Bluff: remember own thrown cards, shown cards and each player's record. */
function botObserveBluff(prev, next, action, pid, cards) {
  var mem = botMemory(next);
  function add(map, who, rank, n) {
    var m = map[who] = map[who] || {};
    m[rank] = Math.min(4 * (next.decks || 1), (m[rank] || 0) + n);
  }
  var added = action === "play" ? cards.length : 0;
  if (action !== "challenge" && prev.pile.length && next.pile.length < prev.pile.length + added) {
    // Pile was discarded: each player knows its own cards are out of the game.
    Object.keys(mem.thrown).forEach(function (who) {
      mem.thrown[who].forEach(function (c) { add(mem.gone, who, E.rankOf(c), 1); });
    });
    mem.thrown = {};
  }
  if (action === "play") {
    mem.thrown[pid] = (mem.thrown[pid] || []).concat(cards);
    // Bug 35: seen cards are only stale in total, not per rank — the
    // old code subtracted the full play size from EVERY rank, wiping
    // correct memory (K:2,Q:1 -> K:1,Q:0 after one card). Now cap the
    // total known cards at the player's remaining hand size, trimming
    // the largest rank counts first, and cap each rank at the number
    // of copies that exist.
    var holder = next.players.find(function (p) { return p.id === pid; });
    var handSize = holder ? holder.hand.length : 0;
    var copies = 4 * (next.decks || 1);
    Object.keys(mem.seen).forEach(function (viewer) {
      var m = mem.seen[viewer][pid] || {};
      Object.keys(m).forEach(function (r) {
        m[r] = Math.min(m[r], copies);
        if (m[r] <= 0) delete m[r];
      });
      var totalSeen = Object.keys(m).reduce(function (s, r) { return s + m[r]; }, 0);
      while (totalSeen > handSize) {
        var biggest = Object.keys(m).sort(function (a, b) { return m[b] - m[a]; })[0];
        if (!biggest) break;
        m[biggest]--; totalSeen--;
        if (m[biggest] <= 0) delete m[biggest];
      }
    });
  } else if (action === "challenge" && prev.lastPlay && next.revealed) {
    var lp = prev.lastPlay, rev = next.revealed;
    var picker = rev.honest ? pid : lp.pid;
    mem.shows[lp.pid] = (mem.shows[lp.pid] || 0) + 1;
    if (!rev.honest) mem.lies[lp.pid] = (mem.lies[lp.pid] || 0) + 1;
    next.players.forEach(function (v) {
      if (v.id === picker) return;
      var mine = (mem.thrown[v.id] || []).slice();
      if (v.id !== lp.pid) mine = mine.concat(lp.cards);
      else mine = mine.length ? mine : lp.cards.slice();
      var seen = mem.seen[v.id] = mem.seen[v.id] || {};
      seen[picker] = seen[picker] || {};
      // Cap at the copies that exist: re-picked-up cards must not be
      // counted twice and push accounted copies past the deck (bug 35).
      mine.forEach(function (c) { var r = E.rankOf(c);
        seen[picker][r] = Math.min(4 * (next.decks || 1), (seen[picker][r] || 0) + 1); });
    });
    mem.thrown = {};
  }
}

/* How many copies of a rank this bot can account for, outside the claimer's hand. */
function botAccounted(game, pid, rank, claimer) {
  var me0 = game.players.find(function (p) { return p.id === pid; });
  var mem = game.botMem || {};
  function isRank(c) { return E.rankOf(c) === rank; }
  var n = me0.hand.filter(isRank).length;
  if (window.botLevel !== "hard") return n;
  n += ((mem.thrown || {})[pid] || []).filter(isRank).length;
  n += ((mem.gone || {})[pid] || {})[rank] || 0;
  var seen = (mem.seen || {})[pid] || {};
  Object.keys(seen).forEach(function (who) { if (who !== claimer) n += seen[who][rank] || 0; });
  // Never account for more copies than exist in the deck(s) (bug 35).
  return Math.min(n, 4 * (game.decks || 1));
}

/* Estimated chance that the last claim was a lie. */
function botLieChance(game, pid) {
  var lp = game.lastPlay, total = 4 * (game.decks || 1);
  var left = total - botAccounted(game, pid, lp.claimRank, lp.pid);
  if (lp.count > left) return 1;
  var me0 = game.players.find(function (p) { return p.id === pid; });
  var claimer = game.players.find(function (p) { return p.id === lp.pid; });
  var share = Math.min(1, (claimer.hand.length + lp.count) / Math.max(1, 52 * (game.decks || 1) - me0.hand.length));
  var has = 0, term = Math.pow(1 - share, left);
  for (var k = 0; k <= left; k++) {
    if (k >= lp.count) has += term;
    term = share >= 1 ? (k + 1 === left ? 1 : 0) : term * (left - k) / (k + 1) * share / (1 - share);
  }
  var mem = game.botMem || {}, bluffRate = 0.35;
  if (window.botLevel === "hard") {
    bluffRate = (((mem.lies || {})[lp.pid] || 0) + 0.5) / (((mem.shows || {})[lp.pid] || 0) + 1.4);
  }
  var lie = bluffRate * [1, 0.8, 0.6, 0.45][lp.count - 1];
  return lie / (lie + (1 - bluffRate) * has);
}

function botBluffChoose(game, pid) {
  var p = game.players.find(function (x) { return x.id === pid; });
  var hand = p.hand.slice(), level = window.botLevel || "medium";
  if (!hand.length) return game.lastPlay ? { action: "pass" } : { action: "challenge" };
  var total = 4 * (game.decks || 1);
  var pending = !!(game.pendingWin && game.pendingWin !== pid);
  var claim = pending ? null : game.claimRank;
  var byRank = {};
  hand.forEach(function (c) { (byRank[E.rankOf(c)] = byRank[E.rankOf(c)] || []).push(c); });
  var matching = claim ? (byRank[claim] || []) : [];

  if (game.lastPlay && game.lastPlay.pid !== pid) {
    var others = game.players.filter(function (x) { return x.id !== pid && !x.out && x.hand.length; });
    // Accepting the pending empty hand would leave this bot as the loser.
    if (pending && !others.length) return { action: "challenge" };
    if (level === "easy") {
      if (Math.random() < 0.12) return { action: "challenge" };
    } else {
      var chance = botLieChance(game, pid);
      var limit = 0.68;
      if (level === "hard") {
        // Careful by default, quicker to challenge a player who keeps getting caught.
        var mem = game.botMem || {}, who = game.lastPlay.pid;
        var caught = ((mem.lies || {})[who] || 0) / Math.max(3, (mem.shows || {})[who] || 0);
        limit = 0.93 - caught * 0.35;
      }
      if (pending) limit = 0.3;
      if (chance >= 1 || chance + (Math.random() - 0.5) * 0.12 > limit) return { action: "challenge" };
    }
  }

  // Bug 30: already threw in this claim (or turn is back to the last
  // thrower) — Challenge was decided above, so Pass. The engine rejects
  // a second throw into the same claim.
  if (claim && game.lastPlay &&
      (game.lastPlay.pid === pid || (game.claimPlayed || []).indexOf(pid) !== -1 ||
       (game.claimPlays || []).some(function (pl) { return pl.pid === pid; })))
    return { action: "pass" };

  var ranks = Object.keys(byRank).sort(function (a, b) { return byRank[b].length - byRank[a].length; });
  // Cards that are least useful to keep: smallest rank groups first.
  function junk(exclude, n) {
    var out = [];
    for (var i = ranks.length - 1; i >= 0 && out.length < n; i--) {
      if (ranks[i] !== exclude) out = out.concat(byRank[ranks[i]].slice(0, n - out.length));
    }
    return out.length ? out : hand.slice(0, 1);
  }
  function play(cards, rank) { return { action: "play", cards: cards.slice(0, 4), claim: rank }; }

  if (level === "easy") {
    var easyRank = claim || botRandom(ranks);
    if (byRank[easyRank] && Math.random() < 0.55) return play(byRank[easyRank].slice(0, 1 + Math.floor(Math.random() * 2)), easyRank);
    if (claim && Math.random() < 0.3) return { action: "pass" };
    return play(junk(null, 1 + Math.floor(Math.random() * 3)), easyRank);
  }

  if (!claim) {
    // Leading: go out honestly if possible, otherwise open with the biggest group.
    var lead = ranks[0];
    if (ranks.length === 1) return play(byRank[lead], lead);
    var cards = byRank[lead].slice(0, 4);
    if (cards.length < 4 && hand.length > cards.length + 1 && level === "medium" && Math.random() < 0.15) cards = cards.concat(junk(lead, 1));
    return play(cards, lead);
  }
  if (matching.length) return play(matching, claim);

  var last = game.lastPlay;
  var room0 = total - botAccounted(game, pid, claim, null);
  var bluffChance = 0.4;
  if (room0 <= 0) bluffChance = 0;
  if (hand.length === 1) bluffChance = 0.15;
  if (game.pile.length >= 12) bluffChance *= 0.5;
  if (last && Math.random() >= bluffChance) return { action: "pass" };
  return play(junk(claim, room0 >= 2 && hand.length > 5 && Math.random() < 0.25 ? 2 : 1), claim);
}

function saveBotGame() {
  if (!botMode || !room || !room.game || room.game.status !== "playing") return;
  try { localStorage.setItem("thulla-bot-save", JSON.stringify({
    at: Date.now(), meId: me.id, botCount: botCount,
    botGameType: window.botGameType, botLevel: window.botLevel,
    botBluffDecks: window.botBluffDecks, room: room })); } catch (e) {}
}
function startBotGame() {
  if (typeof busy !== "undefined" && (busy.join || busy.create)) { toast("Please wait…"); return; }
  stopVoice(); // voice is for real rooms only, never bot games
  botMode = true;
  var players = [{ id: me.id, name: me.name || "You", username: me.username, photo: me.photo || "" }];
  botCount = Math.max(1, Math.min(7, botCount || 1));
  for (var i = 0; i < botCount; i++) {
    players.push({ id: "bot" + (i + 1), name: BOT_NAMES[i], username: "", photo: "" });
  }
  roomCode = "BOTS";
  var botGameType = window.botGameType === "bluff" ? "bluff" : "thulla";
  room = { status: "playing", hostId: me.id, hostName: me.name, gameType: botGameType,
           players: players, game: botGameType === "bluff" ? E.startBluff(players.slice(0, 8), window.botBluffDecks === 2 ? 2 : 1) : E.startGame(players) };
  prevGameSnap = null;
  renderRoom(); saveBotGame();
  scheduleBots();
}
function scheduleBots() {
  if (!botMode || !room || !room.game || room.game.status !== "playing") return;
  var turnPlayer = room.game.players[room.game.turn];
  if (!turnPlayer || turnPlayer.id === me.id) return;
  clearTimeout(botTimer);
  botTimer = setTimeout(function () {
    if (!botMode || !room || !room.game || room.game.status !== "playing") return;
    var tp = room.game.players[room.game.turn];
    if (!tp || tp.id === me.id) return;
    var watchdog = function () {
      setTimeout(function () {
        if (botMode && room && room.game && room.game.status === "playing") {
          var tp2 = room.game.players[room.game.turn];
          if (tp2 && tp2.id === tp.id) {
            /* Cap retries per exact turn: a deterministically failing
               bot move used to loop watchdog->schedule->fail every 2.5s
               forever (CPU + toast spam). A new version/turn resets. */
            var wkey = room.game.version + ":" + room.game.turn + ":" + tp.id;
            if (window._botWatchKey !== wkey) { window._botWatchKey = wkey; window._botWatchCount = 0; }
            if (++window._botWatchCount > 6) return;
            scheduleBots();
          }
        }
      }, 2500);
    };
    try {
      if (room.game.type === "bluff") { var mv = botBluffChoose(room.game, tp.id); submitBluff(mv.action, tp.id, mv.cards, mv.claim); }
      else {
        // Hard bots think in yielded slices (bug 31); only submit if
        // the game is still exactly where the thinking started.
        var thinkVersion = room.game.version, thinkGame = room.game;
        botChooseAsync(thinkGame, tp.id, function (card) {
          try {
            if (botMode && room && room.game === thinkGame && room.game.version === thinkVersion &&
                room.game.status === "playing" && room.game.players[room.game.turn] &&
                room.game.players[room.game.turn].id === tp.id && card)
              submitMove(tp.id, card);
          } catch (e3) {
            try { var lg = E.legalCards(room.game, tp.id); if (lg.length) submitMove(tp.id, lg[0]); } catch (e4) {}
          }
          watchdog();
        });
        return;
      }
    } catch (e) {
      // Fallback legal move: a deterministic bot error must not freeze the
      // game in a 2.5s watchdog loop forever.
      try {
        if (room.game.type === "bluff") {
          var bg = room.game, bp = bg.players[bg.turn];
          if (bg.lastPlay && bg.lastPlay.pid !== tp.id) submitBluff("pass", tp.id);
          else if (bp && bp.hand.length) submitBluff("play", tp.id, [bp.hand[0]], E.rankOf(bp.hand[0]));
        } else {
          var legal0 = E.legalCards(room.game, tp.id);
          if (legal0.length) submitMove(tp.id, legal0[0]);
        }
      } catch (e2) {}
    }
    // Watchdog: if the bot move did not land, try again instead of stalling forever.
    watchdog();
  }, Math.max(350, thullaLockUntil - Date.now() + 150));
}

function submitMove(pid, card) {
  if (spectating) return;
  if (Date.now() < thullaLockUntil && pid === me.id) {
    toast("😂 Thulla! Wait for the sound to finish…"); return;
  }
  if (!room || !room.game || !card) return;
  // Guard key includes game version: a new turn/version is a new move and
  // must never be dropped; only an exact double-tap of the same move is.
  var guardKey = (botMode ? "bots" : (roomCode||"")) + ":" + room.game.version + ":" + pid + ":" + card;
  if (window._moveGuardKey === guardKey && Date.now() - (window._moveGuardAt||0) < 1000) return;
  var game = JSON.parse(JSON.stringify(room.game));
  try { E.playCard(game, pid, card); }
  catch (e) {
    var tp0 = room.game.players[room.game.turn];
    toast(tp0 && tp0.id !== pid ? "Wait for your turn" : "You must follow the suit if you have it");
    return; // invalid attempt must not arm the guard against a valid retry
  }
  window._moveGuardKey = guardKey; window._moveGuardAt = Date.now();
  if (botMode) botObserveThulla(room.game, game, pid, card);
  var status = game.status === "finished" ? "finished" : "playing";
  if ((game.event || "").indexOf("Thulla!") === 0) {
    game.thullaAt = Date.now();
    var victim = game.players[game.turn] ? game.players[game.turn].id : null;
    game.consecutiveThulla = (room.game && room.game.thullaVictim === victim) ? ((room.game.consecutiveThulla || 1) + 1) : 1;
    game.thullaVictim = victim;
  } else if (room.game && game.trick.length === 0 && room.game.trick.length > 0) {
    // A clean/first trick resolved: the thulla streak is broken, so a later
    // thulla on the same player is not "consecutive" any more.
    game.consecutiveThulla = 0; game.thullaVictim = null;
  } else if (room.game) { game.consecutiveThulla = room.game.consecutiveThulla || 0; game.thullaVictim = room.game.thullaVictim || null; }
  // Optimistic local render, then sync. Transaction guards against stale state.
  room.game = game; room.status = status; renderRoom();
  if (botMode) { saveBotGame(); scheduleBots(); return; }
  if (pid === me.id) heartbeat(); // a move proves presence (sig-deduped)
  var moveRoomCode = roomCode;
  var ref = db.collection("rooms").doc(moveRoomCode);
  var expectedVersion = game.version - 1;
  var moveApplied = false;
  moveSyncPending++;
  /* Timeout: a transaction that never settles left moveSyncPending > 0
     forever, and pollRoom's guard then blocked every server state —
     the local game stayed diverged until reload. */
  withTimeout(db.runTransaction(function (tx) {
    return tx.get(ref).then(function (doc) {
      if (!doc.exists) return;
      var r = doc.data();
      if (!r.game || r.game.version !== expectedVersion) return; // someone moved first
      moveApplied = true;
      tx.update(ref, { game: game, status: status, updatedAt: Date.now() });
    });
  }), 15000, "move-timeout").then(function () {
    if (!moveApplied) {
      // Bug 36: a failed move must not leave the double-tap guard armed
      // against the correct retry for a full second.
      if (window._moveGuardKey === guardKey) { window._moveGuardKey = ""; window._moveGuardAt = 0; }
      toast("Move not saved — resyncing");
      return resyncRoomFromServer(moveRoomCode);
    }
  }).catch(function () {
    if (window._moveGuardKey === guardKey) { window._moveGuardKey = ""; window._moveGuardAt = 0; }
    toast("Move not saved — resyncing");
    return resyncRoomFromServer(moveRoomCode);
  }).finally(function () {
    moveSyncPending = Math.max(0, moveSyncPending - 1); moveSyncSettledAt = Date.now();
  });
}


var turnWatch = { key: "", since: 0 };
setInterval(function () {
  var banner = $("away-timer");
  if (!room || room.status !== "playing" || !room.game || spectating || botMode) {
    if (banner) banner.classList.add("hidden"); return;
  }
  var g = room.game;
  if (g.status !== "playing") { if (banner) banner.classList.add("hidden"); return; }
  var turnPlayer = g.players[g.turn];
  if (!turnPlayer) { if (banner) banner.classList.add("hidden"); return; }
  var inRoom = (room.players || []).some(function (p) { return p.id === turnPlayer.id; });
  var dir = (window.playersDir || {})[turnPlayer.id];
  var offline = !dir || (serverNow() - tsMs(dir.onlineAt) > ONLINE_WINDOW_MS);
  // Presence alone must never end a live game: iPad Safari heartbeat can
  // lag/throttle (or pagehide marks offline) while the player is actively
  // playing and voice-connected. Recent room activity (a move/chat just
  // happened) or a connected voice peer proves they are present.
  var _age = Date.now() - (room.updatedAt || room.createdAt || 0);
  var recentActivity = _age >= 0 && _age < 60000; // future updatedAt is not activity
  var voiceAlive = !!(voicePeers[turnPlayer.id] && voicePeers[turnPlayer.id].pc &&
    voicePeers[turnPlayer.id].pc.connectionState === "connected");
  var away = (!inRoom || offline) && !recentActivity && !voiceAlive;
  if (!away || turnPlayer.id === me.id) {
    turnWatch = { key: "", since: 0 };
    if (banner) banner.classList.add("hidden");
    return;
  }
  var key = roomCode + ":" + g.version + ":" + g.turn;
  if (turnWatch.key !== key) turnWatch = { key: key, since: Date.now() };
  // Removing a player in a 2-player game ends it and makes the other
  // Bhabhi, so that case gets a much longer grace than 3+ players.
  var activeCount = g.players.filter(function (p) { return !p.out; }).length;
  var awayLimit = activeCount <= 2 ? 90 : 35;
  var left = Math.max(0, awayLimit - Math.floor((Date.now() - turnWatch.since) / 1000));
  if (banner) {
    banner.classList.remove("hidden");
    banner.textContent = "⏳ " + turnPlayer.name + " is away — will be removed in " + left + "s (no bot will play)";
  }
  // Away/disconnected turn player is REMOVED (cards gone, turn skips to
  // next present player) — a bot never plays anyone's turns. One present
  // human runs the removal; if ALL are inactive, cleanupStaleRoom ends it.
  if (left <= 0) {
    if (Date.now() < thullaLockUntil) return; // retry next tick, keep turnWatch
    var present = (room.players || []).map(function (p) { return p.id; })
      .filter(function (id) {
        if (id === turnPlayer.id) return false;
        if (id === me.id) return true;
        var info = (window.playersDir || {})[id];
        return info && isFreshOnline(info.onlineAt);
      }).sort();
    if (!present.length || present[0] !== me.id) return; // one deterministic bot player
    turnWatch = { key: "", since: 0 };
    if (banner) banner.classList.add("hidden");
    // Toast only on a real removal: the transaction can no-op (recent
    // chat / version moved), and announcing a removal that never
    // happened repeated every away cycle.
    var _awayName = turnPlayer.name;
    removePlayerFromRoom(roomCode, turnPlayer.id, g.version).then(function (removed) {
      if (removed) toast("🚪 " + _awayName + " was away — removed, game continues");
    });
  }
}, 1000);
function renderResult(game) {
  if (game && game.type === "bluff") {
    var order = (game.finishOrder && game.finishOrder.length) ? game.finishOrder : game.players.map(function (p) { return p.id; });
    $("result-list").innerHTML = order.map(function (pid, i) {
      var p = game.players.find(function (x) { return x.id === pid; });
      // The loser is game.bhabhi; players who quit are listed after him.
      var last = pid === game.bhabhi;
      var quit = !!(p && p.left && !p.finish);
      var medal = last ? "😄" : quit ? "🚪" : (["🥇", "🥈", "🥉"][i] || "✅");
      var label = last ? (p && p.left ? "LEFT — LAST" : "LAST") : quit ? "Left" : (i === 0 ? "BLUFF WINNER 🏆" : "Safe #" + (i + 1));
      return '<div class="result-line clickable-player" data-profile="' + esc(pid) + '" title="View profile"><span>' + medal + " " + esc(p ? p.name : "") +
        '</span><span style="color:#ffd54d;font-weight:800">' + label + "</span></div>";
    }).join("");
    recordBotResult(game);
    if (typeof stopGameSounds === "function") stopGameSounds();
    $("play-again").classList.toggle("hidden", spectating || !isHost());
    $("result-wait").classList.toggle("hidden", isHost() && !spectating);
    return;
  }
  var rows = game.finishOrder.map(function (pid, i) {
    var p = game.players.find(function (x) { return x.id === pid; });
    if (pid === game.bhabhi) {
      return '<div class="result-line clickable-player" data-profile="' + esc(pid) + '" title="View profile"><span>😄 ' + esc(p ? p.name : "") +
        '</span><span style="color:#ffd54d;font-weight:800">BHABHI</span></div>';
    }
    if (p && p.left && !p.finish) {
      return '<div class="result-line clickable-player" data-profile="' + esc(pid) + '" title="View profile"><span>🚪 ' + esc(p.name) + '</span><span>Left</span></div>';
    }
    var medal = ["🥇", "🥈", "🥉"][i] || "✅";
    return '<div class="result-line clickable-player" data-profile="' + esc(pid) + '" title="View profile"><span>' + medal + " " + esc(p ? p.name : "") +
      '</span><span>Safe</span></div>';
  });
  if (game.finishOrder.indexOf(game.bhabhi) === -1) {
    var b = game.players.find(function (p) { return p.id === game.bhabhi; });
    var bLeft = b && b.left;
    rows.push('<div class="result-line clickable-player" data-profile="' + esc(game.bhabhi) + '" title="View profile"><span>' + (bLeft ? "🚪 " : "😄 ") + esc(b ? b.name : "") +
      '</span><span style="color:#ffd54d;font-weight:800">' + (bLeft ? "LEFT — LAST" : "BHABHI") + '</span></div>');
  }
  (game.leftOrder || []).slice().reverse().forEach(function (pid) {
    if (pid === game.bhabhi || game.finishOrder.indexOf(pid) !== -1) return;
    var lp = game.players.find(function (p) { return p.id === pid; });
    if (lp && !lp.finish) rows.push('<div class="result-line clickable-player" data-profile="' + esc(pid) + '" title="View profile"><span>🚪 ' + esc(lp.name) + '</span><span>Left</span></div>');
  });
  $("result-list").innerHTML = rows.join("");
  recordBotResult(game);
  if (typeof stopGameSounds === "function" && Date.now() - (window._finishedThullaAt || 0) > 1600) stopGameSounds();
  $("play-again").classList.toggle("hidden", spectating || !isHost());
  $("result-wait").classList.toggle("hidden", !spectating && isHost());
}


