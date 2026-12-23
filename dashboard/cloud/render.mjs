import page from './generated/page.txt';

// Called only for an authorized request with a validated snapshot or an empty store.
export function render(snapshot,nonce,enabled=false,role,deliveries=false){
  if(typeof nonce!=='string'||!/^[a-zA-Z0-9+/_-]+={0,2}$/.test(nonce))throw Error('Invalid CSP nonce');
  const data=snapshot?{end:snapshot.end,partialDay:snapshot.partialDay,refreshed:snapshot.refreshed,syncedAt:snapshot.syncedAt,
    days:snapshot.days,contacts:snapshot.contacts,restaurants:snapshot.restaurants,forecast:snapshot.forecast}:null;
  const admin=role==='admin';
  const values={
    REFRESH_BUTTON:admin?'<button type="button" id="refresh"><i data-icon="refresh"></i>Actualizează</button>':'',
    REFRESH_NOTE:admin?' Poți folosi și butonul Actualizează.':'',
    EMPTY_NOTE:admin?' Apasă „Actualizează” pentru a importa istoricul din Stripe.':' Raportul va apărea automat după prima sincronizare.',
    EMPTY:String(!data),
    NONCE:nonce,
    ENABLED:String(enabled===true),
    DELIVERIES:String(deliveries===true),
    DATA:JSON.stringify(data).replaceAll('<','\\u003c')
  };
  return page.replace(/@@([A-Z_]+)@@/g,(_,name)=>values[name]);
}
