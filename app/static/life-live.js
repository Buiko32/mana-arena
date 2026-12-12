window.createLifePublisher = function createLifePublisher(getGame) {
  'use strict';
  const pending = new Map();
  let sending = false;
  let timer;

  // Serialize requests and keep only the newest unsent state for each table.
  async function flush() {
    if (sending) return;
    sending = true;
    try {
      while (pending.size && navigator.onLine !== false) {
        const [id, request] = pending.entries().next().value;
        pending.delete(id);
        const headers = {'X-Mana-Live': '1'};
        if (request.body) headers['Content-Type'] = 'application/json';
        try {
          await fetch('/api/life/live/' + encodeURIComponent(id) + (request.cancel ? '?cancel=true' : ''), {
            method: request.body ? 'PUT' : 'DELETE', headers, body: request.body,
            signal: globalThis.AbortSignal?.timeout?.(7000)
          });
        } catch {
          // Live snapshots are transient. Final results use the durable outbox.
        }
      }
    } finally {
      sending = false;
    }
  }

  function schedule(delay) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const game = getGame();
      if (!game) return;
      const body = JSON.stringify({
        format: game.format, kind: game.kind,
        tournament_id: game.match?.tournament?.id, match_id: game.match?.id,
        sides: game.sides.map(({initial, life, members}) => ({
          initial, life, members: members.map(({id, name}) => ({id, name}))
        }))
      });
      pending.set(game.session_id, {body});
      flush();
      schedule(15000);
    }, delay);
  }

  function stop(cancel = false) {
    clearTimeout(timer);
    pending.set(getGame().session_id, {cancel});
    return flush();
  }

  return {schedule, stop, flush};
};
