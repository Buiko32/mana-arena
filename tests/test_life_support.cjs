const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('app/static/life.js','utf8').replace(
  '  window.openLifeCounter =', '  window.testSupport={supportEvents,celebrateSupport};\n  window.openLifeCounter =');
function setup(reduced=false){
  const anchors=[0,1].map(()=>({children:[],querySelector(){return null},append(node){this.children.push(node)}}));
  const node=()=>({children:[],style:{setProperty(){}},setAttribute(){},append(...children){this.children.push(...children)},remove(){this.removed=true}});
  const timers=[];
  const window={addEventListener(){},matchMedia:()=>({matches:reduced})};
  const root={querySelector:s=>({parentElement:anchors[Number(s.match(/\d+/)[0])]})};
  const document={querySelector:()=>root,addEventListener(){},createElement:node};
  vm.runInNewContext(source,{window,document,setTimeout:fn=>timers.push(fn)});
  return {api:window.testSupport,anchors,timers};
}
test('new support maps by player identity, sums updates and ignores invalid events',()=>{
  const {api}=setup();
  const sides=[{members:[{id:'a'},{id:'b'}]},{members:[{id:'c'}]}];
  const events=[{player:'b',amount:5},{player:'c',amount:20},{player:'b',amount:10},{player:'unknown',amount:100},{player:'a',amount:0}];
  assert.deepEqual(JSON.parse(JSON.stringify(api.supportEvents(sides,events))),[{index:0,amount:15},{index:1,amount:20}]);
});
test('confetti only lands at the selected life total and is cleaned up',()=>{
  const {api,anchors,timers}=setup();
  api.celebrateSupport(1,10);
  assert.equal(anchors[0].children.length,0);
  const burst=anchors[1].children[0];
  assert.match(burst.children[0].textContent,/STS sostiene! \+10 Mana/);
  assert.equal(burst.children.length,25);
  timers[0]();
  assert.equal(burst.removed,true);
});
test('reduced motion keeps the support message without particles',()=>{
  const {api,anchors}=setup(true);
  api.celebrateSupport(0,5);
  assert.equal(anchors[0].children[0].children.length,1);
});
