# GreenGO Dashboard pe Cloudflare

Aplicația folosește un Worker separat de site-ul de prezentare. Rulează comenzile din directorul `dashboard/` al depozitului.

**Pentru portalul existent**, urmați [pașii de activare pentru Comenzi LIVE](comenzi-live.md). Configurarea de mai jos este pentru o instalare separată. Publicarea exemplului peste producție ar înlocui ipotezele private ale prognozei.

## Configurare privată

Copiază `cloud/wrangler.example.toml` în `cloud/wrangler.toml` și completează contul Cloudflare, cele două rute și zonele domeniilor. Configurează `EVENTS_ORIGIN` pentru notificările Stripe. Folosește o origine HTTPS separată de pagina protejată, fără bară la sfârșit, în loc de domeniile demonstrative din documentație. Completează `ACCESS_TEAM_DOMAIN` cu domeniul echipei și `ACCESS_AUD` cu identificatorul aplicației Access. Fișierul de configurare local este ignorat de Git.

Configurează `PARTNER_EMAILS` ca secret Cloudflare Workers, cu adresele administratorilor separate prin virgulă. Fără acesta, serverul refuză accesul. Verifică protecția Access pe întregul domeniu înainte de a configura secretul Stripe. Nu include valorile în depozit.

## Acces

- Aplicația Cloudflare Access **GreenGO Dashboard** acoperă întregul hostname. Durata sesiunii este de 24 de ore. Cele două metode de conectare selectate explicit sunt **Cloudflare** și **One-time PIN**. Politica **GreenGO Dashboard - Administrator** include doar adresa proprietarului la **Emails** și impune **Require → Login Methods → Cloudflare**. Astfel, un cod primit pe e-mail nu permite accesul de administrator.
- Politica **GreenGO Dashboard - Parteneri** permite numai adresele individuale aprobate, prin regula **Emails**. În Worker, secretul `PARTNER_EMAILS` conține aceleași adrese, separate prin virgulă. Nu stoca lista în proiect. Dacă secretul lipsește sau e gol, nimeni nu poate intra.
- Workerul validează semnătura Cloudflare Access, domeniul emitentului, identificatorul aplicației, intervalul de valabilitate și adresa semnată. Orice adresă din `PARTNER_EMAILS` primește în `cloud/access.mjs` rolul de administrator: raport, **Comenzi LIVE**, exporturi, actualizarea manuală, salvarea setărilor de prognoză și copia de pe PC. Workerul nu verifică hostname-ul; protecția depinde de Cloudflare Access și de semnătura verificată.
- La adăugarea sau retragerea unui partener, actualizează atât secretul din Worker, cât și regula din aplicația Cloudflare Access. La retragere, elimină întâi adresa din Worker și revocă sesiunile utilizatorului în Access. Lista conferă drepturi de administrator doar în dashboard, nu în Cloudflare sau Stripe.
- Identificatorul public al aplicației și domeniul echipei sunt în `cloud/wrangler.toml`. Dacă aplicația Access este recreată, actualizează `ACCESS_AUD` înainte de publicare. Păstrează `workers_dev` și `preview_urls` dezactivate și `run_worker_first` activ.
- Nu publica `index.html`, `data/`, exporturile CSV ori fișierele serviciului de pe PC. Doar sigla și cele două fonturi ajung în directorul de resurse statice. Pagina HTML este construită după autorizare. Cloudflare Access controlează vizitatorii site-ului. Administratorii infrastructurii Cloudflare își păstrează drepturile existente.

## Clienți și recurența la comenzi

În **Clienți**, recurența la plăți folosește adresele din raportul agregat. Recurența la comenzi folosește identitatea din Comenzi LIVE și prima plată nerambursată integral pentru fiecare combinație de restaurant și comandă. Cazurile fără identificare sau cu mai mulți clienți pentru o comandă se raportează separat. Numărul de comenzi nu confirmă livrarea.

