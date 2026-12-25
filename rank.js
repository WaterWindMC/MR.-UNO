'use strict';
// Ranked results. A round counts only if the winner and at least one loser
// are logged in AND really played (their own taps, not the shot clock).
const MIN_ROUND_MS = Number(process.env.MIN_ROUND_MS ?? 30000);
const MAX_PAIR_PER_DAY = 3; // stops two friends farming wins

module.exports = function ranking(accounts) {
  const pairs = new Map();
  const played = (round, seat) => {
    const turns = round.turns[seat] || 0;
    const moves = round.moves[seat] || 0;
    return turns > 0 && moves >= Math.max(1, Math.ceil(turns / 2)); // at least half of their turns
  };
  const allowPair = (winner, loser) => {
    const key = `${new Date().toISOString().slice(0, 10)}|${winner}|${loser}`;
    const n = pairs.get(key) || 0;
    pairs.set(key, n + 1);
    return n < MAX_PAIR_PER_DAY;
  };

  async function finish(room, round, winnerSeat) {
    const winner = room.players[winnerSeat]?.account;
    if (!winner || !played(round, winnerSeat) || Date.now() - round.startedAt < MIN_ROUND_MS) return;
    const losers = new Set();
    room.players.forEach((p, seat) => {
      if (seat !== winnerSeat && p.account && p.account !== winner && played(round, seat)) losers.add(p.account);
    });
    const counted = [...losers].filter((name) => allowPair(winner, name));
    if (!counted.length) return;
    await accounts.addResult(winner, true);
    for (const name of counted) await accounts.addResult(name, false);
  }

  return {
    async identify(player, auth) {
      player.account = await accounts.verify(auth);
    },
    start(room) {
      room.round = { startedAt: Date.now(), turns: {}, moves: {}, last: {}, current: null, done: false };
    },
    move(room, seat) {
      const r = room.round;
      const now = Date.now();
      if (!r || r.done || now - (r.last[seat] || 0) < 800) return;
      r.last[seat] = now;
      r.moves[seat] = (r.moves[seat] || 0) + 1;
    },
    sync(room, state) {
      if (state.fx?.kind === 'start') this.start(room);
      const r = room.round;
      if (!r || r.done) return;
      if (state.active && state.currentIdx !== r.current) {
        r.current = state.currentIdx;
        r.turns[r.current] = (r.turns[r.current] || 0) + 1;
      }
      if (state.fx?.kind === 'win') {
        r.done = true;
        finish(room, r, state.fx.winnerSeat).catch((e) => console.error('[rank]', e.message));
      }
    }
  };
};
