window.createLifeStorage = function createLifeStorage(reportStorage) {
  'use strict';
  const draftKey = 'mana-life-draft-v1';
  const outboxKey = 'mana-life-outbox-v1';

  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      reportStorage('Memoria locale non disponibile o piena: libera spazio e riprova. Non chiudere questa pagina.');
      return false;
    }
  }

  function read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch {
      reportStorage('Impossibile leggere la memoria locale. Non chiudere questa pagina.');
      return fallback;
    }
  }

  function outbox() {
    try {
      const raw = localStorage.getItem(outboxKey);
      const items = raw === null ? [] : JSON.parse(raw);
      if (Array.isArray(items)) return items;
    } catch {
      // Preserve the original value so a read failure cannot erase pending results.
    }
    reportStorage('Coda locale illeggibile: non chiudere questa pagina.');
    return null;
  }

  function enqueue(payload) {
    const items = outbox();
    if (!items) return false;
    const existing = items.find(item => item.session_id === payload.session_id);
    if (!existing) return write(outboxKey, [...items, payload]);
    if (JSON.stringify(existing) === JSON.stringify(payload)) return true;
    reportStorage('La partita è già presente con dati diversi: impossibile sovrascriverla.');
    return false;
  }

  function acknowledge(sessionId) {
    // Another result may have been queued while the request was in flight.
    const current = outbox();
    return !!current && write(outboxKey, current.filter(item => item.session_id !== sessionId));
  }

  return {
    read, write, enqueue, outbox, acknowledge,
    save: game => write(draftKey, game),
    restore: () => read(draftKey, null),
    clearDraft: () => localStorage.removeItem(draftKey)
  };
};
