const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('app/static/life.js','utf8').replace(
  '  window.openLifeCounter =', '  window.testSupport={supportEvents,celebrateSupport,start(sides,format){game={session_id:"match",format,sides};pollSupport();}};\n  window.openLifeCounter =');
function setup(reduced=false, responses=[]){
  const anchors=[0,1].map(()=>({children:[],querySelector(){return null},append(node){this.children.push(node)}}));
  const node=()=>({children:[],style:{setProperty(){}},setAttribute(){},append(...children){this.children.push(...children)},remove(){this.removed=true}});
  const timers=[];
  const window={addEventListener(){},matchMedia:()=>({matches:reduced})};
  const root={querySelector:s=>s==='.life-table'?{}:{parentElement:anchors[Number(s.match(/\d+/)[0])]}};
  const document={querySelector:()=>root,addEventListener(){},createElement:node,visibilityState:'visible'};
  const requests=[], vibrations=[];
  vm.runInNewContext(source,{
    window,document,location:{pathname:'/segnavita',hash:''},
    navigator:{vibrate:pattern=>vibrations.push(Array.from(pattern))},
    fetch:async url=>{requests.push(url);return {ok:true,json:async()=>responses.shift()};},
    setTimeout:fn=>timers.push(fn),clearTimeout(){}
  });
  return {api:window.testSupport,anchors,timers,requests,vibrations};
}
test('new support maps to the backed side and keeps each bettor and amount',()=>{
  const {api}=setup();
  const sides=[{members:[{id:'a'},{id:'b'}]},{members:[{id:'c'}]}];
  const events=[{player:'b',name:'Marco',amount:5},{player:'c',amount:20},
    {player:'b',name:'Giulia',amount:10},{player:'unknown',amount:100},{player:'a',amount:0}];
  assert.deepEqual(JSON.parse(JSON.stringify([...api.supportEvents(sides,events)])),[
    [0,['Marco ha puntato 5 Mana','Giulia ha puntato 10 Mana']],
    [1,['Uno spettatore ha puntato 20 Mana']]
  ]);
});
test('confetti only lands at the selected life total and is cleaned up',()=>{
  const {api,anchors,timers}=setup();
  api.celebrateSupport(1,['Marco ha puntato 10 Mana','Giulia ha puntato 5 Mana']);
  assert.equal(anchors[0].children.length,0);
  const burst=anchors[1].children[0];
  assert.deepEqual(burst.children[0].children.map(line=>line.textContent),[
    'Marco ha puntato 10 Mana','Giulia ha puntato 5 Mana'
  ]);
  assert.equal(burst.children.length,25);
  timers[0]();
  assert.equal(burst.removed,true);
});
test('reduced motion keeps the support message without particles',()=>{
  const {api,anchors}=setup(true);
  api.celebrateSupport(0,['Marco ha puntato 5 Mana']);
  assert.equal(anchors[0].children[0].children.length,1);
});

test('polling celebrates a new live bet on the backed side and vibrates once',async()=>{
  const {api,anchors,timers,requests,vibrations}=setup(false,[
    {cursor:12,events:[{player:'b',name:'Marco',amount:5}]},
    {cursor:12,events:[]}
  ]);
  api.start([{members:[{id:'a'},{id:'teammate'}]},{members:[{id:'b'}]}],'team');
  await timers.shift()();
  assert.equal(anchors[0].children.length,0);
  assert.equal(anchors[1].children[0].children.length,25);
  assert.equal(anchors[1].children[0].children[0].children[0].textContent,'Marco ha puntato 5 Mana');
  assert.deepEqual(vibrations,[[35,45,35]]);
  await timers.pop()();
  assert.deepEqual(requests,['/api/life/live/match/support','/api/life/live/match/support?after=12']);
  assert.equal(anchors[1].children.length,1);
  assert.equal(vibrations.length,1);
});
