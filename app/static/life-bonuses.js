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
    const seats=[...root.querySelectorAll('.life-dice-inner')];
    const panels=seats.map(seat=>{
      const panel=document.createElement('section');
      panel.className='dice-choice';
      seat.append(panel);
      return panel;
    });
    const members=game.sides.flatMap((s,side)=>s.members.map(m=>({...m,side})));
    const tickets={}, available={}, choices={};
    const ready=new Set();
    let owners=r.owners||{}, ended=false;

    function text(parent,tag,value){
      const el=document.createElement(tag);
      el.textContent=value;
      parent.append(el);
      return el;
    }
    function button(parent,label,fn){
      const b=text(parent,'button',label);
      b.type='button';
      b.onclick=e=>{
        e.stopPropagation();
        if(b.isConnected&&!b.disabled)fn();
      };
      return b;
    }
    function illustrate(el,key,label){
      if(!window.ShopPreview)return;
      el.title=label;
      el.setAttribute('aria-label',label);
      el.innerHTML=window.shopIcon(key);
    }
    function done(){
      if(ended)return;
      ended=true;
      panels.forEach(el=>el.remove());
      delete r.pending;
      r.decided=true;
      finish();
    }
    function heading(m){
      const box=m.box;
      box.replaceChildren();
      text(box,'strong',(owners[m.id]||m.name)+' · D20 '+r.values[m.side]).className='bonus-owner';
      return box;
    }
    function notifyAll(message){
      for(const panel of panels){
        panel.replaceChildren();
        text(panel,'strong',message);
      }
    }
    async function reveal({results,owners:confirmedOwners}){
      owners=confirmedOwners||owners;
      r.owners=owners;
      r.reserved=Object.values(results).some(items=>Object.keys(items).length>0);
      r.bonuses=results;
      persist();
      panels.forEach(panel=>panel.replaceChildren());
      const animations=[],outcomes=[],finalValues={...r.values};
      for(const {id,side,name} of members){
        const panel=panels[side], value=r.values[side];
        const entries=Object.entries(results[id]||{});
        text(panel,'strong',(owners[id]||name)+' · '+value);
        if(!entries.length)text(panel,'div','Nessun bonus');
        for(const [key,rolls] of entries){
          const line=text(panel,'div','');
          const badge=text(line,'span',names[key]);
          illustrate(badge,key,names[key]);
          const next=applyRoll(value,key,rolls);
          if(dice.includes(key))outcomes.push(()=>{
            line.append(' · '+value+' → '+next);
            finalValues[side]=next;
          });
          if(!rolls.length)continue;
          const tray=text(panel,'div','');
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
      await Promise.allSettled(animations);
      outcomes.forEach(showResult=>showResult());
      function finishReveal(){
        panels.forEach((panel,side)=>{
          r.values[side]=finalValues[side];
          root.querySelector('[data-roll-value="'+side+'"]').textContent=r.values[side];
          window.ArenaDie.paint(root.querySelector('[data-die="'+side+'"]'),r.values[side]);
        });
        done();
      }
      for(const panel of panels)button(panel,'Mostra risultato finale',finishReveal);
    }
    async function resolve(){
      if(!Object.values(choices).some(keys=>keys.length))return reveal({results:{}});
      // A team shares one die. Check conflicts only after everyone has locked in.
      for(const panel of panels){
        const team=members.filter(m=>panels[m.side]===panel);
        if(team.filter(m=>choices[m.id].some(k=>dice.includes(k))).length>1){
          for(const m of team){
            ready.delete(m.id);
            choices[m.id]=[];
            render(m,'Un solo bonus D20 per squadra. Scegliete di nuovo.');
          }
          return;
        }
      }
      notifyAll('Rivelazione in corso…');
      let result;
      try{
        result=await send(game,'resolve',{tickets,choices,owners});
      }catch(err){
        // A lost response may follow a committed purchase. Recover the saved
        // result through options before allowing a new selection.
        await load(err.message);
        return;
      }
      await reveal(result);
    }
    function confirmChoice(m){
      if(ready.has(m.id))return;
      ready.add(m.id);
      text(heading(m),'span','✓ Pronto').setAttribute('role','status');
      if(ready.size===members.length)resolve();
    }
    async function authorize(m){
      const {id}=m;
      const box=heading(m);
      text(box,'span','Caricamento…');
      try{
        const {options,verify}=await window.ShopPartner.challenge(id,game.session_id);
        heading(m);
        const row=text(box,'div','');
        row.className='bonus-partners';
        for(const number of options){
          const pick=button(row,'',async()=>{
            text(heading(m),'span','Verifica…');
            try{
              const ticket=await verify(number);
              const response=await send(game,'options',{tickets:{[id]:ticket}});
              if(response.results)return recover(response);
              if(!response.available[id])throw Error('Autorizzazione scaduta.');
              tickets[id]=ticket;
              available[id]=response.available[id];
              render(m);
            }catch(err){render(m,err.message);}
          });
          pick.append(window.ShopPartner.artwork(number));
        }
        button(box,'Annulla',()=>render(m));
      }catch(err){render(m,err.message);}
    }
    function render(m,message){
      const {id,side}=m, value=r.values[side], box=heading(m);
      if(message)text(box,'small',message);
      const options=Object.entries(available[id]||{}).filter(([k])=>
        !dice.includes(k)||(value<20&&(k!=='floor'||value<8)));
      const groups=[true,false].map(isDie=>options.filter(([key])=>dice.includes(key)===isDie))
        .filter(group=>group.length);
      const draft=choices[id];
      function stage(index){
        if(index>0||!groups.length)heading(m);
        if(index===groups.length){
          // The confirmation looks identical whether the player passed or picked a bonus.
          text(box,'span','Scelta nascosta');
          button(box,'Modifica',()=>{choices[id]=[];render(m);});
          button(box,'Conferma',()=>confirmChoice(m)).className='accept';
          return;
        }
        const group=groups[index];
        const category=dice.includes(group[0][0])?'Dadi':'Elo';
        for(const [key,qty] of group){
          const label=names[key]+' ×'+qty;
          const option=button(box,label,()=>{
            draft.push(key);
            stage(index+1);
          });
          illustrate(option,key,label);
        }
        const pass=groups.length>1?'Salta · '+category:'Mantieni '+value;
        button(box,pass,()=>stage(index+1)).className='pass';
      }
      if(groups.length)stage(0);
      else{
        if(!available[id])button(box,'Autorizza con Pokémon',()=>authorize(m));
        else text(box,'span','Nessun bonus disponibile');
        button(box,'Mantieni '+value,()=>stage(0)).className='pass';
      }
    }
    function recover(response){
      if(r.bonuses)return;
      return reveal(response);
    }
    async function load(message){
      notifyAll('Verifica potenziamenti…');
      let response;
      try{
        if(!window.ShopPreview&&!(await window.ShopPartner.call('status')).enabled){
          done();return;
        }
        response=await send(game,'options');
      }catch(err){
        if(message){
          notifyAll(err.message);
          for(const panel of panels)button(panel,'Riprova',()=>load(message));
          return;
        }
        // Keep the counter usable offline without allowing one player to skip for everyone.
        response={owners:{},available:Object.fromEntries(members.map(m=>[m.id,{}]))};
        message=err.message;
      }
      if(response.results)return recover(response);
      owners=response.owners;
      ready.clear();
      panels.forEach(panel=>panel.replaceChildren());
      for(const m of members){
        available[m.id]=response.available[m.id];
        choices[m.id]=[];
        m.box=text(panels[m.side],'section','');
        m.box.className='bonus-member';
        render(m,message);
      }
    }
    if(r.bonuses)reveal({results:r.bonuses});
    else load();
  }
  window.ArenaBonuses={choose,cancel:game=>send(game,'cancel')};
})();
