(() => {
  'use strict';
  const link = document.querySelector('[data-live-link]');
  const section = document.querySelector('#live');
  const status = section.querySelector('#live-status');
  const list = section.querySelector('#live-games');
  const back = section.querySelector('#live-back');
  const dot = link.querySelector('.live-nav-dot');
  const balance = section.querySelector('#live-balance');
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
  let previewEnabled = window.ManaFantasy.enabled;
  section.toggleAttribute('data-arena-preview', previewEnabled);
  let markets, marketLayout, betSheet, marketsUnavailable = false;
  document.addEventListener('fantasy-theme-changed', () => {
    previewEnabled = window.ManaFantasy.enabled;
    section.toggleAttribute('data-arena-preview', previewEnabled);
    layout = marketLayout = undefined;
    arena.clear();
    if (!section.hidden) { render(); refresh(); }
  });
  document.addEventListener('fantasy-summoner-changed', () => {
    layout = marketLayout = undefined;
    if (!section.hidden) refresh(true);
  });
  const labels = {duel:'Duello 1v1', team:'Squadre', ffa:'Tutti contro tutti'};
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

  function renderSide(side, detail) {
    const row = element('div', undefined, 'history-side live-side');
    const members = element('div', undefined, 'live-members');
    for (const member of side.members) {
      const person = element('div', undefined, 'history-player live-player');
      person.innerHTML = window.renderPlayerAvatar(players.get(member.id) || {});
      person.append(element('strong', member.name));
      members.append(person);
    }
    const score = element('div', undefined, 'live-score');
    const change = element('span', undefined, 'live-change');
    change.setAttribute('aria-hidden', 'true');
    score.append(element('strong', undefined, 'live-total'), change);
    const unit = element('span', 'PV', 'live-score-unit');
    unit.setAttribute('aria-hidden', 'true');
    score.append(unit);
    row.append(members, score);
    if (detail) row.append(element('span', `Vita iniziale · ${side.initial} PV`, 'muted'),
      element('span', undefined, 'live-odds muted'));
    return row;
  }

  function appendTournamentHeading(heading, name, round) {
    const trophy = element('span', '🏆');
    trophy.setAttribute('aria-hidden', 'true');
    const title = element('span');
    title.append(trophy, document.createTextNode(' ' + name));
    heading.append(title);
    if (Number.isInteger(round)) heading.append(element('span', `Turno ${round}`, 'live-round'));
    heading.classList.add('live-tournament-heading');
  }

  function gameHeading(game, tag) {
    const heading = element(tag, undefined, 'live-card-heading');
    heading.tabIndex = -1;
    if (game.kind === 'tournament') {
      appendTournamentHeading(heading, game.tournament_name || 'Torneo', game.round);
    } else {
      heading.append(element('span', game.format === 'duel' ? 'Duello in corso' : 'In corso', 'live-in-progress'),
        element('span', `Amichevole · ${labels[game.format]}`));
    }
    return heading;
  }

  function renderSummary(game) {
    const card = element('article', undefined, 'history-match live-summary');
    const open = element('a', 'Apri partita →', 'live-open');
    open.href = '#live/' + encodeURIComponent(game.id);
    const heading = gameHeading(game, 'h3');
    card.append(heading, renderSides(game, false), element('div', undefined, 'arena-preview-host'), open, element('div', undefined, 'live-market-host'));
    return card;
  }

  function renderDetail(game) {
    const card = element('article', undefined, 'history-match live-detail');
    const heading = gameHeading(game, 'h3');
    card.append(heading, renderSides(game, true));
    const estimate = element('p', 'Stima basata su vita residua, Elo, forma e scontri diretti', 'live-estimate muted');
    card.append(estimate, element('div', undefined, 'arena-preview-host'), element('div', undefined, 'live-market-host'));
    return card;
  }

  function renderSides(game, detail) {
    const sides = element('div', undefined, game.format === 'duel' ? 'live-sides live-duel' : 'live-sides');
    sides.append(...game.sides.map(side => renderSide(side, detail)));
    if (game.format === 'duel') {
      const mark = element('img', undefined, 'live-duel-mark');
      mark.src = '/static/mana-fragment.svg';
      mark.alt = '';
      sides.append(mark);
    }
    return sides;
  }

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const scoreTimers = new WeakMap();

  function showLife(total, life, count) {
    clearTimeout(scoreTimers.get(total));
    const displayed = Number(total.textContent);
    const distance = Math.abs(life - displayed);
    // Keep large corrections from leaving the spectator score behind the match.
    if (!count || reducedMotion.matches || distance > 30 || distance === 0) {
      total.textContent = life;
      return 0;
    }

    const direction = Math.sign(life - displayed);
    const delay = Math.min(85, Math.floor(850 / distance));
    let value = displayed;
    function tick() {
      if (!total.isConnected) return;
      value += direction;
      total.textContent = value;
      if (value !== life) scoreTimers.set(total, setTimeout(tick, delay));
    }
    scoreTimers.set(total, setTimeout(tick, delay));
    return distance * delay;
  }

  function updateScores(card, game) {
    card.querySelectorAll('.live-side').forEach((row, index) => {
      const {life} = game.sides[index];
      const total = row.querySelector('.live-total');
      const delta = life - Number(total.dataset.life);
      if (delta !== 0) {
        const isUpdate = Number.isFinite(delta);
        const countTime = showLife(total, life, isUpdate && game.format === 'duel');
        total.dataset.life = life;
        total.setAttribute('aria-label', life + ' punti vita');
        if (isUpdate) {
          const change = row.querySelector('.live-change');
          change.textContent = delta > 0 ? '+' + delta : '−' + Math.abs(delta);
          row.removeAttribute('data-change');
          row.style.setProperty('--live-count-duration', Math.max(550, countTime + 85) + 'ms');
          void change.offsetWidth;
          row.dataset.change = delta > 0 ? 'gain' : 'loss';
        }
      }
      const odds = row.querySelector('.live-odds');
      if (odds) {
        odds.hidden = !game.prediction;
        odds.textContent = game.prediction ? `${game.prediction[index]}% di vittoria stimata` : '';
      }
    });
    const estimate = card.querySelector('.live-estimate');
    if (estimate) estimate.hidden = !game.prediction;
  }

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
      if (previewEnabled) {
        arena.render(previewHost, market, item, markets?.summoners, playerName, unavailable, marketsUnavailable, arenaBetting(market));
      } else {
        previewHost.replaceChildren();
        delete previewHost.dataset.key;
      }
      card.classList.toggle('arena-enhanced', !!previewHost.firstChild);
      card.classList.toggle('live-bettable', Boolean(market));
      const host = card.querySelector('.live-market-host');
      const grouped = item.format !== 'duel';
      const key = JSON.stringify([previewEnabled, market, marketsUnavailable, !!markets?.viewer, markets?.viewer?.balance >= 5]);
      if (host.dataset.market !== key) {
        host.dataset.market = key;
        renderMarketHost(host, (!previewEnabled || market?.format) && canBet(market) ? market : null);
        if((previewEnabled || grouped) && market?.own)host.append(element('p','La tua puntata: '+marketName(market, market.players.indexOf(market.own.selection))+' · '+mana(market.own.amount),'arena-own-bet'));
        else if((previewEnabled || grouped) && market && !canBet(market) && market.betting_open!==false && !marketsUnavailable){
          const reason=market.participant?'Non puoi puntare sulla tua partita':!markets?.viewer?'Accedi per puntare':'Saldo insufficiente';
          host.append(element('p',reason,'arena-own-bet'));
        } else if (grouped && !previewEnabled && !canBet(market)) {
          const reason = marketsUnavailable ? 'Quote in aggiornamento'
            : market?.betting_open === false ? 'Puntate chiuse'
            : 'Per aprire le puntate servono profili registrati e il Segnavita aperto da chi gioca.';
          host.append(element('p', reason, 'arena-own-bet'));
        }
      }
    });
    renderMarkets(Boolean(id));
    betSheet?.update();
  }

  const multiplier = cents => (cents / 100).toLocaleString('it-IT', {minimumFractionDigits:2}) + '×';
  const payout = (amount, cents) => Math.floor(amount * cents / 100);
  const playerName = id => players.get(id)?.name || 'Giocatore';
  const mana = amount => amount + ' Mana';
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
    const available = markets?.scheduled.filter(market => previewEnabled || canBet(market)) || [];
    scheduled.hidden = detail || !available.length;
    balance.hidden = !markets?.viewer || previewEnabled;
    if (markets?.viewer) balance.textContent = 'Saldo · ' + markets.viewer.balance + ' Mana';
    const stages = new Map((markets?.scheduled || []).map(market => [market.id, 'In attesa dell’incontro']));
    for (const market of Object.values(markets?.active || {})) {
      stages.set(market.id, market.betting_open === false ? 'In attesa del risultato' : 'Incontro in corso');
    }
    const bets = markets?.tickets || [];
    const key = JSON.stringify([previewEnabled, available, bets, bets.map(bet => stages.get(bet.market)), !!markets?.viewer, markets?.viewer?.balance >= 5, previewEnabled ? markets?.summoners : null, marketsUnavailable]);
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
      if (previewEnabled) {
        const host = element('div', undefined, 'arena-preview-host');
        arena.render(host, market, null, markets?.summoners, playerName, marketsUnavailable, marketsUnavailable, arenaBetting(market));
        const recent = host.querySelector('.arena-recent');
        if (recent) recent.open = expanded.has(market.id);
        card.classList.add('arena-enhanced');
        card.append(host);
      }
      if (!previewEnabled && canBet(market)) card.append(renderMarket(market));
      else if (previewEnabled && market.own) card.append(element('p', 'Hai puntato su ' + playerName(market.own.selection) + ' · ' + mana(market.own.amount), 'arena-own-bet'));
      else if (previewEnabled && !canBet(market) && market.betting_open!==false && !marketsUnavailable) {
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

  function openBet(market, selection, trigger) {
    if (dialog.open || !markets?.viewer) return;
    const marketId = market.id;
    const viewerToken = markets.viewer.csrf;
    const heading = element('h3', 'Punta sul vincitore');
    heading.id = 'live-bet-title';
    const close = element('button', '×', 'live-bet-close');
    close.type = 'button';
    close.setAttribute('aria-label', 'Chiudi la puntata');
    close.onclick = () => dialog.close();
    const header = element('header', undefined, 'live-bet-header');
    header.append(heading, close);
    const form = element('form', undefined, 'live-bet-form');

    const funds = element('strong');
    const fundsRow = element('div', undefined, 'live-bet-funds');
    fundsRow.append(element('span', 'Saldo disponibile'), funds);

    const choices = element('div', undefined, 'live-bet-choices');
    choices.setAttribute('role', 'group');
    choices.setAttribute('aria-label', market.format === 'team' ? 'Squadra su cui puntare' : 'Giocatore su cui puntare');
    const options = market.players.map((id, index) => {
      const option = betChoice(id, marketName(market, index));
      const check = element('span', '✓', 'live-bet-check');
      check.setAttribute('aria-hidden', 'true');
      option.node.append(check);
      option.node.onclick = () => {
        if (selected === id) return;
        selected = id;
        shownQuote = undefined;
        needsReview = false;
        error.textContent = '';
        update();
      };
      choices.append(option.node);
      return {...option, id, check};
    });

    const label = element('label', 'Importo puntata', 'live-bet-amount-label');
    label.htmlFor = 'live-bet-amount';
    const amount = element('input');
    Object.assign(amount, {id:'live-bet-amount', type:'number', inputMode:'numeric', min:'5', step:'5', value:'5', required:true});
    const amountDisplay = element('div', undefined, 'live-bet-amount-value');
    amountDisplay.append(amount, element('span', 'Mana'));

    function stepButton(text, accessLabel, delta) {
      const button = element('button', text, 'live-bet-control');
      button.type = 'button';
      button.setAttribute('aria-label', accessLabel);
      button.onclick = () => setAmount(nextStep(amount.valueAsNumber, delta));
      return button;
    }

    const minus = stepButton('−', 'Riduci di 5 Mana', -5);
    const plus = stepButton('+', 'Aumenta di 5 Mana', 5);
    const stepper = element('div', undefined, 'live-bet-stepper');
    stepper.append(minus, amountDisplay, plus);
    const shortcuts = element('div', undefined, 'live-bet-presets');
    shortcuts.setAttribute('role', 'group');
    shortcuts.setAttribute('aria-label', 'Importi rapidi');
    const presets = [5, 10, 20, 50].map(value => {
      const button = element('button', String(value), 'live-bet-control');
      button.type = 'button';
      button.setAttribute('aria-label', mana(value));
      button.onclick = () => setAmount(value);
      shortcuts.append(button);
      return {button, value};
    });
    const amountGroup = element('div', undefined, 'live-bet-amount');
    amountGroup.append(label, stepper, shortcuts);

    const total = element('output');
    total.setAttribute('for', amount.id);
    const profit = element('span');
    const totalRow = element('div', undefined, 'live-bet-return');
    totalRow.append(element('strong', 'Ritorno potenziale'), total);
    const profitRow = element('div', undefined, 'live-bet-profit');
    profitRow.append(element('span', 'Include la puntata'), profit);
    const summary = element('div', undefined, 'live-bet-summary');
    summary.append(totalRow, profitRow);

    const note = element('p', '', 'live-bet-note');
    note.setAttribute('role', 'status');
    note.hidden = true;
    const error = element('p', '', 'live-bet-error');
    error.setAttribute('role', 'alert');
    const submit = element('button', '', 'live-bet-confirm');
    submit.type = 'submit';
    form.append(fundsRow, choices, amountGroup, summary, note, error, submit);
    dialog.replaceChildren(header, form);

    let selected = selection;
    let shownQuote;
    let needsReview = false;
    let sending = false;

    function nextStep(stake, delta) {
      return (delta > 0 ? Math.floor(stake / 5) : Math.ceil(stake / 5)) * 5 + delta;
    }

    function setAmount(value) {
      amount.value = String(Math.max(5, value));
      error.textContent = '';
      update();
    }

    function currentBet() {
      const current = marketById(marketId);
      const viewer = markets?.viewer;
      const index = current?.players.indexOf(selected) ?? -1;
      const quote = index < 0 ? undefined : current.quotes[index];
      const max = Math.floor((viewer?.balance ?? 0) / 5) * 5;
      const stake = amount.valueAsNumber;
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

    function update() {
      const {current, viewer, stake, quote, max, blocked, valid} = currentBet();
      if (Number.isFinite(quote) && shownQuote !== undefined && quote !== shownQuote) {
        needsReview = true;
      }
      if (Number.isFinite(quote)) shownQuote = quote;
      funds.textContent = viewer ? mana(viewer.balance) : '—';
      for (const {node, id, value, check} of options) {
        const index = current?.players.indexOf(id) ?? -1;
        const chosen = id === selected;
        node.setAttribute('aria-pressed', String(chosen));
        const optionQuote = current?.quotes[index];
        const available = !marketsUnavailable && current?.betting_open !== false && Number.isFinite(optionQuote);
        node.disabled = sending || !available;
        value.textContent = available ? multiplier(optionQuote) : '—';
        check.hidden = !chosen;
      }
      amount.max = String(max);
      amount.disabled = sending;
      amount.style.setProperty('--live-bet-digits', Math.max(2, amount.value.length));
      minus.disabled = sending || !Number.isFinite(stake) || stake <= 5;
      plus.disabled = sending || !Number.isFinite(stake) || nextStep(stake, 5) > max;
      for (const {button, value} of presets) {
        button.disabled = sending || value > max;
        button.setAttribute('aria-pressed', String(stake === value));
      }
      const estimate = valid && Number.isFinite(quote) && !blocked ? payout(stake, quote) : null;
      const totalText = estimate === null ? '—' : mana(estimate);
      if (total.textContent !== totalText) total.textContent = totalText;
      profit.textContent = estimate === null ? '' : 'Utile +' + mana(estimate - stake);
      const notice = blocked || (needsReview ? 'Quota aggiornata. Controlla il nuovo ritorno.'
        : Number.isFinite(stake) && !valid ? 'Inserisci almeno 5 Mana, a passi di 5.' : '');
      if (note.textContent !== notice) note.textContent = notice;
      note.hidden = !notice;
      submit.disabled = sending || !!blocked || !valid || !Number.isFinite(quote);
      submit.textContent = sending ? 'Conferma in corso…' : needsReview ? 'Accetta nuova quota'
        : valid ? 'Conferma · ' + mana(stake) : 'Conferma puntata';
      close.disabled = sending;
    }

    function restoreFocus() {
      if (section.hidden) return;
      const restored = [...section.querySelectorAll('[data-live-market]')]
        .find(panel => panel.dataset.liveMarket === marketId);
      const button = [...(restored?.querySelectorAll('[data-live-selection]') || [])]
        .find(choice => choice.dataset.liveSelection === selection);
      const fallback = section.querySelector('#live-games .live-card-heading') || section.querySelector('#live-title');
      (button || (trigger.isConnected ? trigger : fallback))?.focus({preventScroll:true});
    }

    const sheet = {update, restoreFocus, sending: () => sending};
    betSheet = sheet;
    amount.addEventListener('input', () => {
      error.textContent = '';
      update();
    });
    update();
    dialog.showModal();
    options.find(option => option.id === selected)?.node.focus({preventScroll:true});
    form.onsubmit = async event => {
      event.preventDefault();
      if (sending) return;
      update();
      const {stake, quote, blocked, valid} = currentBet();
      if (blocked || !valid || !Number.isFinite(quote)) return;
      error.textContent = '';
      if (needsReview) {
        needsReview = false;
        update();
        return;
      }
      sending = true;
      update();
      try {
        const response = await fetch('/api/player/live-bets', {
          method:'POST', headers:{'Content-Type':'application/json','X-Player-CSRF':viewerToken},
          body:JSON.stringify({market:marketId, selection:selected, amount:stake, multiplier:quote})
        });
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          if (response.status === 409 || response.status === 403) await refresh(true);
          throw Error(typeof data.detail === 'string' ? data.detail : 'Puntata non riuscita.');
        }
        if (betSheet === sheet && dialog.open) dialog.close();
        await refresh(true);
      } catch (failure) {
        if (betSheet === sheet && !needsReview && !currentBet().blocked) {
          error.textContent = failure.message || 'Puntata non riuscita.';
        }
      } finally {
        sending = false;
        if (betSheet === sheet && dialog.open) update();
      }
    };
  }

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
