import { strict as assert } from 'node:assert';
import { readFileSync, mkdirSync, mkdtempSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { queries } from '../queries.mjs';
import { makeServer } from '../server.mjs';
import { collect } from '../sync.mjs';

assert.equal(queries('2026-03-29').boundary,'2026-03-29T21:00:00.000Z');
assert.equal(queries('2026-10-25').boundary,'2026-10-25T22:00:00.000Z');
const tmp=mkdtempSync(join(tmpdir(),'greengo-check-'));
for (const dir of ['assets','src','sql'])mkdirSync(join(tmp,dir));
for (const name of ['build.mjs','queries.mjs','sync.mjs','codex-stripe.mjs','src/template.html','src/model.js','src/style.css','src/insights.css','src/business.css','src/business.js','src/restaurants.css','src/restaurants.js','src/app.js','src/refresh.js','assets/LICENSE','assets/greengo.png','assets/manrope-latin-wght-normal.woff2','assets/manrope-latin-ext-wght-normal.woff2','sql/clienti.sql','sql/plati.sql']){
  copyFileSync(new URL('../'+name,import.meta.url),join(tmp,name));
}
copyFileSync(new URL('../report.mjs',import.meta.url),join(tmp,'report.mjs'));
const q=queries();
const input={end:q.end,refreshed:q.boundary,days:[{d:q.end,currency:'ron',n:1,gross:1700,fees:126,refunds:0,ref_n:0,missing:0,identified_n:1,disputed_n:0,failed:1,other_n:0,s1:1,s2:0,s3:0,s4:0,hours:'13:1:1700'}],contacts:[{d:q.end,currency:'ron',prev_d:null,second_d:null,contacts:1,payments:1}]};
const ingest=o=>spawnSync(process.execPath,['sync.mjs','--import'],{cwd:tmp,input:JSON.stringify(o),encoding:'utf8'});
const read=name=>readFileSync(join(tmp,name),'utf8');
const result=ingest(input);
assert.equal(result.status,0,result.stderr);
const previous=read('index.html'), saved=read('data/stripe.json');
assert.ok(previous.includes(JSON.parse(saved).syncedAt));
assert.ok(previous.includes(readFileSync(join(tmp,'assets/greengo.png')).toString('base64')));
for(const bad of [{days:[]},{contacts:[]},{days:[{...input.days[0],gross:990}]},{refreshed:new Date(Date.parse(q.boundary)-3600000).toISOString()}]){
  assert.notEqual(ingest({...input,...bad}).status,0);
  assert.equal(read('index.html'),previous);
  assert.equal(read('data/stripe.json'),saved);
}
let calls=0;
const cached={id:'mock',status:'succeeded',refreshed_at:q.boundary};
const api={async analytics(method,params){
  calls++;
  if(method==='execute_query_run')return cached;
  const page=!!params.page;
  return {...cached,result:{row_count:'2',inline:{rows:[{data:page?2:1}],next_page_url:page?null:'second'}}};
}};
assert.deepEqual((await collect(api,'-- mock',Date.now()+10000)).items,[1,2]);
assert.equal(calls,3);
let runs=0, finish;
const server=makeServer({refresh:()=>new Promise(resolve=>{runs++;finish=resolve}),id:'fake',snapshot:()=>input,busy:()=>false});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
try{
  const request=(origin='null',id='fake')=>fetch('http://127.0.0.1:'+server.address().port+'/refresh',{method:'POST',headers:{Origin:origin,'X-Green-Go':id}});
  assert.equal((await request('https://example.com')).status,403);
  assert.equal((await request('null','invalid')).status,403);
  assert.equal(runs,0);
  assert.equal((await (await request()).json()).running,true);
  assert.equal((await (await request()).json()).running,true);
  assert.equal(runs,1);finish();
}finally{server.close()}
console.log('OK · import zilnic, validare, paginare, oră locală și protecția actualizării');
