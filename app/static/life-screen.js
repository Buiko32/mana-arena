window.createLifeScreen = function createLifeScreen(root) {
  'use strict';
  let screenLock = null;
  let requestingLock = false;

  function updateLockStatus(message) {
    const status = root.querySelector('[data-screen-status]');
    if (status) status.textContent = message;
  }

  function tableVisible() {
    return (location.hash === '#life' || location.pathname === '/segnavita') && document.visibilityState === 'visible'
      && Boolean(root.querySelector('.life-table'));
  }

  async function syncScreenLock() {
    if (!tableVisible()) {
      const previous = screenLock;
      screenLock = null;
      if (previous) await previous.release().catch(() => {});
      return;
    }
    if (requestingLock || (screenLock && !screenLock.released)) return;
    if (!navigator.wakeLock) {
      updateLockStatus(window.isSecureContext ? 'Schermo sempre acceso non disponibile in questo browser.'
        : 'Per tenere acceso lo schermo, apri Mana Arena in HTTPS.');
      return;
    }
    requestingLock = true;
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (!tableVisible()) {
        await lock.release();
        return;
      }
      screenLock = lock;
      updateLockStatus('Schermo sempre acceso');
      lock.addEventListener('release', () => {
        if (screenLock !== lock) return;
        screenLock = null;
        updateLockStatus('Schermo sempre acceso sospeso dal dispositivo.');
      });
    } catch {
      updateLockStatus('Il dispositivo può spegnere lo schermo per inattività.');
    } finally {
      requestingLock = false;
    }
  }

  document.addEventListener('visibilitychange', syncScreenLock);
  window.addEventListener('hashchange', syncScreenLock);
  window.addEventListener('pageshow', syncScreenLock);

  return {syncScreenLock, tableVisible};
};
