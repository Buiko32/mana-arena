(() => {
  'use strict';
  const dice=['reroll','plus','floor','double','triple'];
  const names={reroll:'Ritira',plus:'+2',floor:'Minimo 8',double:'Doppio',triple:'Triplo',
    win5:'Vittoria +5',win10:'Vittoria +10',shield5:'Scudo 5',shield10:'Scudo 10',balance:'Equilibrio ±5',immune:'Protezione totale'};
  function applyRoll(value,key,rolls){
    if(key==='reroll')return rolls[0];
    if(key==='plus')return Math.min(20,value+2);
    if(key==='floor')return Math.max(value,8);
    return Math.max(value,...rolls);
  }
  const players=game=>game.sides.flatMap(s=>s.members.map(m=>m.id));
  async function send(game,action,options={}){
    if(window.ShopPreview)return window.ShopPreview.table(game,action,options);
    const who=await (await fetch('/api/player/session',{cache:'no-store'})).json();
    if(who.player_id!==game.proposer)throw Error('Accedi con il profilo che ha avviato la partita.');
    const res=await fetch('/api/shop/table/'+action,{method:'POST',
      headers:{'Content-Type':'application/json','X-Player-CSRF':who.csrf_token},
      body:JSON.stringify({players:players(game),game:game.session_id,...options})});
    const result=await res.json();
    if(!res.ok)throw Error(result.detail||'Operazione non riuscita.');
    return result;
  }

  function choose(game,root,persist,finish){
    const r=game.rolls;
    if(root.querySelector('.dice-choice'))return;
    const panel=document.createElement('section');
    panel.className='dice-choice';
    const host=root.querySelector('.life-dice-dialog');
    const seats=[...host.querySelectorAll('.life-dice-inner')];
    const reveals=[];
    function face(side){
      const target=seats[side]||host;
      if(panel.parentElement!==target)target.append(panel);
      panel.scrollTop=0;
    }
    face(0);
    const members=game.sides.flatMap((s,side)=>s.members.map(m=>({...m,side})));
    const tickets={},choices={};
    let index=0,available={},locked=false,owners=r.owners||{};
    const summary=game.sides.map((s,i)=>s.name+' '+r.values[i]).join(' · ');
    function show(title,side=members[index]?.side??members.at(-1).side){
      face(side);
      panel.replaceChildren();
      const heading=document.createElement('strong');
      heading.textContent=title;panel.append(heading);
    }
    function button(label,fn,selected=false){
      const b=document.createElement('button');
      b.type='button';b.textContent=label;
      b.setAttribute('aria-pressed',selected);
      b.onclick=async e=>{
        e.stopPropagation();
        if(locked)return;
        locked=true;
        try{await fn();}catch(err){alert(err.message);}
        finally{locked=false;}
      };
      panel.append(b);
      return b;
    }
    function illustrate(el,key,label){
      if(!window.ShopPreview)return;
      el.title=label;
      el.setAttribute('aria-label',label);
      el.innerHTML=window.shopIcon(key);
    }
    function done(){
      reveals.forEach(el=>el.remove());
      panel.remove();delete r.pending;r.decided=true;finish();
    }
    async function reveal({results,owners:confirmedOwners}){
      owners=confirmedOwners||owners;
      r.owners=owners;
      r.reserved=true;
      r.bonuses=results;
      persist();
      const first=members.find(m=>Object.keys(results[m.id]||{}).length)?.side??0;
      show('Rivelazione dei potenziamenti',first);
      const animations=[],outcomes=[];
      for(const {id,side,name} of members){
        for(const [key,rolls] of Object.entries(results[id]||{})){
          const value=r.values[side];
          const next=applyRoll(value,key,rolls);
          let target=panel;
          if(seats[side]&&side!==first){
            if(!reveals[side]){
              const other=document.createElement('section');
              other.className='dice-choice';
              seats[side].append(other);
              reveals[side]=other;
            }
            target=reveals[side];
          }
          const line=document.createElement('div');
          const badge=document.createElement('span');
          badge.textContent=names[key];
          illustrate(badge,key,names[key]);
          line.append((owners[id]||name)+' · ',badge);
          if(dice.includes(key))outcomes.push(()=>{line.append(' · '+value+' → '+next);});
          target.append(line);
          if(rolls.length){
            const tray=document.createElement('div');target.append(tray);
            for(const n of [value,...rolls]){
              const canvas=document.createElement('canvas');
              canvas.setAttribute('aria-label','D20 · '+n);
              tray.append(canvas);
              if(tray.children.length===1)window.ArenaDie.paint(canvas,n);
              else animations.push(window.ArenaDie.launch(canvas,n,r.sound));
              if(n!==next)outcomes.push(()=>{canvas.className='lost';});
            }
            animations.push(window.ArenaDie.collide([...tray.children]));
          }
        }
      }
      await Promise.all(animations);
      outcomes.forEach(showResult=>showResult());
      button('Mostra risultato finale',()=>{
        for(const {id,side} of members){
          for(const [key,rolls] of Object.entries(results[id]||{})){
            const value=r.values[side];
            r.values[side]=applyRoll(value,key,rolls);
          }
          root.querySelector('[data-roll-value="'+side+'"]').textContent=r.values[side];
          window.ArenaDie.paint(root.querySelector('[data-die="'+side+'"]'),r.values[side]);
        }
        done();
      });
    }
    function turn(){
      const {id,side}=members[index], value=r.values[side];
      const name=owners[id];
      show('Bonus di '+name+' · D20 '+value);
      panel.firstChild.className='bonus-owner';
      const selected=choices[id]||[];
      const taken=members.some(m=>m.side===side&&m.id!==id&&choices[m.id]?.some(k=>dice.includes(k)));
      for(const [k,qty] of Object.entries(available[id]||{})){
        const isDie=dice.includes(k);
        if(isDie&&(taken||value===20||(k==='floor'&&value>=8)))continue;
        const preview={plus:' → '+Math.min(20,value+2),floor:' → 8',reroll:' · sostituisci',double:' · migliore di 2',triple:' · migliore di 3'};
        const label=names[k]+(preview[k]||'')+' ×'+qty;
        const option=button(label,()=>{
          choices[id]=selected.filter(x=>dice.includes(x)!==isDie);
          if(!selected.includes(k))choices[id].push(k);
          turn();
        },selected.includes(k));
        illustrate(option,k,label);
      }
      if(!available[id]){
        button('Autorizza con Pokémon',async()=>{
          const ticket=await window.ShopPartner.authorize(id,name,game.session_id);
          if(!ticket)return;
          tickets[id]=ticket;
          const response=await send(game,'options',{tickets});
          if(!response.available[id])throw Error('Autorizzazione scaduta per '+name+'.');
          available=response.available;turn();
        });
      }else if(panel.children.length===1)panel.append('Nessun bonus disponibile.');
      button(selected.length?'Conferma bonus di '+name:'Mantieni '+value,()=>{
        if(selected.length && !window.ShopPreview && !confirm('Usare i bonus di '+name+'?\n'+selected.map(k=>names[k]).join(' · ')+'\nVerranno scalati dall’inventario di '+name+' alla rivelazione.'))return;
        index++;handoff();
      }).className='accept';
    }
    function handoff(){
      if(index<members.length){
        show(summary);
        button('Passa a '+owners[members[index].id],turn);
      }else if(Object.values(choices).some(list=>list.length)){
        show('Scelte confermate · '+summary);
        button('Rivela insieme',async()=>reveal(await send(game,'resolve',{tickets,choices,owners})));
        button('Rivedi le scelte',async()=>{const res=await send(game,'options',{tickets});owners=res.owners;available=res.available;index=0;Object.keys(choices).forEach(id=>delete choices[id]);handoff();});
      }else done();
    }
    if(r.bonuses){reveal({results:r.bonuses});return;}
    show(summary);
    const start=button('Scegli potenziamenti',async()=>{
      const res=await send(game,'options');
      if(res.results)return reveal(res);
      owners=res.owners;available=res.available;handoff();
    });
    button('Conferma tutti senza bonus',done);
    if(!window.ShopPreview && window.ShopPartner){
      start.hidden=true;
      window.ShopPartner.call('status').then(info=>{
        if(!info.enabled){if(panel.isConnected)done();return;}
        start.hidden=false;
      }).catch(()=>{start.hidden=false;});
    }
  }
  window.ArenaBonuses={choose,cancel:game=>send(game,'cancel')};
})();