Lista afișează clienții cu comenzi din interval sau tot istoricul până la data finală. Frecvența și zilele de inactivitate se măsoară pe întregul istoric până la acea dată. În graficul săptămânal, un client revenit are cel puțin o comandă înaintea zilei de luni. Sumele includ toate plățile asociate clientului, inclusiv taxele de procesare ale plăților rambursate. Câștigul este estimat înainte de cheltuielile operaționale. O decontare lipsă lasă valoarea necompletată.

Ruta privată GET `/api/customers?from=AAAA-LL-ZZ&to=AAAA-LL-ZZ` este disponibilă în modul direct pentru administrator și parteneri. Refolosește în memorie plățile Comenzi LIVE. Răspunsul conține numai nume prescurtate și statistici. Raportul Connect poate păstra intern amprente ale referințelor și sumele necesare potrivirii rambursărilor. Prima deschidere cu un raport vechi poate programa o singură verificare SQL, cu o pauză de minimum o oră între încercări. Fără date individuale în CSV, în copia locală sau în pagina HTML inițială.

## Comenzi LIVE

În **Comenzi LIVE** poți comuta între „În lucru” și „Plăți Stripe”. Orele sunt cele ale României. Cardul de curieri se verifică separat, o dată pe minut. O listă nominală expiră la 90 de secunde de la momentul raportării. [Detalii despre sursele de disponibilitate](curieri-backend.md).

### În lucru

Această vedere devine implicită după configurarea accesului la livrări. Cât timp accesul lipsește, pagina deschide plățile și explică în „În lucru” de ce lipsesc comenzile. Doar o listă validă, fără comenzi, afișează zero.

1. Cereți echipei backend un cont de serviciu dedicat, cu rol Admin, fără OTP, folosit doar de acest Worker (procedura este în `INTEGRATIONS.md` din backend). Workerul se autentifică o dată prin `POST https://app.green-go.ro/api/users/login`, păstrează sesiunea doar în memorie și o reînnoiește cu 5 minute înainte de expirare. Căutarea comenzilor (`POST /api/deliveries/search`) folosește filtrul `AllDeliveries` și stările active din Administrare.
2. Introduceți în Cloudflare, ca secrete ale Workerului privat, `GREENGO_ADMIN_EMAIL` și `GREENGO_ADMIN_PASSWORD`. Nu le scrieți în fișiere sau mesaje. Dacă lipsește oricare dintre ele, serverul nu interoghează aplicația de livrări. Dacă autentificarea eșuează, „În lucru” apare indisponibil (nu gol), iar Workerul reîncearcă după 60 s. Motivul (de exemplu `HTTP 401` sau `unexpected response`) apare ca `GreenGO admin login failed: …` în **Workers & Pages → greengo-dashboard → Logs → Real-time logs**, fără e-mail, parolă sau token. Tokenul de sesiune este citit din `userToken.token` al răspunsului de login. Eliminarea secretelor dezactivează integrarea.
3. Comenzile se verifică o dată pe minut. Workerul păstrează ultimul răspuns 55 s și îl împarte între toți utilizatorii conectați, astfel că backendul primește cel mult o căutare pe minut, indiferent de numărul de ferestre deschise. `merchantName` este preferat pentru denumirea restaurantului. Activați `GREENGO_PICKUP_IS_NAME=true` numai dacă echipa confirmă că `pickupAddress` este denumirea comercială. Altfel, în lipsa numelui se folosește ID-ul restaurantului.
4. Verificați numărul de comenzi în fiecare etapă, o ridicare întârziată și o comandă fără curier în raport cu Administrare, la aceeași oră. Comenzile de ieri încă active rămân în listă. Totalul sumelor este marcat incomplet dacă lipsește o valoare.

Ruta privată `GET /api/deliveries` necesită Cloudflare Access și aceleași verificări ca lista de plăți. Workerul partajează temporar datele în memorie între cititori, fără a le adăuga în istoricul financiar sau în exporturi. La schimbarea filei se opresc verificările operaționale. O eroare de acces la backend, o listă paginată sau o comandă duplicată nu se afișează ca listă validă.

