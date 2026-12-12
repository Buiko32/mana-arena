'use strict';

window.createAdminDialogs = function createAdminDialogs({$}) {
  let dialogQueue=Promise.resolve();
  function queuedDialog({title,message,impact,confirmText='Conferma',danger=true,confirmValue,onOpen}){
    const pending=dialogQueue.then(()=>new Promise(resolve=>{
      const dialog=$('#confirm-dialog'),ok=$('#confirm-ok'),cancel=$('#confirm-cancel'),close=$('[data-dialog-close]',dialog),host=$('#confirm-impact');
      $('#confirm-title').textContent=title;
      $('#confirm-message').textContent=message;
      host.replaceChildren();
      if(impact)host.append(impact);
      ok.textContent=confirmText;
      ok.className=`button ${danger?'danger':'primary'}`;
      let result=null;
      const finish=value=>{if(!dialog.open)return;result=value;dialog.close();};
      const confirm=()=>{const value=confirmValue();if(value!==undefined)finish(value);};
      const cancelAction=()=>finish(null);
      const nativeCancel=()=>{result=null;};
      const closed=()=>{
        ok.removeEventListener('click',confirm);
        cancel.removeEventListener('click',cancelAction);
        close.removeEventListener('click',cancelAction);
        dialog.removeEventListener('cancel',nativeCancel);
        resolve(result);
      };
      ok.addEventListener('click',confirm);
      cancel.addEventListener('click',cancelAction);
      close.addEventListener('click',cancelAction);
      dialog.addEventListener('cancel',nativeCancel);
      dialog.addEventListener('close',closed,{once:true});
      dialog.showModal();
      onOpen?.({dialog,finish});
    }));
    dialogQueue=pending.then(()=>undefined,()=>undefined);
    return pending;
  }
  function safeTextDialog(title,text,impact=[],danger=true){
    const list=document.createElement('div');
    for(const line of impact){const p=document.createElement('p');p.textContent=line;list.append(p);}
    return queuedDialog({title,message:text,impact:list,confirmText:'Conferma',danger,confirmValue:()=>true});
  }
  function confirmResetDialog(scope,counts){
    const descriptions={results:'Elimina tutti gli incontri e risultati; ogni torneo torna in bozza. Iscritti e profili restano.',tournaments:'Elimina tutti i tornei, iscrizioni e risultati. Profili e foto restano.',all:'Elimina tutti i tornei, risultati, profili giocatore e foto.'};
    const box=document.createElement('div'), detail=document.createElement('p'), label=document.createElement('label'), input=document.createElement('input');
    detail.textContent=`${counts.tournaments} tornei · ${counts.matches} incontri · ${counts.players} profili · ${counts.photos} foto. L’account organizzatore resta.`;box.append(detail);
    label.textContent='Scrivi ELIMINA per confermare';input.autocomplete='off';label.append(input);box.append(label);
    return queuedDialog({title:'Conferma eliminazione',message:descriptions[scope]+' Scarica prima un backup se vuoi conservarli.',impact:box,confirmText:'Elimina dati',danger:true,confirmValue:()=>{if(input.value!=='ELIMINA'){input.setCustomValidity('Scrivi ELIMINA per confermare.');input.reportValidity();input.setCustomValidity('');return undefined;}return true;},onOpen:()=>input.focus()});
  }
  function renameDialog(current){
    const label=document.createElement('label');
    label.textContent='Nome giocatore';
    const input=document.createElement('input');
    input.value=current;input.required=true;input.maxLength=100;label.append(input);
    return queuedDialog({title:'Rinomina giocatore',message:'Aggiorna il nome del profilo.',impact:label,confirmText:'Salva nome',danger:false,confirmValue:()=>{if(!input.reportValidity())return undefined;const name=input.value.trim();if(!name){input.setCustomValidity('Inserisci un nome.');input.reportValidity();input.setCustomValidity('');return undefined;}return name;},onOpen:()=>input.focus()});
  }

  return {queuedDialog, safeTextDialog, confirmResetDialog, renameDialog};
};
