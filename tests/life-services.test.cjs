const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function load(name, env) {
  const window = {addEventListener() {}};
  vm.runInNewContext(fs.readFileSync('app/static/life-' + name + '.js', 'utf8'), {window, ...env});
  return window;
}

function storageFixture() {
  const data = new Map();
  const errors = [];
  const localStorage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key)
  };
  const storage = load('storage', {localStorage}).createLifeStorage(error => errors.push(error));
  return {storage, data, errors};
}

test('existing draft and pending results survive independent updates', () => {
  const {storage, data} = storageFixture();
  data.set('mana-life-draft-v1', '{"session_id":"playing"}');
  data.set('mana-life-outbox-v1', '[{"session_id":"first"}]');
  assert.equal(storage.restore().session_id, 'playing');
  const sent = storage.outbox()[0];
  storage.enqueue({session_id: 'second'});
  assert.ok(storage.acknowledge(sent.session_id));
  storage.clearDraft();
  assert.equal(storage.restore(), null);
  assert.equal(data.get('mana-life-outbox-v1'), '[{"session_id":"second"}]');
});

test('unreadable outbox cannot be overwritten by a new result', () => {
  const {storage, data, errors} = storageFixture();
  for (const raw of ['[', 'null', '{}']) {
    data.set('mana-life-outbox-v1', raw);
    assert.equal(storage.enqueue({session_id: 'new'}), false);
    assert.equal(data.get('mana-life-outbox-v1'), raw);
    assert.match(errors.at(-1), /illeggibile/);
  }
});

test('repeated saves are idempotent and conflicting results are rejected', () => {
  const {storage} = storageFixture();
  const game = {session_id:'a', winner:0};
  assert.ok(storage.enqueue(game));
  assert.ok(storage.enqueue(game));
  assert.equal(storage.enqueue({...game, winner:1}), false);
  assert.equal(storage.outbox().length, 1);
  assert.equal(storage.outbox()[0].winner, 0);
});

function liveFixture(fetch) {
  const game = {session_id:'a/b', format:'duel', sides:[{life:20, initial:20, members:[{name:'Ada'}]}]};
  const navigator = {onLine: true};
  let timer;
  const api = load('live', {
    navigator, fetch,
    setTimeout: fn => { timer = fn; },
    clearTimeout: () => { timer = undefined; }
  }).createLifePublisher(() => game);
  return {game, api, navigator, tick: () => timer?.()};
}

test('offline cancellation supersedes stale snapshots on reconnect', async () => {
  const calls = [];
  const {api, navigator, tick} = liveFixture(async (...args) => calls.push(args));
  navigator.onLine = false;
  api.schedule(0);
  tick();
  await api.stop(true);
  tick();
  assert.equal(calls.length, 0);
  navigator.onLine = true;
  await api.flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], '/api/life/live/a%2Fb?cancel=true');
  assert.equal(calls[0][1].method, 'DELETE');
});

test('slow network serializes updates and sends only the latest pending score', async () => {
  const requests = [];
  let release;
  const {api, game, tick} = liveFixture((url, request) => {
    requests.push(request);
    if (requests.length === 1) return new Promise(resolve => { release = resolve; });
  });
  api.schedule(0);
  for (const life of [20, 19, 18]) {
    game.sides[0].life = life;
    tick();
  }
  assert.equal(requests.length, 1);
  release();
  await new Promise(setImmediate);
  assert.deepEqual(requests.map(r => JSON.parse(r.body).sides[0].life), [20, 18]);
  await api.stop();
  assert.equal(requests.at(-1).method, 'DELETE');
});

test('a late wake lock is released if the table is no longer visible', async () => {
  let released = 0;
  const document = {visibilityState:'visible', addEventListener() {}};
  const navigator = {wakeLock:{request:async () => ({release:async () => { released++; }})}};
  const screen = load('screen', {document, navigator, location:{pathname:'/segnavita'}})
    .createLifeScreen({querySelector: () => ({})});
  const pending = screen.syncScreenLock();
  document.visibilityState = 'hidden';
  await pending;
  assert.equal(released, 1);
});
