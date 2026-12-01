const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname,'../app/static/live-arena.js'),'utf8');
class Node {
  constructor(tag) {
    this.tag=tag; this.children=[]; this.dataset={}; this.className=''; this.textContent=''; this.open=false;
    const values=new Map();
    this.style={setProperty:(key,value)=>values.set(key,value),getPropertyValue:key=>values.get(key)};
  }
  append(...nodes){this.children.push(...nodes)}
  replaceChildren(...nodes){this.children=nodes}
  setAttribute(){}
  addEventListener(){}
  getBoundingClientRect(){return {left:0,top:0,width:300,height:200,bottom:200}}
  querySelectorAll(selector){
    const found=[];
    for(const child of this.children){
      if(child.className.split(' ').includes(selector.slice(1)))found.push(child);
      found.push(...child.querySelectorAll(selector));
    }
    return found;
  }
  querySelector(selector){return this.querySelectorAll(selector)[0] || null}
  get text(){return this.textContent + this.children.map(child=>child.text).join(' ')}
}
function setup(reduced=false){
  const window={matchMedia:()=>({matches:reduced})};
  const document={hidden:false,createElement:tag=>new Node(tag)};
  vm.runInNewContext(source,{window,document,Intl});
  return {arena:window.ManaLiveArena,host:new Node('div')};
}
const market={id:'match',players:['a','b'],names:['Anna','Bruno'],totals:[10,30],counts:[1,2],recent:[]};
const game={sides:[{members:[{id:'b',name:'Bruno'}],life:17},{members:[{id:'a',name:'Anna'}],life:20}],prediction:[55,45]};
test('support follows player id even when live side order differs',()=>{
  const {arena,host}=setup();
  arena.render(host,market,game,{},id=>id);
  const stats=host.querySelectorAll('.arena-distribution-side');
  assert.match(stats[0].text,/75%.*Bruno.*30 frammenti/);
  assert.match(stats[1].text,/25%.*Anna.*10 frammenti/);
  assert.match(host.text,/♥ 17 PV/);
  assert.equal(host.querySelectorAll('.arena-gem').length,0);
  arena.render(host,{...market,totals:[15,30]},game,{},id=>id);
  const gems=host.querySelectorAll('.arena-gem');
  assert.ok(gems.length>0);
  assert.equal(gems[0].style.getPropertyValue('--energy'),'#47e1e2');
  arena.render(host,{...market,totals:[15,30]},game,{},id=>id);
  assert.equal(host.querySelectorAll('.arena-gem').length,gems.length);
});
test('pre-live, zero totals, stale updates and reduced motion are safe',()=>{
  const {arena,host}=setup(true);
  arena.render(host,{...market,totals:[0,0],counts:[0,0]},null,{},id=>id);
  assert.match(host.text,/Nessuna puntata registrata/);
  arena.render(host,market,game,{b:{name:'Arcanis',archetype:'ombra',theme:'verde',frame:'argento'}},id=>id,true);
  assert.match(host.text,/Arcanis/);
  assert.match(host.text,/Dati non aggiornati/);
  assert.equal(host.querySelectorAll('.arena-gem').length,0);
  arena.render(host,market,game,{},id=>id);
  arena.render(host,{...market,totals:[20,40]},game,{},id=>id);
  assert.equal(host.querySelectorAll('.arena-gem').length,0);
});
