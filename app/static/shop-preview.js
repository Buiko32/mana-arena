// Isolated adapter. No requests to the shop, player or game APIs.
(() => {
  'use strict';
  const items=JSON.parse(document.getElementById('demo-items').textContent);
  const state={items,balance:500,rank:6,owner_name:'Ada · Prova',player:'ada',trusted:true,
    missions:[{key:'five',title:'Cinque scintille',target:5}],events:[],reset:Date.now()+306000000};
  for(const key of ['reroll','double','triple'])items[key].qty=1;
  const $=s=>document.querySelector(s);
  function update(){
    $('#wallet').textContent=state.balance+' frammenti · '+Object.values(items).reduce((s,v)=>s+(v.qty||0),0)+' bonus disponibili';
  }
  function consume(k){
    if(!items[k].qty)throw Error('Bonus esaurito.');
    items[k].qty--;
    state.events.unshift({item:k,created:new Date().toISOString().slice(0,19)});
  }
  const die=()=>1+Math.floor(Math.random()*20);
  window.ShopPreview={
    api(path,body){
      if(path==='/buy'){
        const v=items[body.item];
        if(!v.left||v.price>state.balance||v.bought>=v.limit)throw Error('Acquisto non disponibile.');
        state.balance-=v.price;v.qty=(v.qty||0)+1;v.left--;v.bought=(v.bought||0)+1;
        state.events.unshift({item:body.item,created:new Date().toISOString().slice(0,19),cost:v.price});
      }
      if(path==='/use')consume(body.item);
      update();
      return state;
    },
    table(game,action,options){
      const owners={ada:'Ada',bruno:'Bruno'};
      if(action==='options'){
        const ada={};
        for(const [k,v] of Object.entries(items))if(v.qty&&v.group!=='Missioni')ada[k]=v.qty;
        return {available:{ada,bruno:{}},owners};
      }
      const results={ada:{}};
      for(const k of options.choices.ada||[]){
        consume(k);
        results.ada[k]=Array.from({length:({reroll:1,double:1,triple:2})[k]||0},die);
      }
      update();
      return {owners,results};
    }
  };
  let partner,challenge;
  const notice=$('#benvenuto [role=status]');
  $('#welcome').onclick=async()=>{
    const offer=new Set();
    while(offer.size<3)offer.add(1+Math.floor(Math.random()*151));
    await ShopPartner.welcome('Ada',()=>[...offer],n=>{partner=n;challenge=[...offer];notice.textContent='Scelta salvata solo nella simulazione.';});
  };
  $('#remember').onclick=()=>{if(partner)ShopPartner.showPartner('Ada',partner);else notice.textContent='Avvia prima la scelta.';};
  $('#verify').onclick=async()=>{
    if(!partner){notice.textContent='Avvia prima la scelta.';return;}
    const options=[...challenge];
    for(let i=options.length-1;i>0;i--){
      const j=Math.floor(Math.random()*(i+1));
      [options[i],options[j]]=[options[j],options[i]];
    }
    const selected=await ShopPartner.picker('Ada',options,null,true);
    if(!selected)return;
    notice.textContent=selected===partner?'Autorizzazione riuscita.':'Autorizzazione non concessa.';
  };
  $('#reset-lab').onclick=()=>location.reload();
  const roll=$('#roll'), dice=[...document.querySelectorAll('.lab-dice canvas')];
  dice.forEach(c=>ArenaDie.paint(c,20));
  roll.onclick=async()=>{
    const values=[die(),die()];
    const game={sides:['Ada','Bruno'].map(name=>({name,members:[{id:name.toLowerCase(),name}]})),rolls:{values}};
    roll.disabled=true;
    const label=$('#life [role=status]');
    label.textContent='Lancio in corso…';
    await Promise.all(dice.map((canvas,i)=>ArenaDie.launch(canvas,values[i])));
    values.forEach((v,i)=>dice[i].nextElementSibling.textContent=v);
    label.textContent='Scegli dopo il lancio.';
    ArenaBonuses.choose(game,$('#life'),()=>{},()=>{
      label.textContent=values[0]===values[1]?'Parità. Ripeti il tiro.':(values[0]>values[1]?'Ada':'Bruno')+' inizia la partita.';
      roll.disabled=false;
      roll.textContent='Nuova prova';
    });
  };
  function route(){
    const page=(location.hash.slice(1)||location.pathname.split('/').pop());
    const current=['benvenuto','emporio','dadi'].includes(page)?page:'benvenuto';
    for(const a of document.querySelectorAll('nav a')){
      const active=a.hash==='#'+current;
      a.setAttribute('aria-current',active?'page':'false');$(a.hash).hidden=!active;
    }
    if(current==='benvenuto')$('#welcome').click();
    if(current==='emporio')$('[data-shop]').click();
  }
  update();
  window.addEventListener('hashchange',route);
  window.addEventListener('DOMContentLoaded',route);
})();
