import { mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const file = path => new URL(path, import.meta.url);
const read = (path, encoding = 'utf8') => readFileSync(file(path), encoding);
import {validate,readyToPublish} from './report.mjs';
export {validate};

export function current(){
  try{return JSON.parse(read('data/stripe.json').replace(/^\uFEFF/, ''))}
  catch(e){if(e.code==='ENOENT')return null;throw e}
}
export function localId(){
  mkdirSync(file('data'),{recursive:true});
  const path=file('data/.local-id');
  try { writeFileSync(path,randomBytes(32).toString('hex'),{flag:'wx',mode:0o600}) }
  catch(e){if(e.code!=='EEXIST')throw e}
  const id=readFileSync(path,'utf8');
  assert(/^[a-f0-9]{64}$/.test(id),'Identificator local invalid.');
  return id;
}
function htmlFor(snapshot,demo=false) {
  const demoNotice=`$('#refresh').remove();
    $('#synced').textContent='DEMO · Date fictive';
    document.title='DEMO · GreenGO';
  `;
  const parts = {
    STYLE: ['style','insights','business','restaurants'].map(name=>read('src/'+name+'.css')).join('\n'),
    APP: [read('src/model.js'), read('src/business.js'), read('src/restaurants.js'), read('src/app.js'), demo?demoNotice:read('src/refresh.js')].join('\n;\n'),
    LOCAL_ID: demo?'':localId(),
    DATA: JSON.stringify(snapshot).replaceAll('<', '\\u003c'),
    LATIN: read('assets/manrope-latin-wght-normal.woff2', 'base64'),
    EXT: read('assets/manrope-latin-ext-wght-normal.woff2', 'base64'),
    LOGO: read('assets/greengo.png', 'base64'),
    LICENSE: read('assets/LICENSE')
  };
  if(demo)parts.APP=parts.APP.replaceAll('Stripe Live','Demo · date fictive');
  let html = read('src/template.html');
  if(demo)html=html.replace('</style>', '#report-health{display:none!important}</style>').replaceAll('Stripe Live','Demo · date fictive').replace('connect-src http://127.0.0.1:47831',"connect-src 'none'");
  for (const [name, value] of Object.entries(parts)) {
    const token = `@@${name}@@`;
    assert(html.includes(token), `Lipsește marcajul ${token}`);
    html = html.replaceAll(token, () => value);
  }
  assert(!/@@[A-Z_]+@@/.test(html), 'Marcaj necunoscut în șablon');
  return html;
}
function replaceFile(name,body){
  const temp=file(name+'.'+randomBytes(8).toString('hex')+'.tmp');
  try{
    writeFileSync(temp,body,{flag:'wx',flush:true});
    renameSync(temp,file(name));
  }finally{try{unlinkSync(temp)}catch{}}
}
export function publish(candidate){
  const old=current();
  readyToPublish(old,candidate);
  const html=htmlFor(candidate);
  replaceFile('data/stripe.json',JSON.stringify(candidate,null,2)+'\n');
  try{replaceFile('index.html',html)}catch(e){
    if(old)replaceFile('data/stripe.json',JSON.stringify(old,null,2)+'\n');
    else unlinkSync(file('data/stripe.json'));
    throw e;
  }
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const demo=process.argv.includes('--demo');
  const snapshot=demo?(await import('./tests/sample.cjs')).default:current();
  if(!snapshot){
    console.error('Importă raportul cu node mirror.mjs --once sau folosește node build.mjs --demo pentru date fictive.');
    process.exit(1);
  }
  validate(snapshot);
  console.log(`Zile complete până la ${snapshot.end}.${snapshot.partialDay?' Zi parțială: '+snapshot.partialDay+'.':''} Plăți cu comision lipsă: ${snapshot.days.reduce((n, d) => n + d.missing, 0)}`);
  if(!process.argv.includes('--check')){
    const target=demo?'demo.html':'index.html';
    replaceFile(target,htmlFor(snapshot,demo));
    console.log('Am generat '+target);
  }
}
