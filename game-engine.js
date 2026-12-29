// Thulla / Bhabhi game engine — pure logic, shared by web + APK.
// Rules (Pakistan variant, confirmed 2026-12-28):
// 3-8 players, 52 cards, A high. Ace of Spades leads first trick, first
// trick always goes to waste. Follow suit if able; cannot follow = thulla,
// trick ends, highest of led suit picks up all trick cards and leads.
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
      // 2-player mode: random 26 cards from the 52 (13 each), nobody knows
      // which cards stayed out. Ace of Spades is always included so the
      // first-trick rule works.
      var rest = deck.filter(function (c) { return c !== "S-A"; }).slice(0, 25);
      deck = shuffledDeck(rng).filter(function (c) { return rest.indexOf(c) !== -1 || c === "S-A"; });
      // deck now holds exactly the chosen 26 in shuffled order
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
      trick: [],           // [{pid, card}]
      lastTrick: [],       // completed trick, shown until next lead
      leader: leader,      // index into players
      turn: leader,        // index into players
      trickNo: 1,
      waste: [],
      finishOrder: [],     // player ids in order they got away
      bhabhi: null,
      event: ps[leader].name + " has the Ace of Spades and starts",
      version: 1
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
      return true;
    }
    return false;
  }

  function checkEnd(state) {
    var active = activePlayers(state);
    if (active.length === 1) {
      state.status = "finished";
      state.bhabhi = active[0].id;
      state.event = active[0].name + " is the Bhabhi!";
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
    var leaderIdx;

    if (kind === "thulla") {
      var picker = state.players[highestIdx];
      picker.hand = sortHand(picker.hand.concat(trickCards));
      leaderIdx = highestIdx;
      state.event = "Thulla! " + picker.name + " picks up " + trickCards.length + " cards";
      // Everyone else with an empty hand gets away.
      state.players.forEach(function (p) { if (p.id !== picker.id) markOut(state, p); });
    } else {
      // first / clean: cards go to waste, highest leads.
      var leaderPlayer = state.players[highestIdx];
      if (kind === "first") {
        leaderIdx = state.leader; // Ace of Spades player leads second trick
        leaderPlayer = state.players[leaderIdx];
        state.event = "First trick discarded. " + leaderPlayer.name + " leads";
      } else {
        leaderIdx = highestIdx;
        state.event = leaderPlayer.name + " played the highest card and leads";
      }
      // Catch: leader with empty hand must draw a waste card and lead it.
      var drew = null;
      if (leaderPlayer.hand.length === 0 && activePlayers(state).length > 1) {
        var pool = state.waste.length ? state.waste : trickCards;
        var pick = Math.floor((rng || Math.random)() * pool.length);
        drew = pool.splice(pick, 1)[0];
        leaderPlayer.hand = [drew];
        state.event = leaderPlayer.name + " cannot leave yet — draws a card and leads";
      }
      state.waste = state.waste.concat(trickCards.filter(function (c) { return c !== drew; }));
      state.players.forEach(function (p) { if (p.id !== leaderPlayer.id) markOut(state, p); });
      if (leaderPlayer.hand.length === 0) markOut(state, leaderPlayer);
    }

    state.lastTrick = state.trick.slice();
    state.trick = [];
    state.trickNo += 1;
    if (checkEnd(state)) return state;
    // Leader may have got away (empty hand, not caught): pass lead onward.
    if (state.players[leaderIdx].out) {
      leaderIdx = nextActiveIndex(state, leaderIdx, []);
    }
    state.leader = leaderIdx;
    state.turn = leaderIdx;
    return state;
  }

  // Apply a move. Mutates and returns state; throws on illegal move.
  function playCard(state, pid, card, rng) {
    var legal = legalCards(state, pid);
    if (legal.indexOf(card) === -1) throw new Error("Illegal move: " + card);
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
    state.event = player.name + " played " + rankOf(card) + " of " + ({S:"Spades",H:"Hearts",D:"Diamonds",C:"Clubs"})[suitOf(card)];
    return state;
  }

  var api = {
    SUITS: SUITS, RANKS: RANKS, suitOf: suitOf, rankOf: rankOf, valueOf: valueOf,
    sortHand: sortHand, startGame: startGame, legalCards: legalCards,
    playCard: playCard, activePlayers: activePlayers, ledSuit: ledSuit
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.ThullaEngine = api;
})(typeof window !== "undefined" ? window : globalThis);
