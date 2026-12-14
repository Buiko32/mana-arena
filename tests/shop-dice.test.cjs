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
