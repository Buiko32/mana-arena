(() => {
  'use strict';
  const link = document.querySelector('[data-live-link]');
  const section = document.querySelector('#live');
  const status = section.querySelector('#live-status');
  const list = section.querySelector('#live-games');
  const back = section.querySelector('#live-back');
  const dot = link.querySelector('.live-nav-dot');
  const upcoming = section.querySelector('#live-upcoming');
  const scheduled = section.querySelector('#live-scheduled');
  const tickets = section.querySelector('#live-tickets');
  const pendingTickets = section.querySelector('#live-pending-tickets');
  const historyTickets = section.querySelector('#live-history-tickets');
  const pendingCount = section.querySelector('#live-pending-count');
  const historyCount = section.querySelector('#live-history-count');
  const dialog = section.querySelector('#live-bet-dialog');
  const arena = window.ManaLiveArena;
  const spectatorToken = window.crypto?.randomUUID?.();
  section.setAttribute('data-arena-preview', '');
  let markets, marketLayout, betSheet, marketsUnavailable = false;
  document.addEventListener('fantasy-summoner-changed', () => {
    layout = marketLayout = undefined;
    if (!section.hidden) refresh(true);
  });
  let refreshing, layout, games, unavailable = false;

  function element(tag, value, className) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
  }

  let players = new Map();
  fetch('/api/public/ranking').then(response => response.ok ? response.json() : [])
    .then(rows => {
      players = new Map(rows.map(player => [player.id, player]));
      layout = undefined;
      marketLayout = undefined;
      if (!section.hidden) render();
    }).catch(() => {});

  const {renderDetail, renderSummary, updateScores, appendTournamentHeading} = window.createLiveScoreboard({element, getPlayer: id => players.get(id)});
  function render() {
    const id = location.hash.startsWith('#live/') ? location.hash.slice(6) : '';
    back.hidden = !id;
    const game = games?.find(item => encodeURIComponent(item.id) === id);
    const visible = id ? (game ? [game] : []) : (games || []);
    const nextLayout = JSON.stringify([id, visible.map(({id, kind, format, tournament_name, round, sides}) => ({
      id, kind, format, tournament_name, round, sides: sides.map(({members, initial}) => ({members, initial}))
    }))]);
    const message = unavailable ? (visible.length ? 'Aggiornamento interrotto. Ultimi valori ricevuti.' : 'Aggiornamento live non disponibile.')
      : !games ? 'Caricamento partite…'
      : visible.length ? '' : id ? 'Questa partita non è più in diretta.' : 'Nessuna partita in corso.';
    if (status.textContent !== message) status.textContent = message;
    status.hidden = !message;
    if (nextLayout !== layout) {
      layout = nextLayout;
      list.replaceChildren(...visible.map(id ? renderDetail : renderSummary));
    }
    visible.forEach((item, index) => {
      const card = list.children[index];
      updateScores(card, item);
      const market = markets?.active[item.id];
      const previewHost = card.querySelector('.arena-preview-host');
      arena.render(previewHost, market, item, markets?.summoners, playerName, unavailable, marketsUnavailable, arenaBetting(market));
      card.classList.toggle('arena-enhanced', !!previewHost.firstChild);
      card.classList.toggle('live-bettable', Boolean(market));
      const host = card.querySelector('.live-market-host');
      const key = JSON.stringify([market, marketsUnavailable, !!markets?.viewer, markets?.viewer?.balance >= 5]);
      if (host.dataset.market !== key) {
        host.dataset.market = key;
        renderMarketHost(host, market?.format && canBet(market) ? market : null);
        if(market?.own)host.append(element('p','La tua puntata: '+marketName(market, market.players.indexOf(market.own.selection))+' · '+mana(market.own.amount),'arena-own-bet'));
        else if(market && !canBet(market) && market.betting_open!==false && !marketsUnavailable){
          const reason=market.participant?'Non puoi puntare sulla tua partita':!markets?.viewer?'Accedi per puntare':'Saldo insufficiente';
          host.append(element('p',reason,'arena-own-bet'));
        }
      }
    });
    renderMarkets(Boolean(id));
    betSheet?.update();
  }

  const {multiplier, payout, mana} = window.ManaBetModel;
  const playerName = id => players.get(id)?.name || 'Giocatore';
  const statusLabels = {won:'Vinta', lost:'Persa', refunded:'Rimborsata'};
  const ticketDate = new Intl.DateTimeFormat('it-IT', {
    timeZone:'Europe/Rome', day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit'
  });

  function playerWithAvatar(id, name, className) {
    const row = element('span', undefined, className);
    row.innerHTML = window.renderPlayerAvatar(players.get(id) || {});
    row.append(element('span', name));
    return row;
  }

  function receipt(bet, stage) {
    const row = element('article', undefined, 'live-receipt');
    const name = bet.name || playerName(bet.selection);
    const heading = element('header', undefined, 'live-receipt-heading');
    const badge = element('span', statusLabels[bet.status] || stage || 'In attesa del risultato', 'live-receipt-badge');
    badge.dataset.status = bet.status;
    const player = playerWithAvatar(bet.selection, name, 'live-receipt-player');
    player.lastElementChild.prepend(element('small', 'Puntata su'));
    heading.append(player, badge);
    row.append(heading);

    const context = element('p', undefined, 'live-receipt-context');
    const match = !bet.format && bet.opponent_name ? `${name} vs ${bet.opponent_name}` : '';
    const competition = bet.tournament_name || (bet.market?.startsWith('tournament:') ? 'Torneo' : 'Amichevole');
    context.textContent = [match, competition].filter(Boolean).join(' · ');
    if (Number.isFinite(bet.created_at)) {
      const date = new Date(bet.created_at * 1000);
      const time = element('time', ticketDate.format(date));
      time.dateTime = date.toISOString();
      context.append(' · ', time);
    }
    row.append(context);

    const details = element('dl');
    const add = (label, value) => {
      const line = element('div');
      line.append(element('dt', label), element('dd', value));
      details.append(line);
    };
    const possible = payout(bet.amount, bet.multiplier);
    add('Puntata', mana(bet.amount));
    add('Quota fissata', multiplier(bet.multiplier));
    if (bet.status === 'pending') add('Ritorno potenziale', mana(possible));
    else {
      const returned = bet.status === 'won' ? possible : bet.status === 'refunded' ? bet.amount : 0;
      const difference = returned - bet.amount;
      const net = difference < 0 ? '−' + Math.abs(difference) : difference > 0 ? '+' + difference : '0';
      add(bet.status === 'refunded' ? 'Rimborso' : 'Mana restituiti', mana(returned));
      add('Saldo netto', mana(net));
    }
    row.append(details);
    return row;
  }

  const marketName = (market, index) => market.names?.[index] || playerName(market.players[index]);

  function canBet(market) {
    return !!market && !marketsUnavailable && market.betting_open !== false
      && !market.participant && !market.own && (markets?.viewer?.balance ?? 0) >= 5;
  }

  function arenaBetting(market) {
    return {enabled:canBet(market),select(marketId,selection,trigger){
      const current=marketById(marketId);
      if(canBet(current)&&current.players.includes(selection))openBet(current,selection,trigger);
    }};
  }

  function betChoice(id, name) {
    const node = element('button', undefined, 'live-bet-choice');
    node.type = 'button';
    const value = element('strong');
    node.append(playerWithAvatar(id, name, 'live-bet-choice-name'), value);
    return {node, value};
  }

  function renderMarketHost(host, market) {
    const focused = host.contains(document.activeElement) ? document.activeElement.dataset.liveSelection : null;
    host.replaceChildren(...(market ? [renderMarket(market)] : []));
    if (focused) {
      const choice = [...host.querySelectorAll('[data-live-selection]')]
        .find(button => button.dataset.liveSelection === focused);
      (choice || host.closest('article')?.querySelector('.live-card-heading'))?.focus({preventScroll:true});
    }
  }

  function renderMarket(market) {
    const panel = element('div', undefined, 'live-market');
    panel.dataset.liveMarket = market.id;
    const header = element('div', undefined, 'live-market-heading');
    header.append(element('h4', 'Punta sul vincitore'), element('span', 'Puntate aperte', 'live-market-state'));
    const choices = element('div', undefined, 'live-bet-choices');
    market.players.forEach((id, index) => {
      if (!Number.isFinite(market.quotes[index])) return;
      const name = marketName(market, index);
      const quote = multiplier(market.quotes[index]);
      const {node, value} = betChoice(id, name);
      value.textContent = quote;
      node.dataset.liveSelection = id;
      node.setAttribute('aria-label', `Punta su ${name}, quota ${quote}`);
      node.addEventListener('click', () => openBet(market, id, node));
      choices.append(node);
    });
    panel.append(header, choices);
    return panel;
  }

  function renderMarkets(detail) {
    const available = markets?.scheduled || [];
    scheduled.hidden = detail || !available.length;
    const stages = new Map((markets?.scheduled || []).map(market => [market.id, 'In attesa dell’incontro']));
    for (const market of Object.values(markets?.active || {})) {
      stages.set(market.id, market.betting_open === false ? 'In attesa del risultato' : 'Incontro in corso');
    }
    const bets = markets?.tickets || [];
    const key = JSON.stringify([available, bets, bets.map(bet => stages.get(bet.market)), !!markets?.viewer, markets?.viewer?.balance >= 5, markets?.summoners, marketsUnavailable]);
    if (key === marketLayout) return;
    marketLayout = key;
    const expanded = new Set([...upcoming.querySelectorAll('.arena-recent[open]')]
      .map(details => details.closest('[data-live-market]')?.dataset.liveMarket));
    upcoming.replaceChildren(...available.map(market => {
      const card = element('article', undefined, 'history-match live-upcoming-card');
      const heading = element('h4', undefined, 'live-card-heading');
      if (market.tournament_name) appendTournamentHeading(heading, market.tournament_name, market.round);
      else heading.textContent = market.title;
      card.append(heading);
      const host = element('div', undefined, 'arena-preview-host');
      arena.render(host, market, null, markets?.summoners, playerName, marketsUnavailable, marketsUnavailable, arenaBetting(market));
      const recent = host.querySelector('.arena-recent');
      if (recent) recent.open = expanded.has(market.id);
      card.classList.add('arena-enhanced');
      card.append(host);
      if (market.own) card.append(element('p', 'Hai puntato su ' + playerName(market.own.selection) + ' · ' + mana(market.own.amount), 'arena-own-bet'));
      else if (!canBet(market) && market.betting_open!==false && !marketsUnavailable) {
        const reason=market.participant?'Non puoi puntare sulla tua partita':!markets?.viewer?'Accedi per puntare':'Saldo insufficiente';
        card.append(element('p',reason,'arena-own-bet'));
      }
      return card;
    }));
    const pending = bets.filter(bet => bet.status === 'pending');
    const history = bets.filter(bet => bet.status !== 'pending');
    tickets.hidden = !markets?.viewer || !bets.length;
    pendingCount.textContent = pending.length;
    historyCount.textContent = history.length;
    pendingTickets.replaceChildren(...(pending.length ? pending.map(bet => receipt(bet, stages.get(bet.market)))
      : [element('p', 'Nessuna puntata in attesa.', 'muted')]));
    historyTickets.replaceChildren(...(history.length ? history.map(bet => receipt(bet))
      : [element('p', 'Nessuna puntata conclusa.', 'muted')]));
  }

  document.addEventListener('player-identity-changing', () => arena.clear());

  function marketById(id) {
    return Object.values(markets?.active || {}).find(market => market.id === id)
      || markets?.scheduled.find(market => market.id === id);
  }

  const {openBet} = window.createBetDialog({
    dialog, section, marketById, marketName, betChoice, element, refresh,
    getMarkets: () => markets, isUnavailable: () => marketsUnavailable,
    getSheet: () => betSheet, setSheet: sheet => { betSheet = sheet; }
  });

  async function refreshMarkets(signal) {
    const response = await fetch('/api/public/live-markets', {signal, cache:'no-store'});
    if (!response.ok) throw Error();
    markets = await response.json();
    marketsUnavailable = false;
    window.ManaFantasy.syncMarket(markets);
  }


  function refresh(useFreshResponse = false) {
    if (refreshing) return useFreshResponse ? refreshing.then(() => refresh()) : refreshing;
    refreshing = fetchLive().finally(() => { refreshing = undefined; });
    return refreshing;
  }

  async function fetchLive() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6500);
    const marketRequest = section.hidden ? null : refreshMarkets(controller.signal).catch(() => { marketsUnavailable = true; });
    try {
      const headers = {};
      if (!section.hidden && !document.hidden && spectatorToken) {
        headers['X-Mana-Spectator'] = spectatorToken;
        headers['X-Mana-Live-View'] = location.hash.startsWith('#live/') ? location.hash.slice(6) : 'all';
      }
      const response = await fetch('/api/public/live', {signal: controller.signal, headers, cache:'no-store'});
      if (!response.ok) throw Error();
      games = await response.json();
      unavailable = false;
      dot.hidden = !games.length;
      link.setAttribute('aria-label', games.length ? 'LIVE, partite in corso' : 'LIVE');
    } catch {
      unavailable = true;
    } finally {
      await marketRequest;
      clearTimeout(timeout);
      if (!section.hidden) render();
      document.dispatchEvent(new Event('live-games-updated'));
    }
  }

  window.openLiveGames = () => {
    render();
    refresh();
  };
  window.tournamentLiveHref = tournamentId => {
    const game = games?.find(item => item.kind === 'tournament' && item.tournament_id === tournamentId);
    return game ? '#live/' + encodeURIComponent(game.id) : '';
  };
  refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, 2000);
  dialog.addEventListener('cancel', event => {
    if (betSheet?.sending()) event.preventDefault();
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    const sheet = betSheet;
    betSheet = undefined;
    sheet?.restoreFocus();
  });
  window.addEventListener('hashchange', () => { if (dialog.open) dialog.close(); });
  document.addEventListener('player-identity-changing', () => { if (dialog.open) dialog.close(); });
  document.addEventListener('player-identity-changed', () => { if (!section.hidden) refresh(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
})();
