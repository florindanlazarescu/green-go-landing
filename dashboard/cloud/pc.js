// The browser stores a handle to one user-selected file, never a directory or login token.
function connectPC(){
  if(!document.querySelector('#refresh')||!window.showSaveFilePicker||!window.indexedDB)return;
  const name='Green-Go-PC.json',options={mode:'readwrite'};
  let handle=null,writing=false,enabled=false,saved=0;
  let label='Conectează fișierul de pe PC',message='Alege fișierul Green-Go-PC.json în directorul data al dashboardului local. Ține fila autentificată deschisă.';
  function display(){
    const node=document.querySelector('#pc-state');
    if(!node)return;
    const button=document.querySelector('#pc-file');
    button.textContent=label;
    button.disabled=writing;
    node.textContent=message;
    document.querySelector('#pc-stop').hidden=!handle;
  }
  async function remember(action,value){
    const db=await new Promise((ok,fail)=>{
      const r=indexedDB.open('greengo-pc-v1',1);
      r.onupgradeneeded=()=>r.result.createObjectStore('settings');
      r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error);
    });
    try{
      return await new Promise((ok,fail)=>{
        const tx=db.transaction('settings',action==='get'?'readonly':'readwrite');
        const table=tx.objectStore('settings');
        const request=action==='put'?table.put(value,'report'):table[action]('report');
        tx.oncomplete=()=>ok(request.result);tx.onabort=()=>fail(tx.error);
      });
    }finally{db.close()}
  }
  function blocked(){
    enabled=false;
    label='Reconectează fișierul';
    message='Copia locală este oprită. Verifică permisiunea Chrome și fișierul ales.';
    display();
  }
  async function write(copy){
    if(writing||!handle||!enabled||Date.parse(copy.syncedAt)<=saved)return;
    writing=true;display();
    const target=handle;
    try{
      if(target.name!==name||await target.queryPermission(options)!=='granted')throw Error();
      const file=await target.getFile();
      const previous=file.size?JSON.parse(await file.text()):null;
      if(previous&&(!Array.isArray(previous.days)||!Array.isArray(previous.contacts)||!Number.isFinite(Date.parse(previous.syncedAt))))throw Error();
      if(target!==handle||!enabled)return;
      if(!previous||Date.parse(previous.syncedAt)<Date.parse(copy.syncedAt)){
        const stream=await target.createWritable();
        try{
          await stream.write(JSON.stringify(copy));
          if(target!==handle||!enabled){await stream.abort();return}
          await stream.close();
        }catch(e){try{await stream.abort()}catch{}throw e}
      }
      saved=Math.max(Date.parse(previous?.syncedAt)||0,Date.parse(copy.syncedAt));
      label='Alege alt fișier';
      message='Copie salvată pe PC · '+localTimestamp.format(new Date(saved))+'. Păstrează fila deschisă și sesiunea activă.';
    }catch{blocked()}
    finally{writing=false;display()}
  }
  async function attach(file){
    if(!file||file.name!==name)throw Error();
    handle=file;
    if(await file.queryPermission(options)!=='granted')return blocked();
    enabled=true;saved=0;
    await write(SNAPSHOT);
  }
  window.greenPC={display,enabled:()=>enabled,async mirror(status){
    if(!enabled||writing||!(Date.parse(status.syncedAt)>saved))return;
    try{
      const response=await fetch('/api/snapshot',{credentials:'same-origin',mode:'same-origin',cache:'no-store',redirect:'error'});
      if(!response.ok||!response.headers.get('Content-Type')?.startsWith('application/json'))return;
      const copy=await response.json();
      if(copy.syncedAt===status.syncedAt&&Array.isArray(copy.days)&&Array.isArray(copy.contacts))await write(copy);
    }catch{/* Retry at the next successful status read. */}
  }};
  document.addEventListener('click',async e=>{
    if(e.target.id==='pc-stop'){
      enabled=false;handle=null;saved=0;
      label='Conectează fișierul de pe PC';message='Copiere oprită. Fișierul existent rămâne pe PC.';
      try{await remember('delete')}catch{message='Verifică permisiunea de scriere din Chrome înainte de redeschidere.'}
      display();
    }
    if(e.target.id!=='pc-file')return;
    try{
      const file=handle&&!enabled&&await handle.requestPermission(options)==='granted'?handle:
        await window.showSaveFilePicker({suggestedName:name,types:[{description:'GreenGO',accept:{'application/json':['.json']}}]});
      if(file.name!==name){message='Păstrează numele exact Green-Go-PC.json.';display();return}
      await remember('put',file);
      await attach(file);
    }catch(e){if(e.name!=='AbortError')blocked()}
  });
  remember('get').then(file=>{if(file)return attach(file)}).catch(()=>{});
}
