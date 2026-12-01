(function () {
  'use strict';

  const products = {
    reroll: { name: 'Rilancio D20', price: 15, description: 'Il secondo tiro sostituisce il primo' },
    extra: { name: 'D20 aggiuntivo', price: 25, description: 'Tira due dadi e tieni il più alto' },
    elo: { name: 'Boost Elo +5', price: 40, description: 'Attivalo prima della partita' },
    pack: { name: 'Bustina di prova', price: 60, description: '3 carte digitali' },
  };
  const cards = {
    fox: { name: 'Volpe del cristallo', rarity: 'Rara', weight: 12 },
    die: { name: 'Dado della Forgia', rarity: 'Comune', weight: 30 },
    crown: { name: 'Corona di Mana', rarity: 'Leggendaria', weight: 4 },
    owl: { name: 'Custode della notte', rarity: 'Comune', weight: 28 },
    moss: { name: 'Antico del muschio', rarity: 'Comune', weight: 18 },
    phoenix: { name: 'Fenice di brace', rarity: 'Rara', weight: 8 },
  };
  const profiles = { volpe: 'Volpe', corvo: 'Corvo' };

  function createDemo() {
    const player = (collection) => ({
      balance: 200, inventory: { reroll: 0, extra: 0, elo: 0, pack: 0 },
      cards: collection, opening: null,
    });
    return {
      players: { volpe: player({ fox: 2, die: 2 }), corvo: player({ owl: 2, moss: 2 }) },
      offers: [], movements: [], nextOffer: 1,
    };
  }

  function log(state, player, description, amount) {
    state.movements.unshift({ player, description, amount });
  }

  function buy(state, id, item) {
    const player = state.players[id];
    const product = products[item];
    if (player.balance < product.price) throw new Error('Saldo di prova insufficiente.');
    player.balance -= product.price;
    player.inventory[item] += 1;
    log(state, id, `Acquisto · ${product.name}`, -product.price);
  }

  function weightedCard(random) {
    let remaining = random() * 100;
    for (const [id, card] of Object.entries(cards)) {
      remaining -= card.weight;
      if (remaining < 0) return id;
    }
    return 'phoenix';
  }

  function openPack(state, id, random = Math.random) {
    const player = state.players[id];
    if (player.opening) return player.opening.cards;
    if (!player.inventory.pack) throw new Error('Non hai bustine da aprire.');
    player.inventory.pack -= 1;
    const revealed = Array.from({ length: 3 }, () => {
      const card = weightedCard(random);
      const count = player.cards[card] || 0;
      player.cards[card] = count + 1;
      return { id: card, duplicate: count > 0 };
    });
    player.opening = { cards: revealed, torn: false, shown: 0 };
    log(state, id, 'Apertura bustina · 3 carte', 0);
    return revealed;
  }

  function finishPack(state, id) {
    state.players[id].opening = null;
  }

  function spareCopies(state, player, card) {
    const reserved = state.offers.filter(offer => offer.seller === player && offer.card === card).length;
    return Math.max(0, (state.players[player].cards[card] || 0) - 1 - reserved);
  }

  function offerCard(state, seller, card, kind, value) {
    if (!spareCopies(state, seller, card)) throw new Error('Nessuna copia doppia disponibile.');
    const valid = kind === 'sale' ? Number.isInteger(value) && value >= 1 && value <= 999
      : kind === 'trade' && Object.hasOwn(cards, value) && card !== value;
    if (!valid) throw new Error('Controlla i dati della proposta.');
    const offer = { id: state.nextOffer++, seller, card, kind, value };
    state.offers.push(offer);
    return offer;
  }

  function cancelOffer(state, seller, id) {
    state.offers = state.offers.filter(offer => offer.id !== id || offer.seller !== seller);
  }

  function moveCard(from, to, card) {
    from.cards[card] -= 1;
    to.cards[card] = (to.cards[card] || 0) + 1;
  }

  function acceptOffer(state, id, offerId) {
    const offer = state.offers.find(item => item.id === offerId && item.seller !== id);
    if (!offer) throw new Error('Questa proposta non è disponibile.');
    const { seller: sellerId, card, kind, value } = offer;
    const buyer = state.players[id];
    const seller = state.players[sellerId];
    if (kind === 'sale') {
      if (buyer.balance < value) throw new Error('Saldo di prova insufficiente.');
      buyer.balance -= value;
      seller.balance += value;
      log(state, id, `Acquisto dal mercato · ${cards[card].name}`, -value);
      log(state, sellerId, `Vendita · ${cards[card].name}`, value);
    } else {
      if (!spareCopies(state, id, value)) throw new Error('Non hai una copia doppia disponibile della carta richiesta.');
      moveCard(buyer, seller, value);
      log(state, id, `Scambio · ricevuta ${cards[card].name}`, 0);
      log(state, sellerId, `Scambio · ricevuta ${cards[value].name}`, 0);
    }
    moveCard(seller, buyer, card);
    cancelOffer(state, sellerId, offerId);
  }

  function rollD20(random = Math.random) {
    return 1 + Math.floor(random() * 20);
  }

  function tearProgress(start, current, left, right) {
    const destination = start <= (left + right) / 2 ? right : left;
    return Math.min(1, Math.max(0, (current - start) / (destination - start)));
  }

  // Pixel deltas, not elapsed time: a finger and a mouse rotate the same solid.
  function rotatePack(yaw, pitch, dx, dy) {
    const nextYaw = yaw + dx * .65;
    return {
      yaw: ((nextYaw + 180) % 360 + 360) % 360 - 180,
      pitch: Math.max(-65, Math.min(65, pitch - dy * .65)),
    };
  }

  function simulate(state, id, { dice, first, second, useBoost, elo }, random = Math.random) {
    const player = state.players[id];
    if (dice !== 'none' && !player.inventory[dice]) throw new Error('Il bonus D20 non è in inventario.');
    if (useBoost && !player.inventory.elo) throw new Error('Il Boost Elo non è in inventario.');
    if (dice === 'reroll' && (!Number.isInteger(first) || first < 1 || first > 20)) {
      throw new Error('Tira prima il D20.');
    }
    const rolls = [first ?? rollD20(random)];
    if (dice !== 'none') rolls.push(second ?? rollD20(random));
    const chosen = dice === 'extra' ? Math.max(...rolls) : rolls.at(-1);
    const eloAfter = useBoost && elo !== 0 ? (elo < 0 ? Math.min(0, elo + 5) : elo + 5) : elo;
    if (dice !== 'none') {
      player.inventory[dice] -= 1;
      log(state, id, `Utilizzo · ${products[dice].name}`, 0);
    }
    if (useBoost) {
      player.inventory.elo -= 1;
      log(state, id, 'Utilizzo · Boost Elo +5', 0);
    }
    return { rolls, chosen, eloBefore: elo, eloAfter };
  }

  const api = { products, cards, profiles, createDemo, buy, openPack, finishPack, spareCopies,
    offerCard, cancelOffer, acceptOffer, rollD20, simulate, tearProgress, rotatePack };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.ManaStoreDemo = api;
})();
