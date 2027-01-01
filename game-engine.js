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
    if (new Set(players.map(function (p) { return p && p.id; })).size !== players.length)
      throw new Error("Duplicate player ids");
    var deck = shuffledDeck(rng);
    if (players.length === 2) {
      // 26 random cards (13 each), Ace of Spades always included.
      var chosen = ["S-A"].concat(deck.filter(function (c) { return c !== "S-A"; }).slice(0, 25));
      deck = shuffledDeck(rng).filter(function (c) { return chosen.indexOf(c) !== -1; });
    }
    var ps = players.map(function (p) {
      return { id: p.id, name: p.name, hand: [], out: false, finish: 0 };
    });
    // Fair deal: rotate the dealing offset so the extra card(s) when
    // 52 does not divide evenly do not always go to the first seats.
    // (Ace-of-Spades leader rule below is unchanged.)
    var dealOffset = Math.floor((rng || Math.random)() * ps.length) % ps.length;
    deck.forEach(function (card, i) { ps[(i + dealOffset) % ps.length].hand.push(card); });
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
    if (state.trickNo === 1 && state.trick.length === 0) return hand.indexOf("S-A") !== -1 ? ["S-A"] : [];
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
    if (!state.players[leaderIdx] || state.players[leaderIdx].out) leaderIdx = highestIdx;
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
      if (!leader.out && leader.hand.length === 0 && activePlayers(state).length > 1) {
        var pool = state.waste.length ? state.waste : trickCards;
        drew = pool.splice(Math.floor((rng || Math.random)() * pool.length), 1)[0];
        leader.hand = [drew];
        state.event = leader.name + " cannot leave yet — draws a card and leads";
      }
      state.waste = state.waste.concat(trickCards.filter(function (c) { return c !== drew; }));
      markOutInPlayOrder(state, leader.id);
    }

    state.lastTrick = state.trick.slice();
    state.trick = []; state.trickPlayers = [];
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
    if (state.trick.length === 0) {
      state.lastTrick = [];
      state.trickPlayers = activePlayers(state).map(function (p) { return p.id; });
    }
    if (state.trick.some(function (t) { return t.pid === pid; })) throw new Error("Already played in this trick");
    var cardIdx = player.hand.indexOf(card);
    if (cardIdx === -1) throw new Error("Card not in hand: " + card);
    player.hand.splice(cardIdx, 1);
    state.trick.push({ pid: pid, card: card });
    state.version += 1;

    var participants = (state.trickPlayers && state.trickPlayers.length) ? state.trickPlayers : activePlayers(state).map(function (p) { return p.id; });
    var trickDone = state.trick.length >= participants.length && participants.every(function (id) { return state.trick.some(function (t) { return t.pid === id; }); });
    var isThulla = state.trick.length > 1 && suitOf(card) !== ledSuit(state);

    if (state.trickNo === 1) {
      if (trickDone) return resolveTrick(state, "first", rng);
    } else if (isThulla) {
      return resolveTrick(state, "thulla", rng);
    } else if (trickDone) {
      return resolveTrick(state, "clean", rng);
    }
    var playedIds = state.trick.map(function (t) { return t.pid; });
    state.turn = nextActiveIndex(state, idx, playedIds);
    state.event = player.name + " played " + rankOf(card) + " of " +
      ({ S: "Spades", H: "Hearts", D: "Diamonds", C: "Clubs" })[suitOf(card)];
    return state;
  }



  // Clear a Bluff claim. The pile itself is discarded unless keepPile
  // (leave handling preserves other players' committed cards).
  function clearBluffClaim(state, keepPile) {
    if (!keepPile) state.pile = [];
    state.lastPlay = null; state.claimRank = null; state.claimLeader = null;
    state.claimPlayed = []; state.claimPlays = []; state.passes = 0; state.passedBy = [];
  }

  // Player leaves mid-game (host or not): removed, cards discarded, NO bot
  // ever plays for them. Remaining players continue; turn skips to the next
  // present player. If only one remains, the game ends with full rank
  // (leaver last). Safe (already out) players keep their finish.
  function removePlayer(state, pid) {
    if (!state || state.status !== "playing" || !state.players) return state;
    var idx = state.players.findIndex(function (p) { return p.id === pid; });
    if (idx === -1) return state;
    var player = state.players[idx];
    if (player.left) return state;
    var wasTurn = state.turn === idx;
    // Bluff pending win: hand already emptied, only confirmation was due.
    // Capture before the hand is wiped below (bug 33).
    var wasPendingWin = state.type === "bluff" && state.pendingWin === pid && player.hand.length === 0;
    player.left = true;
    if (!Array.isArray(state.leftOrder)) state.leftOrder = [];
    if (state.leftOrder.indexOf(pid) === -1) state.leftOrder.push(pid);
    state.version += 1;
    if (player.out) { // already safe: finish stands, just leaves the room
      player.hand = [];
      state.event = player.name + " left the game";
      return state;
    }
    var hadAce = player.hand.indexOf("S-A") !== -1;
    player.out = true;
    player.hand = [];

    if (state.type === "bluff") {
      if (state.pendingWin === pid) state.pendingWin = null;
      if (wasPendingWin) {
        // Bug 33: the pending player already emptied their hand, so they
        // rank safe in finishOrder (not as a leaver/last). Without this
        // the game ended winner=null, finishOrder=[remaining, leaver],
        // and both the leaver (leave stats) and the remaining player
        // were counted Bhabhi/last.
        if (state.finishOrder.indexOf(pid) === -1) {
          player.finish = state.finishOrder.length + 1;
          state.finishOrder.push(pid);
        }
        state.leftOrder = state.leftOrder.filter(function (id) { return id !== pid; });
      }
      if (Array.isArray(state.claimPlayed)) {
        state.claimPlayed = state.claimPlayed.filter(function (id) { return id !== pid; });
      }
      if (Array.isArray(state.passedBy)) state.passedBy = state.passedBy.filter(function (id) { return id !== pid; });
      state.passes = Array.isArray(state.passedBy) ? state.passedBy.length : 0;
      // Bug 32: consistent leave rule whoever threw. Only the leaver's
      // own face-down cards leave the pile; everyone else's committed
      // cards stay. If the leaver threw last, the previous throw becomes
      // the challengeable lastPlay again instead of the whole pile
      // vanishing (first thrower leaving already kept the pile).
      var plays = Array.isArray(state.claimPlays) && state.claimPlays.length
        ? state.claimPlays.slice()
        : (state.lastPlay ? [{ pid: state.lastPlay.pid, cards: (state.lastPlay.cards || []).slice() }] : []);
      var leaverWasLast = !!(state.lastPlay && state.lastPlay.pid === pid);
      plays.filter(function (pl) { return pl.pid === pid; }).forEach(function (pl) {
        (pl.cards || []).forEach(function (c) {
          var ci = state.pile.indexOf(c);
          if (ci !== -1) state.pile.splice(ci, 1);
        });
      });
      plays = plays.filter(function (pl) { return pl.pid !== pid; });
      state.claimPlays = plays;
      if (leaverWasLast) {
        var prevPlay = plays[plays.length - 1];
        if (prevPlay) {
          state.lastPlay = { pid: prevPlay.pid, cards: prevPlay.cards.slice(),
            claimRank: state.claimRank, count: prevPlay.cards.length };
          state.claimLeader = plays[0].pid;
          state.claimPlayed = plays.map(function (pl) { return pl.pid; })
            .filter(function (id, i, a) { return a.indexOf(id) === i; });
        } else {
          // No throw left to challenge: claim ends, but any pile cards
          // from an older state without throw history stay as stakes
          // for the next claim instead of vanishing.
          clearBluffClaim(state, true);
        }
      } else if (state.claimLeader === pid) {
        // Leader left but someone else's claim is live: keep it challengeable.
        state.claimLeader = plays.length ? plays[0].pid
          : (state.lastPlay ? state.lastPlay.pid : state.players[bluffNext(state, idx)].id);
      }
      var activeB = bluffActive(state);
      // A pendingWin empty hand still counts as remaining: a third player
      // leaving must not force-finish the game and deny the last active
      // player their challenge/confirm turn against the pending claim.
      var pendingP = state.pendingWin ? state.players.find(function (p) {
        return p.id === state.pendingWin && !p.out && !p.hand.length;
      }) : null;
      var remainingB = activeB.length + (pendingP ? 1 : 0);
      if (remainingB <= 1) {
        var hadFinisher = state.finishOrder.length > 0 || !!pendingP;
        // Pending player is safe before ranking; the last remaining active
        // player (if any) is Bhabhi/last, then leavers in reverse order
        // (later leaver ranks above earlier leaver).
        if (pendingP && state.finishOrder.indexOf(pendingP.id) === -1) {
          pendingP.out = true; pendingP.finish = state.finishOrder.length + 1;
          state.finishOrder.push(pendingP.id);
        }
        activeB.forEach(function (p) {
          if (state.finishOrder.indexOf(p.id) === -1) {
            p.finish = state.finishOrder.length + 1; state.finishOrder.push(p.id);
          }
        });
        state.leftOrder.slice().reverse().forEach(function (id) {
          if (state.finishOrder.indexOf(id) === -1) state.finishOrder.push(id);
        });
        state.status = "finished";
        // Nobody finished safely (e.g. pending player left): the sole
        // remaining player is last, not also the winner.
        state.winner = hadFinisher ? (state.finishOrder[0] || null) : null;
        state.bhabhi = activeB.length ? activeB[0].id
          : (state.leftOrder.length ? state.leftOrder[state.leftOrder.length - 1] : null);
        state.pendingWin = null;
        var w = state.players.find(function (p) { return p.id === state.winner; });
        var bh = state.players.find(function (p) { return p.id === state.bhabhi; });
        state.event = player.name + (wasPendingWin ? " emptied their hand and is safe (#" + player.finish + "). " : " left the game. ") + (w && state.winner ? w.name + " wins Bluff! 🏆" : "Game over") +
          (bh && bh.id !== state.winner ? " " + bh.name + " is last." : "");
        if (activeB.length) state.turn = state.players.findIndex(function (p) { return p.id === activeB[0].id; });
        else if (pendingP) state.turn = state.players.findIndex(function (p) { return p.id === pendingP.id; });
        return state;
      }
      if (wasTurn || !state.players[state.turn] || state.players[state.turn].out ||
          !state.players[state.turn].hand.length) {
        state.turn = bluffNext(state, idx);
      }
      // Turn came back to the thrower because everyone else left/passed:
      // pile is discarded and the thrower leads a new claim.
      if (state.lastPlay && state.players[state.turn].id === state.lastPlay.pid) {
        var thrower = state.players[state.turn];
        clearBluffClaim(state);
        if (thrower.hand.length === 0) {
          var throwerFinished = bluffMarkSafe(state, thrower);
          state.event = player.name + " left the game — pile discarded. " + state.event;
          if (throwerFinished) return state;
          state.turn = bluffNext(state, state.turn);
          state.event += " " + state.players[state.turn].name + " leads";
          return state;
        }
        state.event = player.name + " left the game — pile discarded. " +
          state.players[state.turn].name + " leads";
        return state;
      }
      state.event = player.name + (wasPendingWin ? " emptied their hand and is safe (#" + player.finish + ") — " : " left the game — ") + state.players[state.turn].name + "'s turn";
      return state;
    }

    // Thulla
    // Leaver must not be waited for in the current trick.
    if (Array.isArray(state.trickPlayers)) state.trickPlayers = state.trickPlayers.filter(function (id) { return id !== pid; });
    var removedTrickAce = state.trick.some(function (t) { return t.pid === pid && t.card === "S-A"; });
    state.trick = state.trick.filter(function (t) { return t.pid !== pid; });
    state.lastTrick = (state.lastTrick || []).filter(function (t) { return t.pid !== pid; });
    var active = activePlayers(state);
    if (active.length <= 1) {
      // Remaining player with an EMPTY hand is safe, not Bhabhi: the
      // leaver is last. (Mid-trick leave while the other just emptied.)
      if (active.length === 1 && active[0].hand.length === 0) {
        active[0].out = true;
        if (state.finishOrder.indexOf(active[0].id) === -1) {
          active[0].finish = state.finishOrder.length + 1;
          state.finishOrder.push(active[0].id);
        }
        state.leftOrder.slice().reverse().forEach(function (id) {
          if (state.finishOrder.indexOf(id) === -1) state.finishOrder.push(id);
        });
        state.status = "finished";
        state.bhabhi = state.leftOrder.length ? state.leftOrder[state.leftOrder.length - 1] : pid;
        state.turn = state.players.findIndex(function (p) { return p.id === active[0].id; });
        state.event = player.name + " left the game — " + active[0].name + " is safe!";
        return state;
      }
      // Last remaining player is Bhabhi; leavers rank after, reverse order.
      if (active.length === 1 && state.finishOrder.indexOf(active[0].id) === -1) {
        active[0].finish = state.finishOrder.length + 1;
        state.finishOrder.push(active[0].id);
        state.turn = state.players.findIndex(function (p) { return p.id === active[0].id; });
      }
      state.leftOrder.slice().reverse().forEach(function (id) {
        if (state.finishOrder.indexOf(id) === -1) state.finishOrder.push(id);
      });
      state.status = "finished";
      state.bhabhi = active.length === 1 ? active[0].id
        : (state.leftOrder.length ? state.leftOrder[state.leftOrder.length - 1] : pid);
      state.event = player.name + " left the game" +
        (active.length === 1 ? " — " + active[0].name + " is the Bhabhi!" : " — game over");
      return state;
    }
    // Ace of Spades left with the leaver: first-trick rule no longer applies.
    if (state.trickNo === 1 && (hadAce || removedTrickAce)) {
      // Cards already thrown in the opening trick go to waste; next player leads fresh.
      state.waste = (state.waste || []).concat(state.trick.map(function (t) { return t.card; }));
      state.trick = []; state.lastTrick = [];
      state.trickNo = 2;
    }
    var playedIds = state.trick.map(function (t) { return t.pid; });
    var trickComplete = state.trick.length > 0 && active.every(function (p) {
      return playedIds.indexOf(p.id) !== -1;
    });
    if (trickComplete) {
      var led = ledSuit(state);
      var kind = state.trickNo === 1 ? "first"
        : (state.trick.some(function (t) { return suitOf(t.card) !== led; }) ? "thulla" : "clean");
      resolveTrick(state, kind);
      if (state.status === "playing") state.event += " (" + player.name + " left)";
      return state;
    }
    var turnP = state.players[state.turn];
    if (wasTurn || !turnP || turnP.out || playedIds.indexOf(turnP.id) !== -1) {
      state.turn = nextActiveIndex(state, idx, playedIds);
    }
    if (state.trick.length === 0) state.leader = state.turn;
    state.event = player.name + " left the game — " + state.players[state.turn].name + "'s turn";
    return state;
  }

  /* ---------- Bluff (elimination: play until one player remains) ---------- */
  function startBluff(players, decks, rng) {
    if (typeof decks === "function") { rng = decks; decks = 1; }
    decks = decks === 2 ? 2 : 1;
    if (!players || players.length < 2 || players.length > 8) throw new Error("Bluff needs at least 2 players (max 8)");
    if (new Set(players.map(function (p) { return p && p.id; })).size !== players.length)
      throw new Error("Duplicate player ids");
    var deck = shuffledDeck(rng);
    if (decks === 2) deck = deck.concat(shuffledDeck(rng));
    var ps = players.map(function (p) { return { id: p.id, name: p.name, hand: [], out: false, finish: 0 }; });
    // Fair start (bug 51): rotate the deal so extra cards do not always
    // go to the first seats, and pick the first claim leader at random
    // instead of always the host (seat 0).
    var rand = rng || Math.random;
    var dealOffset = Math.floor(rand() * ps.length) % ps.length;
    deck.forEach(function (card, i) { ps[(i + dealOffset) % ps.length].hand.push(card); });
    ps.forEach(function (p) { p.hand = sortHand(p.hand); });
    var firstTurn = Math.floor(rand() * ps.length) % ps.length;
    return { type: "bluff", decks: decks, status: "playing", players: ps, pile: [], lastPlay: null,
      claimRank: null, claimLeader: null, claimPlayed: [], claimPlays: [], passes: 0, passedBy: [], pendingWin: null, winner: null, bhabhi: null, revealed: null,
      finishOrder: [], trick: [], lastTrick: [], turn: firstTurn, version: Date.now(),
      event: ps[firstTurn].name + " starts Bluff — claim a rank and play 1-4 cards face down" };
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
      (state.leftOrder || []).slice().reverse().forEach(function (id) {
        if (state.finishOrder.indexOf(id) === -1) state.finishOrder.push(id);
      });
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
  // Returns false (nothing pending), "confirmed", or "finished". The
  // caller's own play/pass is then applied on the cleared pile, so their
  // action is never silently consumed by the confirmation.
  function bluffConfirmPending(state, actorIdx) {
    if (!state.pendingWin || state.players[actorIdx].id === state.pendingWin) return false;
    var w = state.players.find(function (p) { return p.id === state.pendingWin; });
    state.pendingWin = null;
    if (!w || w.hand.length !== 0) return false;
    var finished = bluffMarkSafe(state, w);
    clearBluffClaim(state);
    if (finished) {
      state.event = w.name + " is safe — " + state.event;
      return "finished";
    }
    state.turn = actorIdx;
    state.event += " — pile discarded";
    return "confirmed";
  }
  function bluffPlay(state, pid, cards, claimRank) {
    var idx = state.players.findIndex(function (p) { return p.id === pid; });
    if (state.status !== "playing" || idx !== state.turn) throw new Error("Not your turn");
    if (!cards || cards.length < 1 || cards.length > 4) throw new Error("Play 1-4 cards");
    var pendingByOther = !!(state.pendingWin && state.pendingWin !== pid);
    if (state.claimRank && !pendingByOther && claimRank !== state.claimRank) throw new Error("Claim must be " + state.claimRank);
    // Bug 30: one throw per player per claim. When the turn comes back
    // to someone who already threw in this claim (above all the claim
    // leader after a full cycle), they may only Challenge (Show) or
    // Pass — Pass discards the pile and the leader leads a new rank.
    // Re-throwing reset the pass count, so an always-pass pile could
    // loop forever and never end.
    if (state.claimRank && !pendingByOther && state.lastPlay) {
      var alreadyThrew = (Array.isArray(state.claimPlayed) && state.claimPlayed.indexOf(pid) !== -1) ||
        (Array.isArray(state.claimPlays) && state.claimPlays.some(function (pl) { return pl.pid === pid; })) ||
        state.lastPlay.pid === pid;
      if (alreadyThrew) throw new Error(state.claimLeader === pid
        ? "Claim cycle complete — Challenge (Show) or Pass. Pass discards the pile and you lead a new claim"
        : "You already played this claim — Challenge (Show) or Pass");
    }
    if (RANKS.indexOf(claimRank) === -1) throw new Error("Choose a claim rank");
    var player = state.players[idx];
    var handCopy = player.hand.slice();
    cards.forEach(function (c) {
      var ci = handCopy.indexOf(c);
      if (ci === -1) throw new Error("Card not in hand");
      handCopy.splice(ci, 1);
    });
    var confirmNote = "";
    if (pendingByOther) {
      var confirmed = bluffConfirmPending(state, idx);
      if (confirmed === "finished") { state.version += 1; return state; }
      if (confirmed) confirmNote = state.event + ". ";
    }
    player.hand = handCopy;
    state.pile = state.pile.concat(cards);
    state.lastPlay = { pid: pid, cards: cards.slice(), claimRank: claimRank, count: cards.length };
    if (!state.claimRank) { state.claimLeader = pid; state.claimPlayed = [pid]; state.claimPlays = []; }
    else {
      if (!Array.isArray(state.claimPlayed)) state.claimPlayed = [];
      if (state.claimPlayed.indexOf(pid) === -1) state.claimPlayed.push(pid);
    }
    // Throw history: lets leave handling remove only the leaver's cards
    // and restore the previous challengeable throw (bug 32).
    if (!Array.isArray(state.claimPlays)) state.claimPlays = [];
    state.claimPlays.push({ pid: pid, cards: cards.slice() });
    state.claimRank = claimRank; state.passes = 0; state.passedBy = []; state.revealed = null;
    state.pendingWin = player.hand.length === 0 ? pid : null;
    state.version += 1;
    state.event = confirmNote + player.name + " played " + cards.length + (cards.length === 1 ? " card" : " cards") + " face down claiming " + claimRank;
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
    clearBluffClaim(state); state.pendingWin = null;
    state.version += 1;
    // Honest empty-hand bluffer is safe; game continues until one remains.
    // Keep the honest/shown-cards info in the event instead of overwriting it.
    if (honest && bluffer.hand.length === 0 && !bluffer.out) {
      var honestEvent = state.event;
      var bluffFinished = bluffMarkSafe(state, bluffer);
      state.event = honestEvent + " — " + state.event;
      if (bluffFinished) return state;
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
    if (state.pendingWin && state.pendingWin !== pid) {
      // Capture leader-cycle before confirmation clears claim state: if
      // everyone played this claim and the turn is back to the leader, the
      // leader's pass discards the pile and the LEADER leads a new claim
      // (same as the no-pending leader pass below), not the next player.
      var cycActive = bluffActive(state);
      var leaderCycle = state.claimLeader === pid && state.lastPlay && state.lastPlay.pid !== pid &&
        Array.isArray(state.claimPlayed) && cycActive.length > 1 &&
        cycActive.every(function (p) { return state.claimPlayed.indexOf(p.id) !== -1; });
      var passConfirmed = bluffConfirmPending(state, idx);
      if (passConfirmed) {
        state.version += 1;
        if (passConfirmed === "finished") return state;
        if (leaderCycle) {
          state.turn = idx;
          state.event += ". " + state.players[idx].name + " passed — " +
            state.players[idx].name + " leads a new claim";
          return state;
        }
        // The pass itself still counts: turn moves on, next player leads.
        state.turn = bluffNext(state, idx);
        state.event += ". " + state.players[idx].name + " passed — " +
          state.players[state.turn].name + " leads";
        return state;
      }
    }
    // Turn came back to the last thrower (everyone else passed, left or
    // is out): the pass cycle is complete — pile discarded, thrower
    // leads a new claim. Guarantees an always-pass pile always ends.
    if (state.lastPlay.pid === pid) {
      var throwerP = state.players[idx];
      clearBluffClaim(state);
      state.version += 1;
      if (throwerP.hand.length === 0) {
        state.pendingWin = null;
        var throwerDone = bluffMarkSafe(state, throwerP);
        state.event = "Everyone passed — pile discarded. " + state.event;
        if (throwerDone) return state;
        state.turn = bluffNext(state, idx);
        state.event += " " + state.players[state.turn].name + " leads";
        return state;
      }
      state.event = "Everyone passed — pile discarded. " + throwerP.name + " leads a new claim";
      state.turn = idx;
      return state;
    }
    // Full cycle: everyone played this claim and turn is back to the leader.
    // Leader passing (no Show) discards the pile and the leader leads a new
    // claim/rank himself; turn does NOT move to the last player.
    var activeNow = bluffActive(state);
    var playedAll = Array.isArray(state.claimPlayed) && activeNow.length > 1 &&
      activeNow.every(function (p) { return state.claimPlayed.indexOf(p.id) !== -1; });
    if (state.claimLeader === pid && playedAll && state.lastPlay.pid !== pid) {
      clearBluffClaim(state);
      state.version += 1;
      state.event = state.players[idx].name + " passed — pile discarded. " + state.players[idx].name + " leads a new claim";
      state.turn = idx;
      return state;
    }
    if (!Array.isArray(state.passedBy)) state.passedBy = [];
    if (state.passedBy.indexOf(pid) === -1) state.passedBy.push(pid);
    state.passes = state.passedBy.length; state.version += 1;
    var others = bluffActive(state).filter(function (p) { return p.id !== state.lastPlay.pid; });
    var everyonePassed = others.length > 0 && others.every(function (p) { return state.passedBy.indexOf(p.id) !== -1; });
    if (everyonePassed) {
      var leaderId = state.lastPlay.pid;
      var leaderP = state.players.find(function (p) { return p.id === leaderId; });
      clearBluffClaim(state);
      if (leaderP && leaderP.hand.length === 0) {
        state.pendingWin = null;
        var passFinished = bluffMarkSafe(state, leaderP);
        state.event = "Everyone passed — pile discarded. " + state.event;
        if (passFinished) return state;
        state.turn = bluffNext(state, state.players.findIndex(function (p) { return p.id === leaderId; }));
        state.event += " " + state.players[state.turn].name + " leads";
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
    playCard: playCard, removePlayer: removePlayer, activePlayers: activePlayers, ledSuit: ledSuit, startBluff: startBluff, bluffPlay: bluffPlay, bluffChallenge: bluffChallenge, bluffPass: bluffPass
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.ThullaEngine = api;
})(typeof window !== "undefined" ? window : globalThis);