### Plăți Stripe

Plățile de azi sunt afișate cu cea mai recentă prima. Fiecare rând reprezintă o plată în lei confirmată și capturată de Stripe. Starea „Plătită” confirmă încasarea. Două plăți distincte pentru aceeași comandă apar separat. O rambursare actualizează rândul plății inițiale.

- Filtrează după perioadă și restaurant sau caută după nume, e-mail ori numărul comenzii. Lista arată numele prescurtat. Deschide plata pentru numele complet, e-mail și celelalte detalii disponibile. Istoricul clientului include toate plățile asociate din datele încărcate, inclusiv cele din afara perioadei și de la alte restaurante.
- Pentru nume și e-mail, Workerul verifică întâi profilul Stripe, apoi datele de facturare. Pentru e-mail poate folosi și adresa de pe chitanță. Dacă lipsesc, câmpurile rămân indisponibile. Istoricul se grupează după e-mail sau, în lipsa lui, după identificatorul Stripe al clientului. Dacă lipsesc ambele, plățile anonime rămân separate. Dacă numele restaurantului nu este încă disponibil, apare „Restaurant” cu un cod scurt.
- În modul `live`, notificările Stripe declanșează sincronizarea. Browserul verifică starea la fiecare 15 secunde când pagina este vizibilă sau când sunetul este pornit în **Comenzi LIVE**. În fundal, browserul poate întârzia ori suspenda verificările.
- Activează **Sunet pornit** printr-un clic pe **Sunet oprit**. Butonul ▶ **Test** redă local soneria „Telefon clasic” și mesajul în română, fără a înregistra o comandă. Activarea este valabilă până la oprirea sunetului, ieșirea din Comenzi LIVE sau reîncărcarea paginii.
- În **În lucru**, activarea sunetului încarcă și lista de plăți. Alertele anunță plățile noi de azi. În **Plăți Stripe** se aplică filtrele selectate. Prima citire, schimbările de stare ale livrării, rambursările și contestațiile nu generează alerte. Mai multe plăți noi primite împreună produc un singur anunț.

Fila este disponibilă în dashboardul găzduit și necesită citirea directă din Stripe. Browserul cere detaliile separat prin `GET /api/orders`, fără parametri, cu o sesiune Cloudflare Access validă și antetul `X-Green-Go: 1`. Workerul acceptă cererea doar pe domeniul dashboardului și respinge cererile din alte origini. Răspunsul are `Cache-Control: private, no-store`.

La sincronizare, Durable Object păstrează lista temporar în memorie. După o repornire, prima deschidere a filei poate necesita o nouă citire directă din Stripe. Cererile simultane folosesc aceeași citire. Cât timp lista este în memorie, actualizarea denumirilor restaurantelor folosește datele deja încărcate.

În **Comenzi LIVE**, proprietarul și partenerii pot folosi **Exportă CSV** pentru toate paginile care corespund perioadei, restaurantului și căutării curente. Browserul generează fișierul din lista încărcată, cu un rând pentru fiecare plată și ora României. Exportul include numele prescurtat din tabel, restaurantul, numărul comenzii, suma, rambursările, suma rămasă, câștigul GreenGO estimat când este disponibil și starea plății. E-mailurile, identificatorii interni și textul căutării nu sunt exportate. Păstrează fișierul privat.

Raportul salvat, pagina HTML inițială, celelalte exporturi CSV și copia locală prin `/api/snapshot` exclud numele și adresele de e-mail ale clienților, precum și numerele comenzilor.

## Previziuni

În **Previziuni**, alege 7 sau 30 de zile, finalul lunii ori al anului. Intervalele calendaristice cumulează istoricul disponibil și estimările. Cele mobile încep cu prima zi încă neîncheiată din raport. Alege indicatorul pentru grafic, clasamentul restaurantelor și analiza preciziei. Filtrul restaurantului se aplică detaliilor zilnice, necesarului de curieri și exportului CSV. Obiectivele sunt lunare pentru întreaga platformă. Câștigul GreenGO exclude costurile operaționale.

