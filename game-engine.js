// Thulla / Bhabhi game engine — pure logic, shared by web + APK.
// Rules (Pakistan variant, confirmed 2026-12-28):
// 2-8 players, 52 cards (2 players: 26 cards), A high. Ace of Spades leads first
// trick, first trick always goes to waste. Follow suit if able; cannot follow =
// thulla, trick ends, highest of led suit picks up all trick cards and leads.
// Clean trick goes to waste, highest leads. Empty hand = out (safe), except
// last card winning a clean trick draws a waste card and leads it.
// Last player holding cards is the Bhabhi.
(function (global) {
  "use strict";
  var SUITS = ["S", "H", "C", "D"];
  var RANKS = ["A", "K", "Q", "J", "10", "9", "8", "7", "6", "5", "4", "3", "2"];
  var VALUE = { A: 14, K: 13, Q: 12, J: 11, "10": 10, "9": 9, "8": 8, "7": 7, "6": 6, "5": 5, "4": 4, "3": 3, "2": 2 };

  function suitOf(card) { return card.split("-")[0]; }
  function rankOf(card) { return card.split("-")[1]; }
  function valueOf(card) { return VALUE[rankOf(card)]; }
  function sortHand(hand) {
    return hand.slice().sort(function (a, b) {
      var s = SUITS.indexOf(suitOf(a)) - SUITS.indexOf(suitOf(b));
      return s !== 0 ? s : valueOf(b) - valueOf(a);
    });
  }
  function shuffledDeck(rng) {
    var deck = [];
    SUITS.forEach(function (s) { RANKS.forEach(function (r) { deck.push(s + "-" + r); }); });
    rng = rng || Math.random;
    for (var i = deck.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = deck[i]; deck[i] = deck[j]; deck[j] = t;
    }
    return deck;
  }

  // players: [{id, name}] in seating order. Returns fresh game state.
  function startGame(players, rng) {
    if (!players || players.length < 2 || players.length > 8) {
      throw new Error("Thulla needs 2-8 players");
    }
    var deck = shuffledDeck(rng);
    if (players.length === 2) {
      // 26 random cards (13 each), Ace of Spades always included.
      var chosen = ["S-A"].concat(deck.filter(function (c) { return c !== "S-A"; }).slice(0, 25));
      deck = shuffledDeck(rng).filter(function (c) { return chosen.indexOf(c) !== -1; });
    }
    var ps = players.map(function (p) {
      return { id: p.id, name: p.name, hand: [], out: false, finish: 0 };
    });
    deck.forEach(function (card, i) { ps[i % ps.length].hand.push(card); });
    ps.forEach(function (p) { p.hand = sortHand(p.hand); });
    var leader = ps.findIndex(function (p) { return p.hand.indexOf("S-A") !== -1; });
    return {
      status: "playing",
      players: ps,
      trick: [],
      lastTrick: [],
      leader: leader,
      turn: leader,
      trickNo: 1,
      waste: [],
      finishOrder: [],
      bhabhi: null,
      event: ps[leader].name + " has the Ace of Spades and starts",
      // Time-based, so a new game is always "newer" than the previous one.
      version: Date.now()
    };
  }

  function activePlayers(state) {
    return state.players.filter(function (p) { return !p.out; });
  }
  function ledSuit(state) {
    return state.trick.length ? suitOf(state.trick[0].card) : null;
  }
  function legalCards(state, pid) {
    if (state.status !== "playing") return [];
    var idx = state.players.findIndex(function (p) { return p.id === pid; });
    if (idx === -1 || idx !== state.turn) return [];
    var hand = state.players[idx].hand;
    if (state.trickNo === 1 && state.trick.length === 0) return ["S-A"];
    if (state.trick.length === 0) return hand.slice();
    var led = ledSuit(state);
    var follow = hand.filter(function (c) { return suitOf(c) === led; });
    return follow.length ? follow : hand.slice();
  }

  function nextActiveIndex(state, fromIdx, playedIds) {
    var n = state.players.length;
    for (var step = 1; step <= n; step++) {
      var idx = (fromIdx + step) % n;
      var p = state.players[idx];
      if (!p.out && playedIds.indexOf(p.id) === -1) return idx;
    }
    return -1;
  }

  function markOut(state, player) {
    if (!player.out && player.hand.length === 0) {
      player.out = true;
      player.finish = state.finishOrder.length + 1;
      state.finishOrder.push(player.id);
    }
  }

  // Mark players out in the order they played, so medals are fair.
  function markOutInPlayOrder(state, exceptId) {
    state.trick.forEach(function (t) {
      if (t.pid === exceptId) return;
      markOut(state, state.players.find(function (p) { return p.id === t.pid; }));
    });
  }

  function checkEnd(state) {
    var active = activePlayers(state);
    if (active.length === 1) {
      state.status = "finished";
      state.bhabhi = active[0].id;
      var end = active[0].name + " is the Bhabhi!";
      // Keep the "Thulla!" prefix so the last thulla still plays its sound.
      state.event = state.event.indexOf("Thulla!") === 0 ? state.event + " — " + end : end;
      return true;
    }
    return false;
  }

  // Resolve a completed trick. kind: "first" | "clean" | "thulla"
  function resolveTrick(state, kind, rng) {
    var led = ledSuit(state);
    var ledPlays = state.trick.filter(function (t) { return suitOf(t.card) === led; });
    var highest = ledPlays.reduce(function (best, t) {
      return valueOf(t.card) > valueOf(best.card) ? t : best;
    }, ledPlays[0]);
    var highestIdx = state.players.findIndex(function (p) { return p.id === highest.pid; });
    var trickCards = state.trick.map(function (t) { return t.card; });
    var leaderIdx = kind === "first" ? state.leader : highestIdx;
    var leader = state.players[leaderIdx];

    if (kind === "thulla") {
      leader.hand = sortHand(leader.hand.concat(trickCards));
      state.event = "Thulla! " + leader.name + " picks up " + trickCards.length + (trickCards.length === 1 ? " card" : " cards");
      markOutInPlayOrder(state, leader.id);
    } else {
      state.event = kind === "first"
        ? "First trick discarded. " + leader.name + " leads"
        : leader.name + " played the highest card and leads";
      // Catch: leader with empty hand must draw a waste card and lead it.
      var drew = null;
      if (leader.hand.length === 0 && activePlayers(state).length > 1) {
        var pool = state.waste.length ? state.waste : trickCards;
        drew = pool.splice(Math.floor((rng || Math.random)() * pool.length), 1)[0];
        leader.hand = [drew];
        state.event = leader.name + " cannot leave yet — draws a card and leads";
      }
      state.waste = state.waste.concat(trickCards.filter(function (c) { return c !== drew; }));
      markOutInPlayOrder(state, leader.id);
    }

    state.lastTrick = state.trick.slice();
    state.trick = [];
    state.trickNo += 1;
    if (checkEnd(state)) return state;
    if (leader.out) leaderIdx = nextActiveIndex(state, leaderIdx, []);
    state.leader = leaderIdx;
    state.turn = leaderIdx;
    return state;
  }

  // Apply a move. Mutates and returns state; throws on illegal move.
  function playCard(state, pid, card, rng) {
    if (legalCards(state, pid).indexOf(card) === -1) throw new Error("Illegal move: " + card);
    var idx = state.players.findIndex(function (p) { return p.id === pid; });
    var player = state.players[idx];
    if (state.trick.length === 0) state.lastTrick = [];
    player.hand = player.hand.filter(function (c) { return c !== card; });
    state.trick.push({ pid: pid, card: card });
    state.version += 1;

    var activeCount = activePlayers(state).length;
    var isThulla = state.trick.length > 1 && suitOf(card) !== ledSuit(state);

    if (state.trickNo === 1) {
      if (state.trick.length >= activeCount) return resolveTrick(state, "first", rng);
    } else if (isThulla) {
      return resolveTrick(state, "thulla", rng);
    } else if (state.trick.length >= activeCount) {
      return resolveTrick(state, "clean", rng);
    }
    var playedIds = state.trick.map(function (t) { return t.pid; });
    state.turn = nextActiveIndex(state, idx, playedIds);
    state.event = player.name + " played " + rankOf(card) + " of " +
      ({ S: "Spades", H: "Hearts", D: "Diamonds", C: "Clubs" })[suitOf(card)];
    return state;
  }


  /* ---------- Bluff (elimination: play until one player remains) ---------- */
  function startBluff(players, decks, rng) {
    if (typeof decks === "function") { rng = decks; decks = 1; }
    decks = decks === 2 ? 2 : 1;
    if (!players || players.length < 2 || players.length > 8) throw new Error("Bluff needs at least 2 players (max 8)");
    var deck = shuffledDeck(rng);
    if (decks === 2) deck = deck.concat(shuffledDeck(rng));
    var ps = players.map(function (p) { return { id: p.id, name: p.name, hand: [], out: false, finish: 0 }; });
    deck.forEach(function (card, i) { ps[i % ps.length].hand.push(card); });
    ps.forEach(function (p) { p.hand = sortHand(p.hand); });
    return { type: "bluff", decks: decks, status: "playing", players: ps, pile: [], lastPlay: null,
      claimRank: null, claimLeader: null, claimPlayed: [], passes: 0, pendingWin: null, winner: null, bhabhi: null, revealed: null,
      finishOrder: [], trick: [], lastTrick: [], turn: 0, version: Date.now(),
      event: ps[0].name + " starts Bluff — claim a rank and play 1-4 cards face down" };
  }
  function bluffActive(state) { return state.players.filter(function (p) { return !p.out && p.hand.length; }); }
  function bluffNext(state, from) {
    for (var step = 1; step <= state.players.length; step++) {
      var idx = (from + step) % state.players.length;
      if (!state.players[idx].out && state.players[idx].hand.length) return idx;
    }
    return from;
  }
  // Mark a confirmed empty-hand player safe; finish when one remains.
  function bluffMarkSafe(state, player) {
    if (!player || player.out || player.hand.length) return false;
    player.out = true; player.finish = state.finishOrder.length + 1;
    state.finishOrder.push(player.id);
    if (state.pendingWin === player.id) state.pendingWin = null;
    var active = bluffActive(state);
    if (active.length <= 1) {
      var loser = active[0];
      if (loser && state.finishOrder.indexOf(loser.id) === -1) {
        loser.finish = state.finishOrder.length + 1; state.finishOrder.push(loser.id);
      }
      state.status = "finished"; state.winner = state.finishOrder[0] || null;
      state.bhabhi = loser ? loser.id : null; state.pendingWin = null;
      var w = state.players.find(function (p) { return p.id === state.winner; });
      state.event = (w ? w.name : "") + " wins Bluff! 🏆 " + (loser ? loser.name + " is last." : "");
      return true;
    }
    state.event = player.name + " is safe (#" + player.finish + ") ✅ " + active.length + " players remain";
    return false;
  }
  // Next player playing/passing accepts the pending empty hand as safe.
  function bluffConfirmPending(state, actorIdx) {
    if (!state.pendingWin || state.players[actorIdx].id === state.pendingWin) return false;
    var w = state.players.find(function (p) { return p.id === state.pendingWin; });
    state.pendingWin = null;
    if (w && w.hand.length === 0) return bluffMarkSafe(state, w);
    return false;
  }
  function bluffPlay(state, pid, cards, claimRank) {
    var idx = state.players.findIndex(function (p) { return p.id === pid; });
    if (state.status !== "playing" || idx !== state.turn) throw new Error("Not your turn");
    if (!cards || cards.length < 1 || cards.length > 4) throw new Error("Play 1-4 cards");
    if (state.claimRank && claimRank !== state.claimRank) throw new Error("Claim must be " + state.claimRank);
    if (RANKS.indexOf(claimRank) === -1) throw new Error("Choose a claim rank");
    var player = state.players[idx];
    var handCopy = player.hand.slice();
    cards.forEach(function (c) {
      var ci = handCopy.indexOf(c);
      if (ci === -1) throw new Error("Card not in hand");
      handCopy.splice(ci, 1);
    });
    if (bluffConfirmPending(state, idx)) { state.version += 1; return state; }
    player.hand = handCopy;
    state.pile = state.pile.concat(cards);
    state.lastPlay = { pid: pid, cards: cards.slice(), claimRank: claimRank, count: cards.length };
    if (!state.claimRank) { state.claimLeader = pid; state.claimPlayed = [pid]; }
    else {
      if (!Array.isArray(state.claimPlayed)) state.claimPlayed = [];
      if (state.claimPlayed.indexOf(pid) === -1) state.claimPlayed.push(pid);
    }
    state.claimRank = claimRank; state.passes = 0; state.revealed = null;
    state.pendingWin = player.hand.length === 0 ? pid : null;
    state.version += 1;
    state.event = player.name + " played " + cards.length + (cards.length === 1 ? " card" : " cards") + " face down claiming " + claimRank;
    state.turn = bluffNext(state, idx);
    return state;
  }
  function bluffChallenge(state, pid) {
    var idx = state.players.findIndex(function (p) { return p.id === pid; });
    if (state.status !== "playing" || idx !== state.turn) throw new Error("Not your turn");
    if (!state.lastPlay) throw new Error("Nothing to challenge");
    var lp = state.lastPlay;
    var bluffer = state.players.find(function (p) { return p.id === lp.pid; });
    var challenger = state.players[idx];
    var honest = lp.cards.every(function (c) { return rankOf(c) === lp.claimRank; });
    var picker = honest ? challenger : bluffer;
    var pileCount = state.pile.length;
    picker.hand = sortHand(picker.hand.concat(state.pile));
    state.revealed = { pid: lp.pid, name: bluffer.name, cards: lp.cards.slice(),
      claimRank: lp.claimRank, honest: honest, pickerName: picker.name, pileCount: pileCount };
    state.event = (honest ? "Honest! ✅ " : "Bluff caught! 🚨 ") + bluffer.name + " claimed " + lp.claimRank +
      " — shown: " + lp.cards.join(", ") + ". " + picker.name + " picks up " + pileCount + (pileCount === 1 ? " card" : " cards");
    state.pile = []; state.lastPlay = null; state.claimRank = null; state.claimLeader = null; state.claimPlayed = []; state.passes = 0; state.pendingWin = null;
    state.version += 1;
    // Honest empty-hand bluffer is safe; game continues until one remains.
    if (honest && bluffer.hand.length === 0 && bluffMarkSafe(state, bluffer)) return state;
    if (honest && bluffer.hand.length === 0) {
      state.event += " " + bluffer.name + " is safe (#" + bluffer.finish + ") ✅";
    }
    // Turn after show: honest -> thrower plays again; bluff caught -> challenger plays.
    var nextPlayer = honest ? bluffer : challenger;
    state.turn = state.players.findIndex(function (p) { return p.id === nextPlayer.id; });
    if (state.players[state.turn].out || !state.players[state.turn].hand.length) state.turn = bluffNext(state, state.turn);
    return state;
  }
  function bluffPass(state, pid) {
    var idx = state.players.findIndex(function (p) { return p.id === pid; });
    if (state.status !== "playing" || idx !== state.turn) throw new Error("Not your turn");
    if (!state.lastPlay) throw new Error("You must play first");
    if (bluffConfirmPending(state, idx)) { state.version += 1; return state; }
    // Full cycle: everyone played this claim and turn is back to the leader.
    // Leader passing (no Show) discards the pile and the leader leads a new
    // claim/rank himself; turn does NOT move to the last player.
    var activeNow = bluffActive(state);
    var playedAll = Array.isArray(state.claimPlayed) && activeNow.length > 1 &&
      activeNow.every(function (p) { return state.claimPlayed.indexOf(p.id) !== -1; });
    if (state.claimLeader === pid && playedAll && state.lastPlay.pid !== pid) {
      state.pile = []; state.lastPlay = null; state.claimRank = null;
      state.claimLeader = null; state.claimPlayed = []; state.passes = 0;
      state.version += 1;
      state.event = state.players[idx].name + " passed — pile discarded. " + state.players[idx].name + " leads a new claim";
      state.turn = idx;
      return state;
    }
    state.passes += 1; state.version += 1;
    var active = bluffActive(state).length;
    if (state.passes >= Math.max(1, active - 1)) {
      var leaderId = state.lastPlay.pid;
      var leaderP = state.players.find(function (p) { return p.id === leaderId; });
      state.pile = []; state.lastPlay = null; state.claimRank = null; state.claimLeader = null; state.claimPlayed = []; state.passes = 0;
      if (leaderP && leaderP.hand.length === 0) {
        state.pendingWin = null;
        if (bluffMarkSafe(state, leaderP)) return state;
        state.turn = bluffNext(state, state.players.findIndex(function (p) { return p.id === leaderId; }));
        return state;
      }
      state.event = "Everyone passed — pile discarded. " + leaderP.name + " leads";
      state.turn = state.players.findIndex(function (p) { return p.id === leaderId; });
    } else {
      state.event = state.players[idx].name + " passed";
      state.turn = bluffNext(state, idx);
    }
    return state;
  }

  var api = {
    SUITS: SUITS, RANKS: RANKS, suitOf: suitOf, rankOf: rankOf, valueOf: valueOf,
    sortHand: sortHand, startGame: startGame, legalCards: legalCards,
    playCard: playCard, activePlayers: activePlayers, ledSuit: ledSuit, startBluff: startBluff, bluffPlay: bluffPlay, bluffChallenge: bluffChallenge, bluffPass: bluffPass
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.ThullaEngine = api;
})(typeof window !== "undefined" ? window : globalThis);
