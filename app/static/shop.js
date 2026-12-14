(() => {
  'use strict';
  const shop = document.createElement('dialog');
  shop.id = 'emporium';
  shop.setAttribute('aria-label','Emporio Arcano');
  document.body.append(shop);
  let data, page='Negozio', group='Tutto', busy=false, timer;
  const money = n => '<span class="mana-fragment-icon" aria-hidden="true"></span> '+n;
  const marks = ['↻','+2','8','Ⅱ','Ⅲ','+5','−5','+10','−10','±5','∞','↻','+','◷','+1','✦'];
  const paths = {
    Destino:'M32 5 56 19 56 45 32 59 8 45 8 19Z M8 19 32 12 56 19 49 48 15 48 8 19 M32 12 15 48 M32 12 49 48 M15 48 32 59 49 48',
    Gloria:'M32 4 Q43 12 56 12 Q57 48 32 60 Q7 48 8 12 Q21 12 32 4Z M32 10 Q44 18 51 17 Q50 44 32 54 Q14 44 13 17 Q20 18 32 10Z',
    Missioni:'M17 10H54Q60 10 58 20H48M54 10Q48 10 48 20V51Q48 58 41 58H11Q5 58 5 48H34Q34 58 41 58 M12 48V18Q12 10 17 10 M19 19H41 M19 42H41'
  };
  function seal(item,i){
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><path d="${paths[item.group]}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><text x="31" y="37" fill="currentColor" text-anchor="middle" font-size="14" font-weight="700">${marks[i]}</text></svg>`;
  }
  async function api(path='', body){
    const res=await fetch('/api/shop'+path,body?{method:'POST',headers:{'Content-Type':'application/json','X-Player-CSRF':data.csrf},body:JSON.stringify(body)}:{cache:'no-store'});
    const result=await res.json();
    if(!res.ok)throw Error(result.detail || 'Operazione non riuscita.');
    return result;
  }
  function card(k,item,i){
    const buying=page==='Negozio', sold=buying && !item.left;
    if((buying && group!=='Tutto' && group!==item.group)||(!buying && !item.qty))return '';
    const reason=sold?'Esaurito':!data.player?'Accedi per comprare':
      data.rank<=3 && item.group!=='Missioni'?'Riservato fuori podio':
      item.bought>=item.limit?'Limite raggiunto':data.balance<item.price?'Saldo insufficiente':'';
    const targets=(data.missions||[]).filter(m=>!m.completed&&!m.extra&&m.key!=='platinum'&&(k!=='step'||m.target>1));
    const select=['step','swap','carry'].includes(k);
    const action=item.group!=='Missioni'?'<small>Nel Segnavita dopo il tiro</small>':
      (select?`<select aria-label="Missione"><option value="">Scegli missione</option>${targets.map(m=>`<option value="${m.key}">${m.title}</option>`).join('')}</select>`:'')+`<button data-use="${k}">Attiva</button>`;
    return `<article data-group="${item.group}" class="${sold?'depleted':''}">
      <header>${seal(item,i)}<div><small>${item.group}</small><h3>${item.name}</h3></div></header>
      <p>${item.effect}</p>
      ${sold?'<b class="sold">ESAURITO</b>':''}
      ${buying?`<div class="stock"><span>Disponibili <b>${item.left}/${item.total}</b></span><strong>${money(item.price)}</strong></div>
        <meter min="0" max="${item.total||1}" value="${item.left}" aria-label="Disponibilità"></meter>
        <small>Limite personale · ${item.bought||0}/${item.limit} a settimana</small>
        <button data-buy="${k}" ${reason?'disabled':''}>${reason||'Acquista'}</button>`:
        `<strong>Posseduti × ${item.qty}</strong>${action}`}
    </article>`;
  }
  const tabs=(list,current,key)=>list.map(t=>`<button data-${key}="${t}" aria-pressed="${t===current}">${t}</button>`).join('');
  function render(note=''){
    const reset=new Date(data.reset);
    const scroll=shop.querySelector('.shelf')?.scrollTop||0;
    const cards=Object.entries(data.items).map(([k,item],i)=>card(k,item,i)).join('');
    const events=(data.events||[]).map(e=>`<li><small>${new Date(e.created.replace(' ','T')+'Z').toLocaleString('it')}</small> · ${data.items[e.item].name} <b>${e.cost?'−'+e.cost:'Utilizzo'}</b></li>`).join('');
    shop.innerHTML=`<header><h2>Emporio Arcano</h2><strong>${data.player?money(data.balance):'Ospite'}</strong><button data-close aria-label="Chiudi">×</button></header>
      <div class="shop-owner" hidden>Inventario di <bdi></bdi></div>
      <nav>${tabs(['Negozio','Inventario','Movimenti'],page,'page')}</nav>
      <div class="shelf"><div role="status"></div>
      ${page==='Negozio'?`<div class="aisles">${tabs(['Tutto',...Object.keys(paths)],group,'filter')}</div>
        <p>Scorte condivise · Rifornimento lunedì alle 00:00 (Roma) · <b data-clock></b></p>
        ${!data.player?'Accedi al profilo per acquistare.':data.rank<=3?'Sul podio puoi acquistare solo magie delle missioni.':''}`:
        !data.player?'Accedi al profilo per vedere questa sezione.':page==='Inventario'?
        '<p>Partita sul telefono di un altro giocatore? Autorizza un solo utilizzo al tavolo per 10 minuti.</p><button data-code>Genera codice tavolo</button> <output></output>':''}
      ${page==='Movimenti'?`<ul>${events||'<li>Nessun movimento in negozio.</li>'}</ul>`:`<section class="wares">${cards||'Nessun oggetto.'}</section>`}</div>`;
    if(data.player){
      const owner=shop.querySelector('.shop-owner');
      owner.hidden=false;
      owner.querySelector('bdi').textContent=data.owner_name;
    }
    shop.querySelector('[role=status]').textContent=note;
    if(!note)shop.querySelector('.shelf').scrollTop=scroll;
    const clock=shop.querySelector('[data-clock]');
    clearInterval(timer);
    if(clock){
      const tick=()=>{const min=Math.max(0,Math.ceil((reset-Date.now())/60000));clock.textContent=Math.floor(min/1440)+'g '+Math.floor(min%1440/60)+'h '+min%60+'m';};
      tick();
      timer=setInterval(async()=>{
        tick();
        if(busy||document.hidden)return;
        try{
          const next=await api('/stock');
          if(busy||!shop.open||page!=='Negozio')return;
          if(next.week!==data.week || Object.entries(next.items).some(([k,it])=>it.left!==data.items[k].left||it.total!==data.items[k].total)){
            data=await api();render();
          }
        }catch{clock.textContent='Scorte da aggiornare';}
      },12000);
    }
  }
  async function open(){
    if(!shop.open)shop.showModal();
    shop.innerHTML='<button data-close>Chiudi</button> Caricamento…';
    try{data=await api();render();}catch(e){shop.append(e.message);}
  }
  document.querySelector('[data-shop]').onclick=e=>{e.preventDefault();open();};
  if(location.hash==='#emporio'){page='Inventario';open();}
  shop.onclose=()=>clearInterval(timer);
  shop.onclick=async e=>{
    const button=e.target.closest('button');
    if(!button||busy)return;
    const d=button.dataset;
    if('close' in d)return shop.close();
    if(d.page||d.filter){page=d.page||page;group=d.filter||group;render();return;}
    busy=true;
    const status=shop.querySelector('[role=status]');
    try{
      if('code' in d){
        const {code}=await api('/code',{});
        shop.querySelector('output').textContent='Codice di '+data.owner_name+' · '+code;
        return;
      }
      const item=d.buy||d.use, info=data.items[item];
      const select=button.parentElement.querySelector('select');
      if(select&&!select.value)throw Error('Scegli una missione.');
      if(!confirm(d.buy?`Acquistare ${info.name} per ${data.owner_name} con ${info.price} frammenti? Saldo residuo ${data.balance-info.price}.`:`Usare ${info.name} dall’inventario di ${data.owner_name}?`))return;
      await api(d.buy?'/buy':'/use',{item,target:select?.value||''});
      data=await api();render(info.name+(d.buy?' acquistato.':' attivato.'));
      document.dispatchEvent(new Event('player-profile-changed'));
    }catch(error){
      try{data=await api();render(error.message);}
      catch{status.textContent=error.message;status.scrollIntoView();}
    }
    finally{busy=false;}
  };
  window.openShopAdmin=async request=>{
    const host=document.querySelector('#admin-store');
    const {items}=await api();
    host.innerHTML='<h3>Scorte settimanali condivise</h3><p>Le quantità si applicano subito. Gli acquisti già effettuati restano conteggiati.</p><form class="stock-form">'+Object.entries(items).map(([k,v])=>`<label>${v.name}<input type="number" min="0" max="999" required name="${k}" value="${v.total}"></label>`).join('')+'<button class="button primary">Salva scorte</button><output></output></form>';
    host.querySelector('form').onsubmit=async e=>{
      e.preventDefault();
      const out=host.querySelector('output');
      try{await request('/api/admin/shop',{method:'PUT',headers:{"Content-Type":"application/json"},body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});out.textContent='Scorte salvate.';}
      catch(err){out.textContent=err.message;}
    };
  };
})();
