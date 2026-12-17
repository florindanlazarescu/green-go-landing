import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
const code=readFileSync(new URL('../cloud/pc.js',import.meta.url),'utf8')+';connectPC()';
const saved={days:[],contacts:[],syncedAt:'2025-02-17T17:55:00Z'};
const updated={...saved,syncedAt:'2025-02-17T18:01:00Z'};
const tick=()=>new Promise(ok=>setImmediate(ok));
function fixture(admin=true){
  const events={},ui={},cache={},writes=[];
  const file={name:'Green-Go-PC.json',queryPermission:async()=>'granted',
    getFile:async()=>({size:writes.length,text:()=>writes.at(-1)}),
    createWritable:async()=>({write:text=>writes.push(text),close:async()=>{}})};
  const indexedDB={open(){
    const r={result:{close(){},transaction(){
      const tx={objectStore:()=>({get:()=>({result:cache.file}),put:v=>{cache.file=v;return {}},delete:()=>{delete cache.file;return {}}})};
      setImmediate(()=>tx.oncomplete());
      return tx;
    }}};
    setImmediate(()=>r.onsuccess());return r;
  }};
  const document={querySelector:s=>s==='#refresh'&&!admin?null:ui[s]??={},addEventListener:(k,fn)=>events[k]=fn};
  const window={indexedDB,showSaveFilePicker:async()=>file};
  runInNewContext(code,{document,window,indexedDB,SNAPSHOT:saved,localTimestamp:{format:()=>''},
    fetch:async path=>{assert.equal(path,'/api/snapshot');return {ok:true,headers:{get:()=> 'application/json'},json:async()=>updated}}});
  return {file,writes,cache,window,click:id=>events.click({target:{id}})};
}
test('PC is owner-only and requires initial file selection. New snapshots write once, stop forgets the handle',async()=>{
  assert.equal(fixture(false).window.greenPC,undefined);
  const {window,cache,writes,click}=fixture();
  await tick();await tick();
  assert.equal(writes.length,0);
  await click('pc-file');
  assert.equal(cache.file.name,'Green-Go-PC.json');
  assert.deepEqual(JSON.parse(writes[0]),saved);
  await window.greenPC.mirror(updated);
  await window.greenPC.mirror(updated);
  assert.deepEqual(JSON.parse(writes[1]),updated);
  assert.equal(writes.length,2);
  await click('pc-stop');
  assert.equal(cache.file,undefined);
  assert.equal(window.greenPC.enabled(),false);
});
test('PC does not overwrite unrelated files or ask for permission in the background',async()=>{
  const {window,file,writes,click}=fixture();
  await tick();await tick();
  file.name='different.json';await click('pc-file');
  assert.equal(writes.length,0);
  file.name='Green-Go-PC.json';file.queryPermission=async()=>'prompt';await click('pc-file');
  assert.equal(writes.length,0);
  assert.equal(window.greenPC.enabled(),false);
});