**Finalul lunii** include activitatea din luna raportului. **Finalul anului** include și activitatea din lunile anterioare ale aceluiași an. În decembrie, componenta estimată pentru zilele rămase este identică în ambele variante pentru același scenariu. Tabelul anual separă lunile realizate de cele estimate.

**Anul următor** afișează anul calendaristic complet, de la 1 ianuarie la 31 decembrie, inclusiv 29 februarie în anii bisecți. Fiecare lună poate fi deschisă pentru detalii zilnice. Estimarea extrapolează săptămânile observate, fără creștere sau sezonalitate implicită. Sunt aplicate doar excepțiile salvate pentru datele respective. Arhiva reține prima proiecție pe 12 luni pentru cele trei scenarii. Când anul începe, în **Finalul anului** poți compara estimările inițiale cu rezultatele lunilor încheiate.

În versiunea publică, scenariul de buget pentru 2027 și țintele lunare din `src/greenfield.mjs` sunt exemple fictive. Istoricul Stripe și rezultatele efective sunt calculate separat.

Doar proprietarul poate salva obiective, ritmul pentru testul orar și excepții de program. În **Program de sărbători**, selectează data și alege pentru fiecare restaurant **Normal**, **Închis** sau **Ore speciale**. Poți pregăti mai multe date și salva împreună. Orele sunt întregi, în ora României, cu ora de închidere exclusă. Revino la **Normal** pentru a elimina o excepție. Aceste setări influențează doar simularea, fără efect asupra aplicației de comenzi. **Ritm orar** estimează necesarul simultan la orele de vârf. Valoarea salvată rămâne independentă de alocarea zilnică și salarii.

Modelul comun din `src/forecast.mjs` folosește până la 28 de zile, cu o fereastră inițială de 14 zile. Include săptămâni suplimentare dacă fiecare are cel puțin patru zile active. Media se calculează pe restaurant, zi a săptămânii și oră. Într-o zi parțială se adaugă la plățile cunoscute doar estimarea pentru timpul rămas. De la ora 21 se consideră încheiată ziua dacă raportul acoperă această oră. Diferența absolută dintre volumele celor două săptămâni recente împărțită la suma lor dă variația scenariilor de volum. Banda nu are o probabilitate statistică asociată. Câștigul se proiectează folosind ponderea recentă în brut a fiecărui restaurant și rămâne indisponibil dacă lipsesc datele de reconciliere.

După sincronizările de seară și la salvarea setărilor între 21 și miezul nopții, Workerul păstrează ultima estimare realistă pentru ziua următoare. Sunt păstrate până la 90 de înregistrări, fără recalcularea celor trecute. Interfața compară până la 30 de zile încheiate cu estimările deja salvate. O zi fără estimare rămâne în afara comparației.

În „Precizia previziunilor”, abaterea zilnică este valoarea realizată minus estimarea afișată. Semnul „+” indică un rezultat peste estimare, „−” unul sub estimare, iar zero indică egalitate la precizia afișată. Abaterea absolută medie folosește valorile originale, fără rotunjiri intermediare. Zilele cu depășiri și cele sub estimare contribuie deopotrivă la această medie.

Separat, **Previziunea inițială și rezultatul real** păstrează primele scenarii disponibile seara pentru finalul lunii. Dacă există excepții de program, păstrează și scenariul realist cu program normal. Arhiva include valorile rotunjite afișate în carduri, data de referință și estimările zilnice fără rotunjire pentru zilele rămase. Sincronizările ulterioare și modificările programului păstrează referința inițială. Alege luna și scenariul de comparat din selectoarele acestei secțiuni.

Comparația perioadei estimate se actualizează după fiecare zi calendaristică acoperită integral de Stripe. Totalul lunar apare după prima sincronizare care include ultima zi completă. Diferența este rezultatul real minus estimarea. Eroarea procentuală este raportul dintre valoarea absolută a diferenței și valoarea absolută a rezultatului real. La un rezultat real de zero, procentul este indisponibil. Ultimele corecții și rambursări din Stripe se reflectă în rezultatele reale.

