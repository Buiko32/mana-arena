window.ManaBetModel = (() => {
  'use strict';
  const multiplier = cents => (cents / 100).toLocaleString('it-IT', {minimumFractionDigits:2}) + '×';
  const payout = (amount, cents) => Math.floor(amount * cents / 100);
  const mana = amount => amount + ' Mana';
  function evaluate({current, viewer, selected, stake, viewerToken, marketsUnavailable}) {
    const index = current?.players.indexOf(selected) ?? -1;
    const quote = index < 0 ? undefined : current.quotes[index];
    const max = Math.floor((viewer?.balance ?? 0) / 5) * 5;
    let blocked = '';
    if (marketsUnavailable) blocked = 'Quote in aggiornamento. Riprova tra poco.';
    else if (!current || current.betting_open === false || index < 0) blocked = 'Puntate sospese per questa partita.';
    else if (quote === null) blocked = 'Questo giocatore è fuori partita.';
    else if (!viewer) blocked = 'Accedi al tuo profilo per puntare.';
    else if (viewer.csrf !== viewerToken) blocked = 'Il profilo è cambiato. Riapri la puntata.';
    else if (current.participant) blocked = 'Stai giocando questa partita.';
    else if (current.own) blocked = 'Hai già puntato su questa partita.';
    else if (max < 5 || stake > max) blocked = 'Saldo insufficiente per questa puntata.';
    const valid = Number.isInteger(stake) && stake >= 5 && stake <= max && stake % 5 === 0;
    return {current, viewer, stake, quote, max, blocked, valid};
  }
  return {evaluate, multiplier, payout, mana};
})();
