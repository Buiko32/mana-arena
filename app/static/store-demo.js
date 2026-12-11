(function () {
  'use strict';

  const model = window.ManaStoreDemo;
  const host = document.querySelector('#admin-store');
  if (!host || !model) return;

  const key = 'mana-arena:organizer:store-demo:v1';
  const { products, cards, profiles } = model;
  const views = { catalog: 'Compra', inventory: 'Inventario', market: 'Scambi' };
  let state = readState();
  let player = 'volpe';
  let view = 'catalog';
  let notice = '';
  let simulated = null;

  function readState() {
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (saved?.players?.volpe && saved.players.corvo && Array.isArray(saved.offers)
        && Array.isArray(saved.movements)) return saved;
    } catch (_) { /* The demo remains usable when browser storage is unavailable. */ }
    return model.createDemo();
  }

  function save() {
    try { localStorage.setItem(key, JSON.stringify(state)); } catch (_) { /* In-memory fallback. */ }
  }

  function escape(text) {
    return String(text).replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[char]));
  }

  function icon(id) {
    return `<span class="store-art store-art-${id}" aria-hidden="true"></span>`;
  }

  function price(amount) {
    return `<span class="store-price">${icon('crystal')} <strong>${amount}</strong><span class="visually-hidden"> Frammenti</span></span>`;
  }

  function button(label, action, { id = '', primary = false, disabled = false } = {}) {
    return `<button type="button" class="store-button${primary ? ' store-primary' : ''}" data-store-action="${action}" data-id="${id}"${disabled ? ' disabled' : ''}>${label}</button>`;
  }

  function buyButton(id) {
    const { price: cost, name } = products[id];
    const disabled = state.players[player].balance < cost;
    const label = id === 'pack' ? `Acquista · ${cost}` : `Acquista ${price(cost)}`;
    return `<button type="button" class="store-button store-purchase${id === 'pack' ? ' store-primary' : ''}" data-store-action="buy" data-id="${id}" aria-label="Acquista ${name} per ${cost} Frammenti di prova"${disabled ? ' disabled' : ''}>${label}</button>`;
  }

  function catalog() {
    const bonuses = ['reroll', 'extra', 'elo'].map(id => `
      <article class="store-product">
        ${icon(id)}
        <div><h4>${products[id].name}</h4><p>${products[id].description}</p></div>
        ${buyButton(id)}
      </article>`).join('');
    return `
      <div class="store-catalog">
        <section class="store-pane store-bonuses" aria-labelledby="store-bonuses">
          <h3 id="store-bonuses">Bonus per le amichevoli</h3>${bonuses}
        </section>
        <section class="store-pane store-feature" aria-labelledby="store-pack">
          <div class="store-feature-product">${icon('pack')}
            <div><h3 id="store-pack">${products.pack.name}</h3>
              <p>${products.pack.description}</p>${buyButton('pack')}</div>
          </div>
          <button type="button" class="store-preview" data-store-action="preview">
            <strong>Anteprima apertura</strong>
            <span class="store-preview-scene" aria-hidden="true">${icon('torn')}<span>→</span>${icon('preview-card')}</span>
          </button>
        </section>
      </div>`;
  }

  function inventory() {
    const data = state.players[player];
    const items = ['pack', 'reroll', 'extra', 'elo'].map(id => `
      <li>${icon(id)}<strong>${products[id].name}</strong><span>×${data.inventory[id]}</span>
        ${id === 'pack' ? button(data.opening ? 'Continua apertura' : 'Apri bustina', 'open',
          { primary: true, disabled: !data.opening && !data.inventory.pack }) : ''}</li>`).join('');
    return `<div class="store-inventory-layout">
      <section class="store-pane store-inner" aria-labelledby="store-items-title">
        <h3 id="store-items-title">Oggetti</h3><ul class="store-inventory">${items}</ul>
        <div class="store-simulator"><div><h4>Simulatore amichevole</h4><p>Tira il D20 e prova il calcolo del Boost Elo.</p></div>
          ${button('Simula amichevole', 'simulate', { primary: true })}</div>
        ${simulated?.player === player ? `<p class="store-result">${summarize(simulated.result)}</p>` : ''}
      </section>
      ${collection()}
    </div>`;
  }

  function cardFace(id, status = '') {
    const card = cards[id];
    return `<div class="store-card-face" data-rarity="${card.rarity}">
      <div class="store-card-art store-card-${id}" aria-hidden="true"></div>
      <strong>${card.name}</strong><small>${card.rarity}${status ? ` · ${status}` : ''}</small>
    </div>`;
  }

  function collection() {
    const owned = state.players[player].cards;
    const slots = Object.keys(cards).map(id => {
      const count = owned[id] || 0;
      const spare = model.spareCopies(state, player, id);
      return `<article class="store-collection-slot${count ? '' : ' store-unowned'}">
        ${count ? cardFace(id) : `<div class="store-card-face store-card-unknown">${icon('crystal')}<span>Da trovare</span></div>`}
        <div class="store-card-actions"><span>${count ? `×${count}` : escape(cards[id].name)}</span>
        ${spare ? button('Vendi o scambia', 'offer', { id }) : ''}</div>
      </article>`;
    }).join('');
    return `<section class="store-pane store-inner" aria-labelledby="store-collection-title">
      <h3 id="store-collection-title" tabindex="-1">Collezione · ${Object.values(owned).filter(Boolean).length}/${Object.keys(cards).length}</h3>
      <div class="store-card-grid">${slots}</div></section>`;
  }

  function market() {
    const offers = state.offers.map(offer => {
      const sale = offer.kind === 'sale';
      const own = offer.seller === player;
      const unavailable = sale ? state.players[player].balance < offer.value
        : !model.spareCopies(state, player, offer.value);
      const id = String(offer.id);
      return `<li><div><strong>${cards[offer.card].name}</strong>
        <p>${profiles[offer.seller]} · ${sale ? `Vendita per ${offer.value} Frammenti` : `In cambio di ${cards[offer.value].name}`}</p></div>
        ${own ? button('Ritira', 'cancel-offer', { id }) : button(sale ? 'Acquista' : 'Accetta scambio', 'accept',
          { id, primary: true, disabled: unavailable })}
      </li>`;
    }).join('');
    return `<section class="store-pane store-inner"><h3>Offerte di vendita e scambio</h3>
      ${offers ? `<ul class="store-list">${offers}</ul>` : '<p>Nessuna proposta. Puoi vendere o scambiare le doppie dalla Collezione nell’Inventario.</p>'}
    </section>`;
  }

  function movements() {
    const rows = state.movements.filter(entry => entry.player === player).map(entry => {
      const amount = entry.amount;
      return `<li><span>${escape(entry.description)}</span><strong>${amount ? signed(amount) : '—'}</strong></li>`;
    }).join('');
    return rows ? `<ul class="store-list">${rows}</ul>` : '<p>Nessun movimento per questo profilo di prova.</p>';
  }

  function render(focus) {
    const panels = { catalog, inventory, market };
    const tabs = Object.entries(views).map(([id, label]) =>
      `<button type="button" data-store-action="view" data-id="${id}" aria-pressed="${id === view}">${label}</button>`).join('');
    const options = Object.entries(profiles).map(([id, name]) =>
      `<option value="${id}"${player === id ? ' selected' : ''}>${name}</option>`).join('');
    host.innerHTML = `
      <div class="store-header"><h2>Store di prova</h2>
        <button type="button" class="store-balance" data-store-action="movements" aria-haspopup="dialog">
          ${price(state.players[player].balance)}<span>Movimenti</span>
        </button>
      </div>
      <nav class="store-nav" aria-label="Sezioni dello Store di prova">${tabs}</nav>
      <p class="store-notice" role="status"${notice ? '' : ' hidden'}>${escape(notice)}</p>
      ${panels[view]()}
      <div class="store-toolbar">
        <label>Profilo di prova <select data-store-profile>${options}</select></label>
        ${button('Ripristina demo', 'reset')}
      </div>
      <dialog class="store-dialog" aria-labelledby="store-dialog-title"></dialog>`;
    if (focus) host.querySelector(focus)?.focus();
  }

  function navigate(next, focus = `[data-store-action="view"][data-id="${next}"]`) {
    view = next;
    render(focus);
  }

  function dialog(title, contents) {
    const modal = host.querySelector('.store-dialog');
    modal.innerHTML = `<h3 id="store-dialog-title">${title}</h3>
      ${button('<span aria-hidden="true">×</span><span class="visually-hidden">Chiudi</span>', 'close')}${contents}`;
    if (!modal.open) modal.showModal();
    else modal.querySelector('[data-store-action="close"]').focus();
    return modal;
  }

  function purchase() {
    const opening = state.players[player].opening;
    dialog('Bustina acquistata', `<p>La trovi anche nell’inventario.</p><div class="store-dialog-actions">
      ${button('Più tardi', 'close')}${button(opening ? 'Continua apertura' : 'Apri bustina', 'open', { primary: true })}
    </div>`);
  }

  function showOffer(id) {
    const choices = Object.entries(cards).filter(([other]) => other !== id).map(([other, card]) =>
      `<option value="${other}">${card.name}</option>`).join('');
    dialog(cards[id].name, `
      <form class="store-form" data-store-form="offer" data-card="${id}">
        <label>Proposta <select name="kind"><option value="sale">Vendi</option><option value="trade">Scambia</option></select></label>
        <label data-store-sale>Prezzo in Frammenti <input name="amount" type="number" min="1" max="999" value="20" required></label>
        <label data-store-trade hidden>Carta richiesta <select name="wanted">${choices}</select></label>
        <button type="submit" class="store-button store-primary">Pubblica proposta</button>
        <p class="store-form-error" role="alert" hidden></p>
      </form>`);
  }

  function signed(value) {
    return value > 0 ? `+${value}` : String(value).replace('-', '−');
  }

  function summarize({ rolls, chosen, eloBefore, eloAfter }) {
    return `D20 ${rolls.join(' → ')} · Vale ${chosen} · Elo ${signed(eloBefore)} → ${signed(eloAfter)}`;
  }

  function showSimulator() {
    const { extra, elo, reroll } = state.players[player].inventory;
    const modal = dialog('Simula amichevole', `
      <form class="store-form" data-store-form="simulate">
        <label class="store-check"><input name="extra" type="checkbox"${extra ? '' : ' disabled'}> D20 aggiuntivo (${extra})</label>
        <label class="store-check"><input name="boost" type="checkbox"${elo ? '' : ' disabled'}> Boost Elo +5 (${elo})</label>
        <label>Variazione Elo prima del boost <input name="elo" type="number" min="-99" max="99" step="1" value="-8" required></label>
        <div class="store-sim-dice">${button('Tira D20', 'roll', { primary: true })}
          ${button(`Usa rilancio (${reroll})`, 'reroll', { disabled: true })}</div>
        <p class="store-result" role="status" hidden></p>
        <button type="submit" class="store-button store-primary" disabled>Conferma simulazione</button>
        <p class="store-form-error" role="alert" hidden></p>
      </form>`);
    modal.querySelector('[name="elo"]').focus();
  }

  function updateDice(action, target) {
    const form = target.closest('form');
    const extra = form.elements.extra.checked;
    if (action === 'roll') {
      form.dataset.first = model.rollD20();
      if (extra) form.dataset.second = model.rollD20();
      form.elements.extra.disabled = true;
      form.elements.boost.disabled = true;
      form.querySelector('[data-store-action="reroll"]').disabled = extra || !state.players[player].inventory.reroll;
      form.querySelector('[type="submit"]').disabled = false;
    } else {
      form.dataset.second = model.rollD20();
      form.dataset.rerolled = 'true';
    }
    target.disabled = true;
    const first = Number(form.dataset.first);
    const second = Number(form.dataset.second);
    const feedback = form.querySelector('.store-result');
    feedback.hidden = false;
    feedback.textContent = second ? `D20 ${first} → ${second} · Vale ${extra ? Math.max(first, second) : second}` : `D20 ${first}`;
    form.querySelector(extra || action === 'reroll' || !state.players[player].inventory.reroll
      ? '[type="submit"]' : '[data-store-action="reroll"]').focus();
  }

  let preview = null;

  function openingData() {
    return preview || state.players[player].opening;
  }

  function openingCard(card) {
    return cardFace(card.id, card.duplicate ? 'Doppia' : 'Nuova');
  }

  function packPieces() {
    return ['body', 'cap'].map(part => `<span class="store-pack-${part}">${icon('pack')}</span>`).join('');
  }

  function setPackRotation(surface, { yaw, pitch }) {
    surface.dataset.yaw = String(yaw);
    surface.dataset.pitch = String(pitch);
    surface.style.setProperty('--pack-yaw', `${yaw}deg`);
    surface.style.setProperty('--pack-pitch', `${pitch}deg`);
    surface.toggleAttribute('data-front', Math.abs(yaw) < 55 && Math.abs(pitch) < 35);
  }

  function packRotation(surface) {
    return { yaw: Number(surface.dataset.yaw || 0), pitch: Number(surface.dataset.pitch || 0) };
  }

  function showOpening(action) {
    const opening = openingData();
    const { cards: drawn, shown } = opening;
    const complete = shown === drawn.length;
    let content;
    if (!opening.torn) {
      content = `<div class="store-pack-stage" tabindex="0" role="group"
          aria-label="Bustina 3D, ruota con le frecce" aria-describedby="store-tear-hint">
          <div class="store-pack-model store-pack-interactive" data-front data-yaw="0" data-pitch="0">
            <div class="store-pack-face store-pack-front">
              ${packPieces()}
              <button type="button" class="store-tear-seam" data-store-action="tear"
                aria-label="Apri la bustina lungo la linea di strappo" aria-describedby="store-tear-hint"></button>
            </div>
            <div class="store-pack-face store-pack-back" aria-hidden="true">
              ${icon('crystal')}<strong>MANA ARENA</strong><small>COLLEZIONE DIGITALE</small>
              <span class="store-pack-back-rule"></span><small>3 CARTE · EDIZIONE DI PROVA</small>
              <span class="store-pack-barcode"></span>
            </div>
            <span class="store-pack-face store-pack-left" aria-hidden="true"></span>
            <span class="store-pack-face store-pack-right" aria-hidden="true"></span>
            <span class="store-pack-face store-pack-top" aria-hidden="true"></span>
            <span class="store-pack-face store-pack-bottom" aria-hidden="true"></span>
          </div>
        </div>
        <p id="store-tear-hint" class="store-opening-hint">Trascina la bustina per ruotarla. Sul fronte, scorri lungo la linea tratteggiata per aprire.</p>
        <div class="store-dialog-actions store-pack-actions">
          ${button('Riporta di fronte', 'pack-reset')}
          ${button('Apri senza strappo', 'tear', { primary: true })}
        </div>`;
    } else {
      const card = drawn[shown - 1];
      const back = `<div class="store-card-face store-card-back" aria-hidden="true">${icon('crystal')}</div>`;
      const position = shown ? `Carta ${shown} di ${drawn.length}` : `${drawn.length} carte da scoprire`;
      const label = shown ? 'Rivela la prossima carta' : 'Rivela la prima carta';
      const hint = shown ? 'Tocca la carta o falla scorrere verso l’alto.' : 'Tocca la pila per scoprire la prima carta.';
      const depth = drawn.length - (shown || 1);
      const layers = Array.from({ length: depth }, (_, index) => `<div class="store-deck-layer" data-depth="${depth - index}" aria-hidden="true"></div>`).join('');
      const previous = action === 'reveal' && shown > 1
        ? `<div class="store-deck-exit" aria-hidden="true">${openingCard(drawn[shown - 2])}</div>` : '';
      const tear = action === 'tear' ? `<div class="store-pack-model store-pack-separate" aria-hidden="true">${packPieces()}</div>` : '';
      const recap = action === 'reveal-all';
      const deck = recap ? `<div class="store-opening-recap">${drawn.map(openingCard).join('')}</div>` : `
        <div class="store-deck-stage">
          <div class="store-deck${action === 'tear' ? ' store-deck-rise' : ''}">
            ${layers}
            <div class="store-deck-top${action === 'reveal' && shown === 1 ? ' store-card-turn' : action === 'reveal' ? ' store-card-enter' : ''}">${card ? openingCard(card) : back}</div>
            ${previous}
            ${complete ? '' : `<button type="button" class="store-deck-touch" data-store-action="reveal" aria-label="${label}" aria-describedby="store-card-position store-card-hint"></button>`}
          </div>${tear}
        </div>`;
      content = `<p id="store-card-position" class="store-opening-count">${recap ? 'Carte della bustina' : position}</p>
        ${deck}
        <p class="visually-hidden" aria-live="polite">${card && !recap ? `${cards[card.id].name}, ${cards[card.id].rarity}, ${card.duplicate ? 'doppia' : 'nuova'}` : ''}</p>
        ${complete ? '' : `<p id="store-card-hint" class="store-opening-hint">${hint}</p>`}
        <div class="store-dialog-actions">
          ${complete ? button(preview ? 'Fine anteprima' : 'Vai alla collezione', 'finish', { primary: true })
            : button('Mostra tutte', 'reveal-all')}
        </div>`;
    }
    const modal = dialog(preview ? 'Anteprima apertura' : 'Apertura bustina', `<div class="store-opening">${content}</div>`);
    modal.querySelector('.store-pack-stage, .store-deck-touch, .store-opening .store-primary')?.focus({ preventScroll: true });
  }

  function advanceOpening(action) {
    const opening = openingData();
    if (!opening || (action === 'tear' ? opening.torn : !opening.torn)) return;
    if (action === 'tear') opening.torn = true;
    else opening.shown = action === 'reveal-all' ? opening.cards.length : Math.min(opening.shown + 1, opening.cards.length);
    if (!preview) save();
    showOpening(action);
  }

  function close() {
    preview = null;
    clearGesture();
    host.querySelector('dialog')?.close();
  }

  function handleAction(action, id, target) {
    switch (action) {
      case 'view': notice = ''; navigate(id); break;
      case 'movements': dialog('Movimenti dei frammenti di prova', movements()); break;
      case 'buy':
        model.buy(state, player, id);
        save();
        notice = `Acquistato · ${products[id].name}`;
        render(`[data-store-action="buy"][data-id="${id}"]:enabled`);
        if (id === 'pack') purchase();
        break;
      case 'open':
        model.openPack(state, player);
        save();
        showOpening();
        break;
      case 'preview':
        preview = { cards: [{ id: 'fox', duplicate: false }, { id: 'die', duplicate: true },
          { id: 'crown', duplicate: false }], torn: false, shown: 0 };
        showOpening();
        break;
      case 'pack-reset': {
        const surface = host.querySelector('.store-pack-interactive');
        if (surface) {
          clearGesture();
          setPackRotation(surface, { yaw: 0, pitch: 0 });
        }
        break;
      }
      case 'tear':
      case 'reveal':
      case 'reveal-all': advanceOpening(action); break;
      case 'finish': {
        const wasPreview = Boolean(preview);
        close();
        if (!wasPreview) {
          model.finishPack(state, player);
          save();
          notice = 'Le tre carte sono nella collezione.';
          navigate('inventory', '#store-collection-title');
        }
        break;
      }
      case 'offer': showOffer(id); break;
      case 'accept':
        model.acceptOffer(state, player, Number(id));
        save();
        notice = 'Proposta completata.';
        navigate('market');
        break;
      case 'cancel-offer':
        model.cancelOffer(state, player, Number(id));
        save();
        notice = 'Proposta ritirata.';
        navigate('market');
        break;
      case 'simulate': showSimulator(); break;
      case 'roll':
      case 'reroll': updateDice(action, target); break;
      case 'reset':
        dialog('Ripristina la demo?', '<p>Riparti dai saldi e dalle collezioni iniziali dei due profili di prova.</p>'
          + `<div class="store-dialog-actions">${button('Annulla', 'close')}${button('Ripristina demo', 'confirm-reset', { primary: true })}</div>`);
        break;
      case 'confirm-reset':
        close();
        state = model.createDemo();
        player = 'volpe';
        simulated = null;
        save();
        notice = 'Demo ripristinata.';
        navigate('catalog');
        break;
      case 'close': close(); break;
    }
  }

  host.addEventListener('click', event => {
    const target = event.target.closest('[data-store-action]');
    if (!target || host.hidden || host.closest('#admin-workspace').hidden) return;
    if (event.detail > 0 && target.matches('.store-tear-seam, .store-deck-touch')) return;
    try {
      handleAction(target.dataset.storeAction, target.dataset.id, target);
    } catch (error) {
      close();
      notice = error.message;
      render('[aria-pressed="true"]');
    }
  });

  host.addEventListener('change', event => {
    if (event.target.matches('[data-store-profile]')) {
      player = event.target.value;
      notice = '';
      render('[data-store-profile]');
    } else if (event.target.matches('[data-store-form="offer"] [name="kind"]')) {
      const form = event.target.form;
      const sale = event.target.value === 'sale';
      form.querySelector('[data-store-sale]').hidden = !sale;
      form.querySelector('[data-store-trade]').hidden = sale;
      form.elements.amount.disabled = !sale;
    }
  });

  host.addEventListener('submit', event => {
    const form = event.target;
    const kind = form.dataset.storeForm;
    if (!kind) return;
    event.preventDefault();
    try {
      if (kind === 'offer') {
        const type = form.elements.kind.value;
        model.offerCard(state, player, form.dataset.card, type,
          type === 'sale' ? form.elements.amount.valueAsNumber : form.elements.wanted.value);
        notice = 'Proposta pubblicata.';
      } else {
        const dice = form.elements.extra.checked ? 'extra' : form.dataset.rerolled ? 'reroll' : 'none';
        const result = model.simulate(state, player, {
          dice, first: Number(form.dataset.first), second: Number(form.dataset.second) || undefined,
          useBoost: form.elements.boost.checked, elo: form.elements.elo.valueAsNumber,
        });
        simulated = { player, result };
        notice = 'Amichevole simulata.';
      }
      close();
      save();
      navigate(kind === 'offer' ? 'market' : 'inventory');
    } catch (error) {
      const message = form.querySelector('.store-form-error');
      message.hidden = false;
      message.textContent = error.message;
    }
  });

  let gesture = null;

  function clearGesture() {
    if (!gesture) return;
    gesture.surface.style.removeProperty('--tear-progress');
    gesture.surface.style.removeProperty('--cap-lift');
    gesture.surface.style.removeProperty('--card-drag');
    delete gesture.surface.dataset.dragging;
    gesture = null;
  }

  // Suppress iOS's long-press selection/callout only on the interactive surfaces.
  for (const type of ['contextmenu', 'selectstart', 'dragstart']) {
    host.addEventListener(type, event => {
      if (event.target.closest('.store-pack-stage, .store-deck-touch')) event.preventDefault();
    });
  }

  host.addEventListener('keydown', event => {
    if (!event.target.matches('.store-pack-stage')) return;
    const steps = { ArrowLeft: [-45, 0], ArrowRight: [45, 0],
      ArrowUp: [0, -45], ArrowDown: [0, 45] };
    const delta = steps[event.key];
    if (!Array.isArray(delta)) return;
    const surface = event.target.querySelector('.store-pack-interactive');
    if (!surface) return;
    event.preventDefault();
    const { yaw, pitch } = packRotation(surface);
    setPackRotation(surface, model.rotatePack(yaw, pitch, ...delta));
  });

  host.addEventListener('pointerdown', event => {
    const target = event.target.closest('.store-tear-seam, .store-deck-touch, .store-pack-stage');
    if (!target || !event.isPrimary || event.button !== 0 || gesture) return;
    const tear = target.classList.contains('store-tear-seam');
    const rotate = target.classList.contains('store-pack-stage');
    const surface = rotate ? target.querySelector('.store-pack-interactive')
      : tear ? target.closest('.store-pack-interactive') : target.parentElement;
    if (!surface) return;
    event.preventDefault();
    const { left, right } = target.getBoundingClientRect();
    gesture = { id: event.pointerId, tear, rotate, surface, left, right,
      x: event.clientX, y: event.clientY, rotation: rotate ? packRotation(surface) : null };
    surface.dataset.dragging = '';
    if (tear) surface.dataset.direction = event.clientX <= (left + right) / 2 ? 'right' : 'left';
    target.setPointerCapture(event.pointerId);
  });
  host.addEventListener('pointermove', event => {
    if (gesture?.id !== event.pointerId) return;
    event.preventDefault();
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (gesture.rotate) {
      const { yaw, pitch } = gesture.rotation;
      setPackRotation(gesture.surface, model.rotatePack(yaw, pitch, dx, dy));
    } else if (gesture.tear) {
      const progress = model.tearProgress(gesture.x, event.clientX, gesture.left, gesture.right);
      gesture.surface.style.setProperty('--tear-progress', `${progress * 100}%`);
      gesture.surface.style.setProperty('--cap-lift', `${progress * -7}px`);
    } else {
      gesture.surface.style.setProperty('--card-drag', `${Math.max(-65, Math.min(0, dy))}px`);
    }
  });
  host.addEventListener('pointerup', event => {
    if (gesture?.id !== event.pointerId) return;
    const { tear, rotate, surface, rotation, left, right, x, y } = gesture;
    const dx = event.clientX - x;
    const dy = event.clientY - y;
    if (rotate) {
      setPackRotation(surface, model.rotatePack(rotation.yaw, rotation.pitch, dx, dy));
    }
    clearGesture();
    if (rotate) return;
    if (tear && Math.abs(dy) <= 48 && model.tearProgress(x, event.clientX, left, right) >= .85) {
      advanceOpening('tear');
    } else if (!tear && (dy <= -45 || Math.hypot(dx, dy) <= 12)) {
      advanceOpening('reveal');
    }
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    host.addEventListener(type, event => {
      if (gesture?.id === event.pointerId) clearGesture();
    });
  }
  host.addEventListener('cancel', () => { preview = null; clearGesture(); }, true);

  const workspace = host.closest('#admin-workspace');
  new MutationObserver(() => {
    if (workspace.hidden) close();
  }).observe(workspace, { attributeFilter: ['hidden'] });

  window.addEventListener('storage', event => {
    if (event.key !== key) return;
    close();
    state = readState();
    if (host.hasChildNodes()) {
      notice = 'Dati di prova aggiornati.';
      render();
    }
  });

  window.openAdminStoreDemo = () => {
    if (workspace.hidden || host.hidden) return;
    if (!host.hasChildNodes()) render();
  };
})();
