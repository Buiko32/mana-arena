(() => {
  'use strict';
  let profile = null, generation = 0, pending = false;
  const el = (tag,text,cls) => {const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;};
  const get = id => document.getElementById(id);
  const arena = () => window.ManaLiveArena;
  function paint() {
    const button=get('arena-summoner-open'), mana=get('fantasy-mana');
    const viewer=profile?.viewer;
    const viewedId=location.pathname.split('/')[2];
    const ownProfile=!!button && !!viewer && (!viewedId || viewedId===encodeURIComponent(viewer.id));
    if(button)button.hidden=!ownProfile;
    if(mana){
      mana.hidden=!viewer;
      if(viewer){
        const amount=new Intl.NumberFormat('it-IT').format(viewer.balance ?? 0);
        const label=amount+' frammenti';
        mana.firstElementChild.textContent=label;
        mana.title=label;
        get('fantasy-mana-amount').textContent=amount;
      }
    }
  }
  async function load() {
    const seq=++generation;
    pending=true;
    try {
      const response=await fetch('/api/player/summoner',{cache:'no-store'});
      if (!response.ok) throw Error();
      const next=await response.json();
      if(seq===generation) {profile=next;paint();}
    } catch {if(seq===generation){profile=null;paint();}}
    finally {if(seq===generation)pending=false;}
  }
  function syncMarket(markets) {
    if(pending) return;
    if(!markets?.viewer){profile=null;paint();return;}
    if(profile?.viewer?.id!==markets.viewer.id){load();return;}
    profile={...profile,viewer:{...profile.viewer,...markets.viewer},summoner:markets.summoners?.[markets.viewer.id]||null};
    paint();
  }
  function editor() {
    const viewer=profile?.viewer, dialog=get('arena-summoner-dialog');
    if(!viewer||!dialog||dialog.open||get('arena-summoner-open').hidden)return;
    const saved=arena().settings(viewer.id,{[viewer.id]:profile.summoner});
    const heading=el('h3','Personalizza evocatore');heading.id='arena-summoner-title';
    const form=el('form'), sample=el('div',undefined,'fantasy-editor-preview');
    const fields=el('div',undefined,'summoner-editor-fields');
    form.append(sample,fields);
    const modular=el('div',undefined,'summoner-editor-options');
    const layerInputs={};
    const labels={hair:'Capelli',eyes:'Colore occhi',robe:'Vestiti',scarf:'Sciarpa',frame:'Cornice',theme:'Colore energia'};
    const eyeColors={natural:'#785237',violet:'#b584ff',cyan:'#40d5e5',green:'#56d680',gold:'#f9c84e',red:'#fa5860'};
    const themes=Object.fromEntries(Object.keys(arena().themes).map(value=>[value,value[0].toUpperCase()+value.slice(1)]));
    for(const [key,options] of Object.entries({frame:arena().frames,...arena().layerOptions,theme:themes})){
      const group=el('fieldset',undefined,'summoner-option-group');
      group.append(el('legend',labels[key]));
      const grid=el('div',undefined,'summoner-option-grid');
      layerInputs[key]=[];
      for(const [value,title] of Object.entries(options)){
        const permission=profile.options?.[key]?.[value];
        if(profile.options&&!permission)continue;
        const option=el('label',undefined,'summoner-option');
        const radio=el('input');radio.type='radio';radio.name='summoner-'+key;radio.value=value;radio.checked=saved[key]===value;
        radio.disabled=permission?.available===false;
        layerInputs[key].push(radio);
        option.append(radio);
        if(key==='eyes'||key==='theme'){
          const swatch=el('span',undefined,'summoner-eye-swatch');
          swatch.style.background=key==='theme'?arena().themes[value]:eyeColors[value];option.append(swatch);
        } else if(key==='frame'){
          const preview=el('span',undefined,'summoner-frame-swatch arena-hero-frame');
          preview.dataset.frame=value;
          preview.setAttribute('aria-hidden','true');
          option.append(preview);
        } else {
          const preview={...saved,hair:'none',eyes:'natural',robe:'none',scarf:'none',[key]:value};
          if(key==='hair')preview.robe='arcane';
          option.append(arena().avatarArt(preview));
        }
        option.append(el('span',title));
        if(radio.disabled)option.append(el('small','🔒 '+permission.achievement,'summoner-option-lock'));
        grid.append(option);
      }
      group.append(grid);modular.append(group);
    }
    fields.append(modular);
    const values=()=>Object.fromEntries(Object.entries(layerInputs).map(([key,inputs])=>[key,inputs.find(input=>input.checked)?.value||saved[key]]));
    const draw=()=>sample.replaceChildren(arena().portrait(viewer.id,viewer.name,{[viewer.id]:values()},0));
    form.addEventListener('input',draw);draw();
    const status=el('p','','arena-form-status');status.setAttribute('role','status');
    const save=el('button','Salva evocatore','button primary');save.type='submit';
    const cancel=el('button','Annulla','button quiet');cancel.type='button';cancel.onclick=()=>dialog.close();
    const actions=el('div',undefined,'summoner-editor-actions');actions.append(save,cancel);fields.append(status,actions);
    form.onsubmit=async event=>{
      event.preventDefault();
      if(profile?.viewer?.id!==viewer.id){dialog.close();return;}
      save.disabled=true;status.textContent='';
      try {
        const response=await fetch('/api/player/summoner',{method:'PUT',headers:{'Content-Type':'application/json','X-Player-CSRF':viewer.csrf},body:JSON.stringify(values())});
        if(!response.ok){
          const error=await response.json().catch(()=>({}));
          throw Error(typeof error.detail==='string'?error.detail:'Salvataggio non riuscito.');
        }
        const summoner=await response.json();
        if(profile?.viewer?.id!==viewer.id)return;
        profile={...profile,summoner};
        dialog.close();
        document.dispatchEvent(new CustomEvent('fantasy-summoner-changed',{detail:summoner}));
      }catch(error){status.textContent=error.message;}finally{save.disabled=false;}
    };
    dialog.replaceChildren(heading,form);dialog.showModal();
  }
  window.ManaFantasy={syncMarket,refresh:load};
  document.addEventListener('DOMContentLoaded',()=>{
    get('arena-summoner-open')?.addEventListener('click',editor);
    load();
  });
  document.addEventListener('player-identity-changing',()=>{
    generation++;pending=true;profile=null;paint();
    const dialog=get('arena-summoner-dialog');if(dialog?.open)dialog.close();
  });
  for(const name of ['player-identity-changed','player-profile-changed','player-result-saved'])document.addEventListener(name,load);
})();
