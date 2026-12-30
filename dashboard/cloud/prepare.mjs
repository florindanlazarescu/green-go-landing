// Assemble only static interface code. Stripe results are inserted after Access verification.
import assert from 'node:assert/strict';
import {copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
const path=name=>new URL(name,import.meta.url);
const read=name=>readFileSync(path(name),'utf8').replaceAll('\r\n','\n');
const src=name=>read('../src/'+name);
const fonts=['manrope-latin-wght-normal.woff2','manrope-latin-ext-wght-normal.woff2'];
const files=[...fonts,'greengo.png','comanda-noua.wav'];
for (const dir of ['public/assets','generated']) mkdirSync(path(dir),{recursive:true});
for (const file of files) copyFileSync(path('../assets/'+file),path('public/assets/'+file));
assert.deepEqual(readdirSync(path('public')),['assets']);
assert.deepEqual(readdirSync(path('public/assets')).sort(),files.sort());

const logout=`<a class="logout" href="/cdn-cgi/access/logout" title="Deconectare" aria-label="Deconectare">
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
   <path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5m5-13 5 5-5 5m5-5H9"/>
  </svg></a>`;
const style=`
  .logout{display:grid;place-items:center;min-height:38px;min-width:38px;color:#405d54;border:1px solid var(--line);border-radius:10px}
  .logout:hover{background:#edf7f0;color:var(--deep)}
  #sync-message{padding:14px 18px;margin:18px 0;background:#fff6e3;border-radius:12px;color:#79510f;font-size:14px}
  body[data-empty=true] :is(nav,.source,.actions,footer,#view){display:none}
  body[data-empty=true] .brand{margin-right:auto}
  body[data-empty=true] #sync-message{background:white;color:var(--ink);border:1px solid var(--line)}
  @media(max-width:1050px){body[data-empty=true] .top{padding-bottom:14px}}
  @media(max-width:620px){.brand{margin-right:auto}}
  @media print{#sync-message{display:none}}`;

// Keep the local dashboard's filters, computations and restoration across page reloads.
const app=src('app.js')
  .replace('Ultima actualizare locală','Ultima sincronizare')
  .replace(/  <p>Actualizarea automată.*\n  <p>Pentru o actualizare manuală.*\n/,
    '  <p id="sync-info" data-note="@@REFRESH_NOTE@@"></p>\n')
  .replace('Fișierul conține numai date agregate. Păstrează-l privat, deoarece include istoricul financiar.','În Comenzi LIVE, exportul CSV include toate plățile filtrate, cu numele prescurtate ca în tabel și fără e-mailuri. Câștigul estimat rămâne necompletat când datele sunt insuficiente. Păstrează raportul privat.');
const restore=src('refresh.js').match(/  const savedKey=[\s\S]*?(?=  function mark\()/)?.[0];
assert(restore?.includes('function restore()') && restore.includes('function reopen()'));
const scripts=`${read('refresh.js')}
if(SNAPSHOT){
${src('model.js')}
${src('business.js')}
${src('restaurants.js')}
${src('forecast.mjs').replace('export const forecastEngine','const forecastEngine')}
${src('greenfield.mjs').replace("import {forecastEngine} from './forecast.mjs';",'').replace('export const greenfield2027','const greenfield2027')}
${src('forecast-chart.js')}
${src('forecast-view.js')}
${src('couriers-view.js')}
${src('deliveries-view.js')}
${src('orders-view.js')}
${src('customers-view.js')}
${read('pc.js')}
${app}
${restore}
  restore();
  connectPC();
  watchStripe(reopen,ordersView);
} else {
  watchStripe(()=>location.reload());
}`;
const template=src('template.html')
  .replace(/<meta http-equiv="Content-Security-Policy".*\n/,'')
  .replace('@@LICENSE@@',()=>read('../assets/LICENSE'))
  .replace('data:font/woff2;base64,@@LATIN@@','/assets/'+fonts[0])
  .replace('data:font/woff2;base64,@@EXT@@','/assets/'+fonts[1])
  .replace('data:image/png;base64,@@LOGO@@','/assets/greengo.png')
  .replace('@@STYLE@@',()=>src('style.css')+src('insights.css')+src('business.css')+src('restaurants.css')+style+src('forecast.css')+src('forecast-chart.css')+src('orders.css')+src('customers.css'))
  .replace('<button data-page="payments">','<button data-page="orders"><i data-icon="gg-live"></i>Comenzi LIVE</button><button data-page="payments">')
  .replace('</nav>', '<button data-page="forecast"><i data-icon="gg-chart"></i>Previziuni</button></nav>')
  .replace('<body>','<body data-empty="@@EMPTY@@" data-deliveries="@@DELIVERIES@@">')
  .replace(/<button type="button" id="refresh">.*?<\/button>/,()=> '@@REFRESH_BUTTON@@\n'+logout)
  .replace('<div id="view">','<p id="sync-message" role="status" hidden></p>\n <div id="view">')
  .replace('dashboardul local.','dashboardul.')
  .replace('<script>','<script nonce="@@NONCE@@">')
  .replace("const LOCAL_ID = '@@LOCAL_ID@@';",'const SYNC_ENABLED = @@ENABLED@@;')
  .replace('@@APP@@',()=>scripts);
assert.deepEqual(template.match(/@@[A-Z_]+@@/g),['@@EMPTY@@','@@DELIVERIES@@','@@REFRESH_BUTTON@@','@@NONCE@@','@@DATA@@','@@ENABLED@@','@@EMPTY_NOTE@@','@@REFRESH_NOTE@@']);
assert(!/LOCAL_ID|127\.0\.0\.1|localhost|Codex|Green Go\.cmd|sk_live_|rk_live_/i.test(template));
assert(template.includes('/cdn-cgi/access/logout'));
writeFileSync(path('generated/page.txt'),template);
