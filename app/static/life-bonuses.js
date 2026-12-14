(() => {
  'use strict';
  const dice=['reroll','plus','floor','double','triple'];
  const names={reroll:'Ritira',plus:'+2',floor:'Minimo 8',double:'Doppio',triple:'Triplo',
    win5:'Gloria +5',risk:'Patto del rischio +10 / −5',win10:'Vittoria +10',shield5:'Scudo dell’onore 5',shield10:'Scudo 10',balance:'Equilibrio ±5',immune:'Protezione totale'};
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

  function choose(game,root,persist,finish,elo=false){
    const r=game.rolls;
    if(r.decided||r.tie||(elo&&r.eloLocked)||root.querySelector('.dice-choice'))return;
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
    const close=root.querySelector('[data-dice-close],#back-table');
    function saving(busy){
      if(close)close.disabled=busy;

    }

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
      if(elo){
        r.eloLocked=true;
        persist();
      }else{
        delete r.pending;
        r.decided=true;
      }
      finish();
    }
    function heading(m){
      const box=m.box;
      box.replaceChildren();
      const name=owners[m.id]||m.name;
      const title=text(box,'strong',elo?name+' · Elo':name+' '+r.values[m.side]);
      title.className='bonus-owner';
      if(!elo){
        const others=text(title,'span','');
        others.className='other-rolls';
        game.sides.forEach((side,i)=>{
          if(i===m.side)return;
          const label=side.members.map(player=>owners[player.id]||player.name).join(' + ');
          text(others,'span',label+' '+r.values[i]);
        });
      }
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
      r.reserved=r.reserved||Object.values(results).some(items=>Object.keys(items).length>0);
      r.bonuses=results;
      persist();
      panels.forEach(panel=>panel.replaceChildren());
      const animations=[],outcomes=[],finalValues={...r.values};
      for(const {id,side,name} of members){
        const panel=panels[side], value=r.values[side];
        const entries=Object.entries(results[id]||{});
        text(panel,'strong',(owners[id]||name)+' '+value);
        for(const key of r.elo?.[id]||[])text(panel,'div','Elo · '+names[key]);
        if(!entries.length)text(panel,'div','Tiro mantenuto');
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
      // Rerolls are final. Allow time to read the comparison without a second vote.
      if(r.reserved)await new Promise(resolve=>setTimeout(resolve,2400));
      if(!panels[0].isConnected)return;
      panels.forEach((panel,side)=>{
        r.values[side]=finalValues[side];
        root.querySelector('[data-roll-value="'+side+'"]').textContent=r.values[side];
        window.ArenaDie.paint(root.querySelector('[data-die="'+side+'"]'),r.values[side]);
      });
      done();
    }
    async function resolve(){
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
      saving(true);
      notifyAll(elo?'Conferma Elo…':'Rivelazione in corso…');
      let result;
      try{
        result=await send(game,elo?'elo':'resolve',{tickets,choices,owners});
      }catch(err){
        saving(false);
        if(!Object.values(choices).some(keys=>keys.length)){
          notifyAll(err.message);
          for(const panel of panels)button(panel,'Riprova',()=>load(err.message));
          return;
        }
        return load(err.message);
      }
      saving(false);
      if(elo)return lockElo(result);
      await reveal(result);
    }
    function lockElo(response){
      r.elo=response.elo||{};
      r.reserved=Object.values(r.elo).some(keys=>keys.length>0);
      r.owners=response.owners;
      done();
    }
    function confirmChoice(m){
      if(ready.has(m.id))return;
      ready.add(m.id);
      text(heading(m),'span','✓ Pronto').setAttribute('role','status');
      if(ready.size===members.length)resolve();
    }
    function backButton(m,fn){
      const back=button(m.box,'×',fn);
      back.className='bonus-back';
      back.setAttribute('aria-label','Indietro');
    }
    async function authorize(m,key){
      const {id}=m;
      const box=heading(m);
      text(box,'span','Caricamento…');
      try{
        const api=window.ShopPreview||window.ShopPartner;
        const {options,verify,hint}=await api.challenge(id,game.session_id);
        if(!box.isConnected)return;
        heading(m);
        backButton(m,()=>menu(m));
        text(box,'span','Conferma con Pokémon');
        const row=text(box,'div','');
        row.className='bonus-partners';
        for(const number of options){
          const pick=button(row,'',async()=>{
            text(heading(m),'span','Verifica…');
            try{
              const ticket=await verify(number);
              if(!box.isConnected)return;
              tickets[id]=ticket;
              choices[id]=[key];
              confirmChoice(m);
            }catch(err){menu(m,err.message);}
          });
          pick.append(window.ShopPartner.artwork(number));
        }
        if(hint){
          const help=button(box,'Promemoria di prova',()=>{
            help.replaceChildren(window.ShopPartner.artwork(hint));
          });
          help.className='bonus-hint';
        }
      }catch(err){menu(m,err.message);}
    }
    function menu(m,message){
      const box=heading(m);
      backButton(m,()=>render(m));
      if(message)text(box,'small',message);
      for(const key of m.options){
        const option=button(box,names[key],()=>authorize(m,key));
        illustrate(option,key,names[key]);
      }
    }
    function render(m,message){
      const box=heading(m), value=r.values[m.side];
      if(message)text(box,'small',message);
      m.options=available[m.id].filter(k=>elo?!dice.includes(k):
        dice.includes(k)&&value<20&&(k!=='floor'||value<8));
      if(!m.options.length){
        confirmChoice(m);
        return;
      }
      text(box,'span',elo?'Usare un bonus Elo?':'Usare un bonus Dadi?');
      button(box,'Sì',()=>menu(m)).className='accept';
      const skip=elo?'No':'Mantieni '+value;
      button(box,skip,()=>confirmChoice(m)).className='pass';
    }
    async function load(message){
      notifyAll('Verifica potenziamenti…');
      let response;
      try{
        if(!window.ShopPreview&&!(await window.ShopPartner.call('status')).enabled){
          if(elo)r.noShop=true;
          done();return;
        }
        response=await send(game,'options');
      }catch(err){
        notifyAll(err.message);
        for(const panel of panels){
          button(panel,'Riprova',()=>load(message));
          if(!message)button(panel,'Continua senza bonus',()=>{
            if(elo)r.noShop=true;
            done();
          });
        }
        return;
      }
      if(!panels[0].isConnected)return;
      if(elo&&response.phase==='dice')return lockElo(response);
      if(response.results)return reveal(response);
      if(!elo&&response.phase==='elo'){done();return;}
      owners=response.owners;
      ready.clear();
      panels.forEach((panel,side)=>{
        panel.replaceChildren();
        if(!elo){
          const die=text(panel,'canvas','');
          die.className='bonus-die';
          die.setAttribute('aria-label','D20 · '+r.values[side]);
          window.ArenaDie.paint(die,r.values[side]);
        }
      });
      for(const m of members){
        available[m.id]=response.available[m.id]||[];
        choices[m.id]=[];
        m.box=text(panels[m.side],'section','');
        m.box.className='bonus-member';
        render(m,message);
      }
    }
    if(r.bonuses)reveal({results:r.bonuses});
    else load();
  }
  window.ArenaBonuses={choose,prepare:(game,root,persist,finish)=>choose(game,root,persist,finish,true),
    cancel:game=>send(game,'cancel')};
})();
