'use strict';

window.createBetDialog = function createBetDialog({dialog, section, marketById, marketName, betChoice, element, refresh, getMarkets, isUnavailable, getSheet, setSheet}) {
  const {mana, payout, multiplier} = window.ManaBetModel;
  function openBet(market, selection, trigger) {
    if (dialog.open || !getMarkets()?.viewer) return;
    const marketId = market.id;
    const viewerToken = getMarkets().viewer.csrf;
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
    const amountDisplay = element('label', undefined, 'live-bet-amount-value');
    amountDisplay.htmlFor = amount.id;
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
    totalRow.append(element('strong', 'Totale se vinci, puntata inclusa'), total);
    const profitRow = element('div', undefined, 'live-bet-profit');
    profitRow.append(element('span', 'Guadagno netto se vinci'), profit);
    const summary = element('div', undefined, 'live-bet-summary');
    summary.setAttribute('aria-live','polite');
    summary.append(profitRow, totalRow);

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
      return window.ManaBetModel.evaluate({
        current: marketById(marketId), viewer: getMarkets()?.viewer, selected,
        stake: amount.valueAsNumber, viewerToken, marketsUnavailable: isUnavailable()
      });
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
        const available = !isUnavailable() && current?.betting_open !== false && Number.isFinite(optionQuote);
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
      profit.textContent = estimate === null ? '—' : '+' + mana(estimate - stake);
      const notice = blocked || (needsReview ? 'Quota aggiornata. Controlla il nuovo guadagno.'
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
    setSheet(sheet);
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
        if (getSheet() === sheet && dialog.open) dialog.close();
        await refresh(true);
      } catch (failure) {
        if (getSheet() === sheet && !needsReview && !currentBet().blocked) {
          error.textContent = failure.message || 'Puntata non riuscita.';
        }
      } finally {
        sending = false;
        if (getSheet() === sheet && dialog.open) update();
      }
    };
  }


  return {openBet};
};
