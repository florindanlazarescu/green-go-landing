# GreenGO Dashboard pe Cloudflare

Aplicația folosește un Worker separat de site-ul de prezentare. Rulează comenzile din directorul `dashboard/` al depozitului.

## Configurare privată

Copiază `cloud/wrangler.example.toml` în `cloud/wrangler.toml` și completează contul Cloudflare, ruta și zona domeniului. Configurează `DASHBOARD_ORIGIN` cu originea HTTPS, fără bară la sfârșit. Completează `ACCESS_TEAM_DOMAIN` cu domeniul echipei și `ACCESS_AUD` cu identificatorul aplicației Access. Fișierul de configurare local este ignorat de Git.

Configurează `OWNER_EMAIL` cu adresa exactă a administratorului ca secret Cloudflare Workers. Fără aceasta, serverul refuză accesul. Adaugă separat `PARTNER_EMAILS` dacă este necesar. Verifică protecția Access pe întregul domeniu înainte de a configura secretul Stripe. Nu include valorile în depozit.

## Acces

- Aplicația Cloudflare Access **GreenGO Dashboard** acoperă întregul hostname. Durata sesiunii este de 24 de ore. Cele două metode de conectare selectate explicit sunt **Cloudflare** și **One-time PIN**. Politica **GreenGO Dashboard - Administrator** include doar adresa proprietarului la **Emails** și impune **Require → Login Methods → Cloudflare**. Astfel, un cod primit pe e-mail nu permite accesul de administrator.
- Politica **GreenGO Dashboard - Parteneri** permite numai adresele individuale aprobate, prin regula **Emails**. În Worker, secretul `PARTNER_EMAILS` conține aceleași adrese, separate prin virgulă. Nu stoca lista în proiect. Dacă secretul lipsește sau e gol, doar proprietarul poate intra.
- Workerul validează semnătura Cloudflare Access, domeniul emitentului, identificatorul aplicației, intervalul de valabilitate și adresa semnată. În `cloud/access.mjs`, numai proprietarul primește rolul de administrator. Partenerii au acces la raport, filtre, CSV și starea actualizării. Serverul le refuză cererile de actualizare manuală.
- La adăugarea sau retragerea unui partener, actualizează atât secretul din Worker, cât și regula din aplicația Cloudflare Access. La retragere, elimină întâi adresa din Worker și revocă sesiunile utilizatorului în Access. Lista de parteneri nu conferă drepturi administrative în Cloudflare sau Stripe.
- Identificatorul public al aplicației și domeniul echipei sunt în `cloud/wrangler.toml`. Dacă aplicația Access este recreată, actualizează `ACCESS_AUD` înainte de publicare. Păstrează `workers_dev` și `preview_urls` dezactivate și `run_worker_first` activ.
- Nu publica `index.html`, `data/`, exporturile CSV ori fișierele serviciului de pe PC. Doar sigla și cele două fonturi ajung în directorul de resurse statice. Pagina HTML este construită după autorizare. Cloudflare Access controlează vizitatorii site-ului. Administratorii infrastructurii Cloudflare își păstrează drepturile existente.

## Stripe și actualizarea datelor

Folosește o singură cheie restricționată Live din contul Green Go Delivery, cu **Data → Queries → Read**. Toate celelalte permisiuni, inclusiv cele pentru conturi conectate, rămân dezactivate. Păstrează cheia exclusiv în producție, în secțiunea Variables and Secrets a Workerului, ca secret criptat `STRIPE_READ_KEY`. Pentru rotație, salvează noua cheie, verifică o sincronizare și retrage cheia veche din Stripe. Nu include cheia în proiect, în mesaje sau în comenzi. [Ghidul Stripe pentru Queries API](https://docs.stripe.com/data/api/queries) explică permisiunile și tarifele aplicabile.

[Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) rulează în UTC. Configurația acoperă orele 09:00–20:00 UTC. Workerul permite sincronizarea doar la orele fixe 12:00–22:00 inclusiv în Europe/Bucharest. Sunt 11 porniri pe zi. Iarna este ignorat evenimentul de la 09:00 UTC, iar vara cel de la 20:00 UTC. Verificarea se face înaintea interogărilor Stripe. Stocarea reține ora programată pentru a evita pornirile duplicate. O actualizare manuală rămâne posibilă la orice oră.

În absența cheii, actualizările rămân dezactivate. Butonul manual este limitat la o cerere pe minut și folosește exclusiv interogările SQL din proiect. Cron și butonul utilizează același obiect Durable Object cu stocare SQLite. O alarmă verifică starea interogărilor până la finalizare. Validarea și scrierea atomică protejează ultima versiune reușită. Pagina verifică starea sincronizării la 90 de secunde și la revenirea în filă, fără interogări Stripe suplimentare.

## Calitatea datelor și monitorizare

Înainte de înlocuire, fiecare zi din raportul precedent trebuie să își păstreze acoperirea plăților capturate și identificabile. Modificările de comisioane, rambursări și dispute sunt permise. În cazul unei serii incomplete, Workerul repetă o singură dată perechea de interogări cu aceeași limită de timp. Dacă diferența persistă, verifică în Stripe ziua afectată și sursa corecției. Raportul anterior rămâne activ.

Administratorul poate vedea ultimele 20 de sincronizări, reluările și eventualele date afectate, precum și descărca raportul agregat prin `/api/snapshot`. Partenerii văd starea generală. Întârzierea sincronizării se semnalează după 15 minute de la o rulare așteptată. Separat, se semnalează un decalaj de cel puțin 3 ore între preluare și ora datelor Stripe. Alertele sunt afișate în aplicație.

## Copia de pe PC

Numai administratorul poate conecta din Chrome fișierul dedicat `Green-Go-PC.json`. Browserul reține în IndexedDB referința la fișier. La confirmarea unui raport nou, fila autentificată cere raportul agregat prin `/api/snapshot`. Orice cerere trece prin aceleași verificări de acces. Fișierul rămâne local și conține date financiare în clar. Nu există o a doua bază de date în cloud pentru acest transfer. La reconectare, se păstrează versiunea mai recentă. Vezi și instrucțiunile din [README](../README.md).

## Verificare și publicare

Rulează `npm ci` în rădăcina depozitului pentru Wrangler și Miniflare. Pentru testele de interfață, folosește Chrome și Playwright. Din `dashboard/` poți instala Playwright pentru testare cu `npm install --no-save --package-lock=false --prefix . playwright`. Rulează comenzile de mai jos cu Node.js 24 sau mai nou.

```powershell
node cloud/prepare.mjs
node --test tests/access.mjs tests/jobs.mjs tests/stripe-cloud.mjs tests/history.mjs tests/recurrence.mjs tests/mirror.mjs tests/pc.mjs tests/coverage.mjs
node tests/sync.mjs
node build.mjs --demo
node tests/browser.cjs
node tests/business.cjs
node tests/hosted-ui.mjs
node tests/worker-access.mjs
node tests/cloud-integration.mjs
npx wrangler deploy --config cloud/wrangler.example.toml --dry-run
```

Ultimele două teste Node folosesc Miniflare. Pentru o instalare separată se poate seta `MINIFLARE_PATH` la directorul pachetului. Testele folosesc informații simulate. Înainte de publicare, verifică destinația, contul, politica Access și fișierele statice. Publicarea separată a dashboardului folosește `npx wrangler deploy --config cloud/wrangler.toml`. O vizită fără sesiune trebuie să ceară autentificare pentru pagină, API și resurse. În sesiunea proprietarului verifică separat încărcarea, actualizarea și totalurile.
