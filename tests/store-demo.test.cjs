const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createDemo, buy, openPack, finishPack, offerCard, acceptOffer, simulate, tearProgress, rotatePack } =
  require('../app/static/store-demo-model.js');

test('admin mounts stock management inside its authenticated workspace', () => {
  const html = fs.readFileSync(path.join(__dirname, '../app/static/index.html'), 'utf8');
  const workspace = html.split('id="admin-workspace" hidden')[1].split('</main>')[0];
  assert.match(workspace, /data-admin-tab="store"/);
  assert.match(workspace, /id="admin-store"[^>]+hidden/);
  assert.match(html, /src="\/static\/shop.js" defer/);
});

test('purchases debit the selected demo profile and reset restores the fixtures', () => {
  const state = createDemo();
  const initial = structuredClone(state);
  buy(state, 'volpe', 'pack');
  assert.equal(state.players.volpe.balance, 140);
  assert.equal(state.players.corvo.balance, 200);
  assert.equal(state.players.volpe.inventory.pack, 1);
  buy(state, 'volpe', 'pack');
  buy(state, 'volpe', 'pack');
  assert.throws(() => buy(state, 'volpe', 'pack'), /Saldo/);
  assert.equal(state.players.volpe.balance, 20);
  assert.deepEqual(createDemo(), initial);
});

test('the seam tracks the drag toward the opposite edge in either direction', () => {
  assert.equal(tearProgress(20, 20, 0, 200), 0);
  assert.equal(tearProgress(20, 110, 0, 200), 0.5);
  assert.equal(tearProgress(20, 8, 0, 200), 0);
  assert.equal(tearProgress(20, 210, 0, 200), 1);
  assert.equal(tearProgress(180, 90, 0, 200), 0.5);
  assert.equal(tearProgress(180, 0, 0, 200), 1);
});

test('an interrupted pack can be reopened without spending or adding cards twice', () => {
  const state = createDemo();
  buy(state, 'volpe', 'pack');
  const cards = openPack(state, 'volpe', () => 0);
  assert.equal(cards.length, 3);
  assert.deepEqual(cards.map(card => card.duplicate), [true, true, true]);
  const collection = structuredClone(state.players.volpe.cards);
  assert.deepEqual(openPack(state, 'volpe', () => 0.99), cards);
  assert.deepEqual(state.players.volpe.cards, collection);
  assert.equal(state.players.volpe.inventory.pack, 0);
  finishPack(state, 'volpe');
  assert.throws(() => openPack(state, 'volpe'), /bustine/);
});

test('market reserves spare copies, sells without minting and exchanges both cards', () => {
  const state = createDemo();
  const sale = offerCard(state, 'volpe', 'fox', 'sale', 30);
  assert.throws(() => offerCard(state, 'volpe', 'fox', 'sale', 30), /doppia/);
  assert.throws(() => acceptOffer(state, 'volpe', sale.id), /proposta/);
  acceptOffer(state, 'corvo', sale.id);
  assert.equal(state.players.volpe.balance, 230);
  assert.equal(state.players.corvo.balance, 170);
  assert.equal(state.players.volpe.cards.fox, 1);
  assert.throws(() => acceptOffer(state, 'corvo', sale.id), /proposta/);

  const trade = offerCard(state, 'volpe', 'die', 'trade', 'owl');
  acceptOffer(state, 'corvo', trade.id);
  assert.equal(state.players.volpe.cards.owl, 1);
  assert.equal(state.players.corvo.cards.die, 1);
  assert.equal(state.players.corvo.cards.owl, 1);
});

test('D20 modes differ and the Elo boost applies to the simulated result only', () => {
  const state = createDemo();
  for (const item of ['reroll', 'extra', 'elo']) buy(state, 'volpe', item);
  let result = simulate(state, 'volpe', { dice: 'reroll', first: 19, useBoost: true, elo: -3 }, () => 0);
  assert.deepEqual(result, { rolls: [19, 1], chosen: 1, eloBefore: -3, eloAfter: 0 });
  result = simulate(state, 'volpe', { dice: 'extra', useBoost: false, elo: 8 }, () => 0.4);
  assert.deepEqual(result, { rolls: [9, 9], chosen: 9, eloBefore: 8, eloAfter: 8 });
  assert.equal(state.players.volpe.inventory.elo, 0);
  assert.equal(state.players.volpe.inventory.reroll, 0);
  assert.equal(state.players.volpe.inventory.extra, 0);
});

test('pack rotation wraps through the rear and clamps pitch without resetting orientation', () => {
  assert.deepEqual(rotatePack(0, 0, 100, 100), { yaw: 65, pitch: -65 });
  assert.deepEqual(rotatePack(170, 0, 40, 0), { yaw: -164, pitch: 0 });
  assert.deepEqual(rotatePack(-170, 0, -40, 0), { yaw: 164, pitch: 0 });
  assert.deepEqual(rotatePack(65, -65, 0, -300), { yaw: 65, pitch: 65 });
  assert.deepEqual(rotatePack(-164, 20, 0, 0), { yaw: -164, pitch: 20 });
});

test('pack preview provides six faces, native touch suppression and a gesture-free opening', () => {
  const js = fs.readFileSync(path.join(__dirname, '../app/static/store-demo.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../app/static/store-demo.css'), 'utf8');
  for (const face of ['front', 'back', 'left', 'right', 'top', 'bottom']) {
    assert.match(js, new RegExp('store-pack-face store-pack-' + face));
  }
  assert.match(css, /transform-style: preserve-3d/);
  assert.match(css, /-webkit-touch-callout: none/);
  assert.match(css, /-webkit-user-select: none/);
  assert.match(js, /'contextmenu', 'selectstart', 'dragstart'/);
  assert.match(js, /'Apri senza strappo', 'tear'/);
  assert.match(js, /if \(rotate\) return;/);
});
