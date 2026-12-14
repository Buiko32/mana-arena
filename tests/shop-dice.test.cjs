const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

test('each D20 face stops upright at the center of the projection',()=>{
  const window={};
  vm.runInNewContext(fs.readFileSync('app/static/life-d20.js','utf8'),{window});
  for(let result=1;result<=20;result++){
    const center=[];
    const context=new Proxy({
      createLinearGradient(){return {addColorStop(){}};},
      createRadialGradient(){return {addColorStop(){}};},
      transform(a,b,c,d,x,y){this.front=Math.hypot(x,y)<.001 && a>.99 && d>.99;},
      fillText(n){if(this.front)center.push(+n);}
    },{get:(obj,key)=>obj[key]??(()=>{})});
    window.ArenaDie.paint({getContext:()=>context},result);
    assert.deepEqual(center,[result]);
  }
});

test('reroll replaces, bonuses cap at 20 and extra dice preserve the best face',()=>{
  const window={};
  const source=fs.readFileSync('app/static/life-bonuses.js','utf8')
    .replace('window.ArenaBonuses={','window.ArenaBonuses={applyRoll,');
  vm.runInNewContext(source,{window});
  const {applyRoll}=window.ArenaBonuses;
  assert.equal(applyRoll(17,'reroll',[2]),2);
  assert.equal(applyRoll(19,'plus',[]),20);
  assert.equal(applyRoll(3,'floor',[]),8);
  assert.equal(applyRoll(15,'double',[1]),15);
  assert.equal(applyRoll(3,'triple',[16,10]),16);
  assert.equal(applyRoll(9,'win5',[]),9);
});

test('seats decide independently and only the final confirmation resolves the table', async()=>{
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  function element(tag){
    return {tag,children:[],isConnected:true,setAttribute(){},
      append(...nodes){this.children.push(...nodes);},
      replaceChildren(){this.children=[];},
      remove(){this.isConnected=false;}};
  }
  for(const useBonus of [true,false]){
    const seats=[element('seat'),element('seat')];
    const root={querySelectorAll:()=>seats,querySelector:s=>s==='.dice-choice'?null:element('div')};
    const calls=[];
    const window={ArenaDie:{paint(){}},shopIcon:()=>'<svg/>',ShopPartner:{artwork:()=>element('img')},ShopPreview:{
      challenge:()=>({options:[1,2,3],verify:()=> 'verified'}),
      table(game,action,options){
        if(action==='options')return {owners:{a:'Ada',b:'Bruno'},available:{a:['plus','win5'],b:[]}};
        assert.equal(options.tickets.a,'verified');
        calls.push(JSON.parse(JSON.stringify(options.choices)));
        return {results:{a:{plus:[]}}};
      }
    }};
    vm.runInNewContext(fs.readFileSync('app/static/life-bonuses.js','utf8'),{
      window,document:{createElement:element}
    });
    const game={sides:['a','b'].map(id=>({members:[{id}]})),rolls:{values:[6,8],pending:true}};
    let saves=0,finished=0;
    window.ArenaBonuses.choose(game,root,()=>saves++,()=>finished++);
    await tick();
    const [a,b]=seats.map(seat=>seat.children[0].children.at(-1));
    const click=(box,label)=>box.children.find(el=>el.textContent===label).onclick({stopPropagation(){}});
    assert.equal(a.children[0].textContent,'Ada 6');
    assert.equal(a.children[0].children[0].children[0].textContent,'Bruno 8');
    assert.equal(b.children[0].textContent,'Bruno 8');
    assert.equal(b.children[0].children[0].children[0].textContent,'Ada 6');
    click(b,'Mantieni 8');
    assert.equal(b.children[1].textContent,'✓ Pronto');
    assert.equal(saves,0);
    assert.equal(calls.length,0);
    assert.equal(game.rolls.bonuses,undefined);
    if(useBonus){
      click(a,'Sì');
      assert(!a.children.some(el=>el.textContent==='Vittoria +5'));
      click(a,'+2');
      await tick();
      assert.equal(calls.length,0);
      a.children.find(el=>el.className==='bonus-partners').children[0].onclick({stopPropagation(){}});
    }else click(a,'Mantieni 6');
    await tick();
    assert.deepEqual(calls,useBonus?[{a:['plus'],b:[]}]:[]);
    assert.equal(saves,1);
    assert.equal(game.rolls.reserved,useBonus);
    assert.equal(finished,0);
    click(seats[1].children[0],'Mostra risultato finale');
    assert.equal(finished,1);
    assert.deepEqual(game.rolls.values,[useBonus?8:6,8]);
  }
});
