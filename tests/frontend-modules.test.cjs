const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function load(name, env = {}) {
  const window = {};
  vm.runInNewContext(fs.readFileSync('app/static/' + name + '.js', 'utf8'), {window, ...env});
  return window;
}

const model = load('live-bet-model').ManaBetModel;
const bet = {
  viewer: {balance: 24, csrf: 'session'}, viewerToken: 'session',
  current: {players:['a', 'b'], quotes:[145, 250]}, selected:'b', stake:15
};

test('live market uses the selected player, current balance and whole fragments', () => {
  const result = model.evaluate(bet);
  assert.equal(result.quote, 250);
  assert.equal(result.max, 20);
  assert.equal(result.blocked, '');
  assert.equal(model.payout(15, 145), 21);
  for (const stake of [NaN, 0, 3, 5.5, 11, 25]) {
    assert.equal(model.evaluate({...bet, stake}).valid, false);
  }
  for (const stake of [5, 10, 15, 20]) {
    assert.equal(model.evaluate({...bet, stake}).valid, true);
  }
});

test('stale or ineligible bets remain blocked even with a valid amount', () => {
  for (const changes of [
    {marketsUnavailable:true}, {viewerToken:'old'}, {viewer:null}, {selected:'missing'},
    {current:null}, ...[{participant:true}, {own:true}, {betting_open:false}, {quotes:[100,null]}]
      .map(value => ({current:{...bet.current, ...value}}))
  ]) assert.ok(model.evaluate({...bet, ...changes}).blocked);
});

test('bracket draws once per frame and measures each node once for all its edges', () => {
  const frames = [], paths = [];
  let reads = 0;
  const nodes = ['a','b','c'].map(graphKey => ({
    dataset:{graphKey}, getBoundingClientRect() { reads++; return {left:0, right:50, top:1, height:50}; }
  }));
  const canvas = {
    closest:()=>null, classList:{contains:()=>false},
    getAttribute:()=>JSON.stringify([{from:'a',to:'c'},{from:'b',to:'c'}]),
    getBoundingClientRect:()=>({left:0,top:0})
  };
  const document = {
    querySelectorAll:()=>[canvas],
    createDocumentFragment:()=>({append:path=>paths.push(path)}),
    createElementNS:()=>({setAttribute(){}})
  };
  const {createTournamentGraphs} = load('tournament-graphs', {document, requestAnimationFrame:fn=>frames.push(fn)});
  const {scheduleGraphConnections} = createTournamentGraphs({
    $$:()=>nodes, $:()=>({replaceChildren(){}, setAttribute(){}, append(){}})
  });
  scheduleGraphConnections();
  scheduleGraphConnections();
  assert.equal(frames.length,1);
  frames.shift()();
  assert.equal(paths.length,2);
  assert.equal(reads,3);
  scheduleGraphConnections();
  assert.equal(frames.length,1);
});
