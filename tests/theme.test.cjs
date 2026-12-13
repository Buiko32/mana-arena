const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('app/static/theme.js','utf8');
function page(localStorage){
  const events={},root={dataset:{}},meta={};
  const addEventListener=(name,fn)=>{events[name]=fn};
  const toggle={addEventListener,setAttribute(k,v){this[k]=v}};
  const document={documentElement:root,addEventListener,querySelector:()=>meta,getElementById:()=>toggle};
  vm.runInNewContext(source,{document,window:{addEventListener},localStorage});
  events.DOMContentLoaded();
  return {events,root,toggle,meta};
}
test('theme persists across views and synchronizes between tabs',()=>{
  let value;
  const store={getItem:()=>value,setItem:(key,v)=>{value=v}};
  const p=page(store);
  assert.equal(p.root.dataset.appearance,'light');
  p.events.click();
  assert.equal(p.toggle['aria-checked'],'true');
  assert.equal(page(store).root.dataset.appearance,'dark');
  value='light';
  p.events.storage({key:'mana-arena-theme'});
  assert.equal(p.toggle['aria-checked'],'false');
});
test('switch remains usable without local storage',()=>{
  const p=page(null);
  p.events.click();
  assert.equal(p.root.dataset.appearance,'dark');
  p.events.click();
  assert.equal(p.root.dataset.appearance,'light');
});