Setările și istoricul stau în Durable Object, separat de raportul pentru PC. `POST /api/forecast` cere sesiune de administrator, aceeași origine, antetul `X-Green-Go: 1` și o versiune curentă a setărilor. La HTTP 409, reîncarcă pagina înainte de a reface modificările. Partenerii pot vizualiza programul și compara scenarii fără a salva modificări.

## Stripe și actualizarea datelor

### Configurare în etape

Verifică modul Live și contul Stripe selectat pentru ambele chei și pentru destinație. Salvează fiecare valoare în **Variables and Secrets** la Worker, cu tipul **Secret** criptat. Păstrează dezactivate accesul la conturi conectate și toate permisiunile de scriere. Evită valorile în comenzi, cod, fișiere, mesaje și jurnale.

1. Păstrează `STRIPE_READ_KEY` cu **Data → Queries → Read**. Aceasta este cheia restricționată pentru [Stripe Queries](https://docs.stripe.com/data/api/queries). Împreună cu configurația Access este necesară în toate modurile. Singură, activează raportarea SQL orară și manuală.
2. Adaugă separat `STRIPE_DIRECT_KEY`, o cheie restricționată cu **Charges and Refunds → Read** și **Customers → Read**. Workerul citește [GET /v1/charges](https://docs.stripe.com/api/charges/list) cu `data.customer` și `data.balance_transaction` extinse. Verifică printr-o actualizare manuală totalurile, clienții și comisioanele. Dacă Stripe refuză extinderea tranzacției de sold, verifică în Workbench permisiunea de citire indicată de Stripe pentru comisioane. Confirmă că `/api/status` arată `mode: direct` și că a fost publicat un raport nou.
3. Cu domeniul separat configurat și certificatul HTTPS valid, creează în Stripe Workbench o [destinație webhook](https://docs.stripe.com/webhooks) pentru contul propriu, cu evenimente de tip **Snapshot** la `https://stripe-events.example.invalid/stripe`. Folosește exact lista `EVENT_TYPES` din [webhook.mjs](webhook.mjs). Salvează secretul de semnare al acestei destinații în `STRIPE_WEBHOOK_SECRET`. Modul `live` indică prezența configurației. Verifică și livrarea în Stripe, apoi ora raportului și intrarea „Notificare Stripe” din istoricul administratorului. Poți retrimite un eveniment existent fără a iniția o plată. Un eveniment deja procesat și reținut pentru deduplicare primește confirmare fără o nouă sincronizare.

### Izolare și prelucrare

Păstrează Access pe întregul domeniu al dashboardului. Domeniul pentru notificări acceptă exclusiv `POST /stripe` fără parametri. Restul căilor, inclusiv pagina și API-ul dashboardului, răspund cu 404. Endpointul răspunde cu 503 în lipsa configurației, 400 la semnătură invalidă și 204 pentru notificări valide acceptate. Verificarea HMAC-SHA256 folosește corpul original de maximum 256 KiB și o toleranță de 5 minute. Sunt respinse evenimentele de test și cele pentru conturi conectate.

La orice oră, evenimentele relevante programează citirea datelor prin API. În Durable Object se rețin cel mult 512 amprente SHA-256 ale identificatorilor pentru deduplicare, filtrate la patru zile la primirea unui nou eveniment. Sumele vin din recitirea istoricului, astfel încât retransmiterile sau livrarea în altă ordine nu dublează plățile. Workerul procesează temporar datele clienților în memorie. Raportul salvat conține agregate. Scrierea atomică păstrează ultimul raport valid.

Citirea directă are o limită de **40 de pagini a câte cel mult 100 de înregistrări**, inclusiv încercările eșuate din tot istoricul. Dacă mai există pagini, actualizarea eșuează cu `INCOMPLETE`. Planifică prelucrarea pe loturi înainte ca istoricul să atingă 4.000 de înregistrări. Limitele de execuție pot interveni și mai devreme.

### Program și reconciliere

Serviciul [Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) pornește verificarea la fiecare oră între 09:00 și 20:00 UTC. Filtrul Europe/Bucharest păstrează 11 verificări între 12:00 și 22:00 inclusiv, indiferent de ora de vară. În ambele moduri directe, verificările programate și cele pornite de proprietar citesc plățile prin API. Actualizările manuale sunt limitate la una pe minut. Fila vizibilă verifică `/api/status` la 15 secunde în modul cu notificări și la 90 de secunde în celelalte moduri. Verificarea stării nu apelează Stripe. **Comenzi LIVE** poate reciti plățile dacă lista lipsește din memorie.

La 12:00, modurile directe mai pornesc două interogări SQL pentru zilele încheiate. Se compară încasările, rambursările, comisioanele, distribuțiile și grupurile de clienți până la miezul nopții locale. Rezultatul `reconciliation` este vizibil doar administratorului. Dacă istoricul rămâne neconfirmat, verifică accesul la Queries, întârzierea sursei și eventualele ajustări recente din Stripe. Raportul direct rămâne disponibil.

### Restaurante

Prima citire directă reușită și verificarea de la prânz declanșează separat interogarea din `sql/restaurante.sql`. O actualizare manuală poate relua verificarea dacă există date neconfirmate și a trecut cel puțin o oră de la ultima încercare. Detaliile sunt agregate pe zi în București și cont Stripe Connect. Se păstrează doar o amprentă a contului, numele comercial și agregate. Identificatorii plăților, comenzilor și clienților nu ajung în clasament. Cele două roluri existente pot accesa clasamentul și exportul. Formatul pentru PC de la `/api/snapshot` rămâne neschimbat.

Formula în bani este `brut − rambursări − transferuri + recuperări + comision GreenGO − comision restituit − taxe Stripe`. O rambursare nouă poate preceda datele despre transferul invers și comisionul restituit. În acest caz, câștigul așteaptă verificarea. O plată nouă cu transfer integral și comision disponibil intră direct în calcul. Versiunea ultimei verificări reușite se transmite ca `restaurantVersion` pentru reîmprospătarea paginii fără a schimba ora plăților.

### Revenire și rotație

Pentru a rămâne doar cu citirea directă și verificarea zilnică, dezactivează destinația în Stripe și retrage `STRIPE_WEBHOOK_SECRET` din Worker. Pentru revenirea la SQL orar retrage și `STRIPE_DIRECT_KEY`. Păstrează `STRIPE_READ_KEY`, Access și stocarea existentă. Verifică modul și sincronizarea după schimbare. Un raport SQL mai vechi decât raportul direct este respins până când sursa analitică îl ajunge din urmă. O eroare de acces cu o cheie configurată necesită remediere sau revenire explicită. Pentru rotație, salvează noul secret, verifică funcționarea și apoi revocă vechea valoare la sursă.

## Mediana plăților

Raportul grupează sumele brute capturate după zi, oră locală și valoare în bani. Câmpul `amounts` conține grupuri `oră:sumă:număr`, separate prin virgulă. Nu conține adrese sau ID-uri. La volume mici, sumele individuale pot fi deduse din grupuri. Protejează rapoartele și exporturile ca date financiare. Validarea verifică numărul de plăți și brutul pe fiecare oră, plus tranșele valorice zilnice. Mediana lipsește din rapoartele vechi până la prima sincronizare cu noua interogare.

## Calitatea datelor și monitorizare

Înainte de înlocuire, fiecare zi din raportul precedent trebuie să își păstreze acoperirea plăților capturate și identificabile. Modificările de comisioane, rambursări și dispute sunt permise. În modul exclusiv SQL, o serie incompletă poate declanșa o singură reluare a perechii de interogări. În modul direct, datele incomplete, învechite sau erorile temporare permit până la trei reluări, după 5, 15 și 60 de secunde. Dacă diferența persistă, verifică în Stripe ziua afectată și sursa corecției. Raportul anterior rămâne activ.

Administratorul poate vedea ultimele 20 de sincronizări, reluările și eventualele date afectate, precum și descărca raportul agregat prin `/api/snapshot`. Întârzierea sincronizării se semnalează după 15 minute de la o rulare așteptată. Separat, se semnalează un decalaj de cel puțin 3 ore între preluare și ora datelor Stripe. Alertele sunt afișate în aplicație.

## Copia de pe PC

Numai administratorul poate conecta din Chrome fișierul dedicat `Green-Go-PC.json`. Browserul reține în IndexedDB referința la fișier. La confirmarea unui raport nou, fila autentificată cere raportul agregat prin `/api/snapshot`. Orice cerere trece prin aceleași verificări de acces. Fișierul rămâne local și conține date financiare în clar. Nu există o a doua bază de date în cloud pentru acest transfer. La reconectare, se păstrează versiunea mai recentă. Vezi și instrucțiunile din [README](../README.md).

## Verificare și publicare

Din rădăcina depozitului, rulează `npm ci` pentru Wrangler și Miniflare. În directorul `dashboard/`, instalează Playwright cu `npm install --no-save --package-lock=false --prefix . playwright`. Folosește Node.js 24 sau mai nou și Chrome. Verificările de mai jos folosesc răspunsuri simulate.

```powershell
node cloud/prepare.mjs
node --test tests/access.mjs tests/jobs.mjs tests/stripe-cloud.mjs tests/history.mjs tests/recurrence.mjs tests/mirror.mjs tests/pc.mjs tests/coverage.mjs tests/closing.mjs tests/median.mjs tests/payment-histogram.mjs tests/direct.mjs tests/webhook.mjs tests/reconcile.mjs
node --test tests/restaurants.mjs tests/orders.mjs tests/orders-cold.mjs tests/couriers.mjs tests/deliveries.mjs tests/backend-auth.mjs tests/ci-config.mjs tests/forecast.mjs tests/forecast-cloud.mjs tests/greenfield.mjs
node tests/sync.mjs
node build.mjs --demo
node tests/browser.cjs
node tests/business.cjs
node tests/hosted-ui.mjs
node tests/restaurants-ui.mjs
node tests/orders-ui.mjs
node --test tests/customers.mjs tests/customer-settlement.mjs
node tests/customers-ui.mjs
node tests/forecast-ui.mjs
node tests/worker-access.mjs
node tests/cloud-integration.mjs
node tests/live-integration.mjs
npx wrangler deploy --config cloud/wrangler.example.toml --dry-run
```

### Publicare automată

Workflow-ul [deploy-dashboard.yml](../../.github/workflows/deploy-dashboard.yml) publică Workerul `greengo-dashboard` la fiecare push pe `main` care modifică `dashboard/**`. Îl poți porni și manual din **Actions → Deploy dashboard to Cloudflare Workers → Run workflow**. Rulează `node cloud/prepare.mjs` și testele fără browser, apoi publică doar codul.

Configurația folosită în CI este generată de [ci-config.mjs](ci-config.mjs) din exemplu, fără `[vars]` și fără `[[routes]]`. Cu `keep_vars = true`, variabilele (`EVENTS_ORIGIN`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` etc.), secretele și domeniile personalizate rămân cele din **Workers & Pages → greengo-dashboard → Settings**. Acolo se modifică, nu în GitHub. Secretul `CLOUDFLARE_API_TOKEN` este cel folosit și pentru site și trebuie să permită editarea Workerelor. Testele Playwright nu rulează în CI; rulează-le local înainte de schimbări de interfață.

Poți seta `MINIFLARE_PATH` pentru o instalare separată a Miniflare. Comanda cu `--dry-run` verifică pachetul local. Înainte de orice publicare separată, configurează valorile private și verifică domeniile, contul și politica Access. Verifică dacă o vizită fără sesiune cere autentificare pentru pagină, API și resurse.
