# GreenGO Delivery · Dashboard

**[Configurarea comenzilor în lucru și a curierilor](cloud/comenzi-live.md)** conține contractul API, setările Cloudflare și pașii de verificare pentru portalul existent. Pentru conectarea backendului este suficientă configurarea Workerului instalat.

Versiunea online include Comenzi LIVE, plăți, clienți, restaurante, activitate și previziuni. Ipotezele financiare din exemplul public sunt fictive. Codul pentru Cloudflare și versiunea offline folosesc aceleași calcule. Directorul `dashboard/` este exclus din resursele statice ale site-ului de prezentare.

## Pornire cu date fictive

Din directorul `dashboard/`, cu Node.js 24 sau mai nou, rulează `node build.mjs --demo` și deschide `demo.html`. Nu sunt necesare chei sau date de la Stripe. Exemplul folosește `tests/sample.cjs` și păstrează separat raportul privat.

## Prima utilizare cu date proprii

Pentru import, creează directorul `data/`, pune acolo raportul autorizat sub numele `Green-Go-PC.json` și rulează `node mirror.mjs --once`. Pe Windows poți alege direct fișierul descărcat prin `Importa raport.cmd`. Comanda `node build.mjs --check` validează raportul, iar `node build.mjs` regenerează `index.html`. Păstrează local fișierele din `data/` și pagina generată.

Instrucțiunile de configurare și testare sunt în [ghidul Workerului](cloud/README.md). Versiunea publică nu conține configurația instalării sau datele financiare.

## Dashboard privat online

Deschide adresa privată configurată pentru aplicație. Autentificarea se face prin Cloudflare Access. Aplicația verifică suplimentar identitatea semnată înainte de a trimite pagina, fișierele sau rezultatele API. Partenerii autorizați pot consulta graficele, filtra datele și exporta CSV. Doar proprietarul poate porni o actualizare manuală. Folosește butonul de deconectare la finalul sesiunii.

Proprietarul alege **Cloudflare** pe ecranul de conectare. Ca partener, introdu adresa autorizată, apasă **Send login code** și introdu [codul primit pe e-mail](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/).

Versiunea online păstrează ultimul raport valid în Cloudflare. Evenimentele Stripe semnate pot declanșa actualizări la orice oră. Verificările automate sunt programate între 12:00 și 22:00 inclusiv, ora României. Butonul **Actualizează** rămâne disponibil proprietarului.

## Dashboard local

Deschide **Green Go.cmd** pe calculatorul Windows pentru a porni serviciul de actualizare și a deschide pagina în browser. După o repornire a calculatorului, folosește din nou această scurtătură. Poți consulta și **index.html** complet offline. Păstrează fișierele și exporturile CSV private.

Pentru o copie fără interogări suplimentare, intră ca proprietar pe pagina online, apasă **Următoarea sincronizare** și alege **Descarcă raportul pentru PC (JSON)**. Pe calculator deschide **Importa raport.cmd** și alege fișierul descărcat. Se verifică structura, istoricul și orele înaintea înlocuirii copiei. Importă numai rapoarte proprii din sursa autorizată. Păstrează și fișierul JSON în siguranță.

## Navigare

- În **Rezumat → Azi**, comparația cu ziua de acum o săptămână folosește doar orele încheiate la ambele date. Cardurile de sus includ și plățile cunoscute din ora incompletă. Avertizarea apare când brutul scade cu cel puțin 30% față de o zi de referință cu minimum 5 plăți. Valoarea mediană se calculează din distribuția sumelor plătite. Pentru un număr par de plăți se face media celor două valori centrale.
- În **Clienți**, frecvențele 1, 2, 3, 4 și 5+ sunt exclusive. Încasările brute per client includ numai plățile asociate unei adrese. Retenția la 7 și 30 de zile cere o plată într-o zi ulterioară și o perioadă completă de observare. Poate folosi zile de după intervalul selectat. Fără clienți eligibili apare „—”.
- **CSV zilnic** descrie fiecare zi, iar **Sumar CSV** numără clienții unici pe întregul interval. În **Activitate** sunt exportate doar orele acoperite de date. Orele viitoare lipsesc din export. Pe telefon, în **Plăți**, atinge ziua pentru detalii despre taxe și rambursări.
- În **Activitate → Livrări**, proprietarul poate descărca un model și încărca un CSV UTF-8 cu antetul `data;livrate;anulate;minute_livrare_total`. Completează data în format AAAA-LL-ZZ, numere întregi și durata cumulată în minute pentru livrările finalizate. Include explicit zilele cu zero. Datele operaționale rămân doar în memoria filei până la reîncărcare. Nu apar partenerilor și nu se trimit către Stripe sau Cloudflare.

- **Azi** arată ziua în curs după ora României, până la ora sursei Stripe indicată pe ecran. Poți alege azi și ca dată de sfârșit în calendar. Intervalele care conțin date parțiale nu au comparații cu zile complete. Numele fișierului CSV indică ora datelor parțiale. După ora 21, intervalele mobile pot include ziua curentă dacă sursa acoperă această oră. Dacă sursa încă nu acoperă ziua curentă, butonul **Azi** rămâne inactiv până la următoarea sincronizare cu date disponibile.

- În **Rezumat**, alege perioada din calendar. Apasă pe titlul graficului pentru a schimba indicatorul sau pe intervalul punctat pentru a ascunde comparația. Cu graficul selectat poți folosi săgețile stânga și dreapta.
- În **Plăți**, filtrează zilele și sortează după orice coloană. Exportul include toate paginile care trec de filtru.
- În **Clienți**, fiecare adresă de e-mail distinctă reprezintă un client estimat. **Clienți cu 2+ plăți** numără o singură dată fiecare client cu cel puțin două plăți reușite și capturate în intervalul ales, inclusiv în aceeași zi. **Rata de recurență** împarte acest număr la totalul clienților unici identificați în același interval. Fără clienți identificați rata apare ca „—”. Diferența față de intervalul anterior este exprimată în puncte procentuale.
- **Clienți după prima plată** separă clienții noi în interval de cei care plătiseră și înainte. În **Clienți activi pe zile**, un client apare o dată pe fiecare zi în care a plătit. Suma revenirilor zilnice poate depăși numărul de clienți recurenți.
- În **Activitate**, fiecare celulă însumează datele din perioada aleasă pentru o zi a săptămânii și un interval de o oră. Legenda folosește praguri fixe pentru plăți (0, 1, 2, 3 și 4 sau mai multe) și încasări brute (0 lei, sub 100 lei, de la 100, 200 și 300 lei). Selectează o celulă pentru a vedea numărul de plăți și suma exactă. Pe ecranele înguste sunt ascunse orele din afara intervalului activ. Exportul include doar intervalele acoperite de date și respectă filtrul pe zi.
- **Exportă CSV** generează fișiere UTF-8 cu separator punct și virgulă. În Rezumat și Clienți sunt incluse date zilnice.

## Date și actualizare

Cloudflare colectează datele din Stripe inclusiv cu PC-ul oprit. Frecvența citirilor depinde de modul configurat, de evenimentele primite și de actualizările manuale. Vezi [sincronizarea cu Stripe](cloud/README.md#stripe-și-actualizarea-datelor).

Pentru sincronizarea copiei de pe PC, păstrează dashboardul online deschis într-o filă Chrome autentificată ca proprietar. La prima conectare sau după expirarea permisiunii, apasă **Următoarea sincronizare → Conectează fișierul de pe PC** și alege `data/Green-Go-PC.json`. În Chrome poate apărea și **Reconectează fișierul**. Site-ul poate citi și scrie acest singur fișier. Nu îl folosi pentru alte date. Opțiunea **Oprește copierea** elimină legătura salvată în profilul de browser. Permisiunea se poate revoca și din Chrome.

Serviciul pornit de **Green Go.cmd** urmărește fișierul și actualizează `index.html` după validare, inclusiv la revenirea pe site după o întrerupere. Opțional, o automatizare locală Codex poate verifica aceeași copie între 12:00 și 22:00 inclusiv. Comanda `node mirror.mjs --scheduled` așteaptă cel mult 10 minute raportul orei curente. Cu `node mirror.mjs --once` se poate prelua imediat copia salvată. Niciuna dintre comenzi nu interoghează Stripe. Dacă fila este închisă, Chrome o suspendă sau sesiunea expiră, ultima versiune validă rămâne disponibilă pe PC. Dashboardul online își continuă programul independent.

Butonul **Actualizează** pornește cele două interogări pentru întregul istoric până la momentul cererii. Astfel, rambursările înregistrate ulterior se reflectă la plățile inițiale. Antetul separă ora sincronizării de ora până la care Stripe avea date. Plățile recente pot apărea cu întârziere. Dacă sursa nu acoperă ziua de ieri sau accesul a expirat, pagina păstrează ultimul raport valid.

Serviciul de pe `127.0.0.1:47831` ascultă exclusiv pe acest calculator. Verifică identificatorul local generat la prima compilare, acceptă numai comenzi prestabilite și returnează doar starea operației. Nicio cheie Stripe nu este stocată în pagină. Cât timp pagina este vizibilă și serviciul rulează, aceasta verifică starea locală la 90 de secunde și reîncarcă o versiune nouă. Aceste verificări nu accesează Stripe.

Verifică [accesul la Stripe](https://docs.stripe.com/mcp#manage-mcp-access-and-sessions) și [condițiile de utilizare pentru Queries API](https://docs.stripe.com/data/api/queries) înainte de o integrare cu date reale.

### Procedură de regenerare cu conectorul Stripe

Pentru o sincronizare manuală din PowerShell rulează `node sync.mjs` în folderul proiectului. Acesta folosește interfața publică [Codex App Server](https://learn.chatgpt.com/docs/app-server), cu o sesiune temporară de citire, fără un mesaj către model. Folosește `node launch.mjs --status` pentru a verifica serviciul butonului și `node launch.mjs --stop` pentru a-l opri. Oprirea serviciului nu dezactivează automatizarea din Codex.

Pentru actualizarea dintr-o sesiune Codex cu instrumentele Stripe deja conectate, urmează pașii de mai jos.

1. Selectează **GREEN GO DELIVERY S.R.L.** în modul Live. Folosește numai interogări de citire și agregare.
2. Rulează `node queries.mjs` pentru JSON cu cele două texte SQL și limita UTC exclusivă. Opțional, `node queries.mjs 2025-03-15` fixează ultima zi inclusă. Se folosește Europe/Bucharest, inclusiv ora de vară.
3. Cu Stripe Analytics, verifică tabelele `charges`, `balance_transactions` și `customers`, apoi rulează separat SQL din `days` și `contacts`. Pentru fiecare, citește rezultatul integral, pagină cu pagină. Verifică să fie complet, să aibă numărul de rânduri indicat și `refreshed_at` cel puțin egal cu `boundary`. Dacă sursa are întârzieri, folosește doar zile complete, cu aceeași limită la ambele interogări.
4. Transmite la intrarea standard a comenzii `node sync.mjs --import` un obiect JSON cu `end` (ultima zi completă), `partialDay` (dacă apare în rezultatul comenzii `node queries.mjs`, inclusiv în lipsa plăților de azi), `refreshed` (cel mai vechi dintre cei doi timpi de actualizare UTC), `days` și `contacts` (liste de obiecte din câmpul `data` al rândurilor, în ordinea interogării). Nu include identificatori, date de contact, autorizări sau linkuri de descărcare. Dacă ziua de ieri nu este completă, păstrează versiunea anterioară.
5. Importul validează datele și generează `data/stripe.json` și `index.html`, inclusiv ora locală a sincronizării `syncedAt` stocată în UTC. Rulează `node build.mjs --check`. Pentru modificări de design, `node build.mjs` reface pagina fără a schimba ora sincronizării. Testele din `node tests/browser.cjs` și `node tests/refresh.cjs` folosesc Playwright și Chrome. Doar `node tests/refresh.cjs --live` solicită o actualizare reală prin serviciul local.

## Definiții

Brutul adună plățile Stripe reușite și capturate după ziua locală a inițierii. Sumele din sursă sunt în bani. Generatorul acceptă RON și respinge amestecarea valutelor. Netul este brutul minus rambursările cumulate aferente și comisioanele din tranzacțiile de sold asociate. Alte operațiuni din sold, disputele, taxele independente și viramentele bancare nu intră în calcul. Dacă lipsește o asociere validă cu comisionul, netul este indisponibil pentru intervalul afectat. Acest calcul SQL poate diferi de indicatorii standard Stripe.

Interogarea pentru clienți compară în Stripe adresele de e-mail după eliminarea spațiilor de la capete și transformarea în litere mici. Exportă numai date calendaristice, monedă și totaluri agregate. Pentru fiecare zi activă, `prev_d` indică ziua activă anterioară, iar `second_d` este data celei de-a doua plăți începând cu ziua respectivă, inclusiv. Calculul pe interval folosește doar prima zi activă a fiecărui client în interval și verifică dacă a doua plată a avut loc până la finalul intervalului. Două persoane cu aceeași adresă pot apărea ca un singur client. O persoană cu mai multe adrese poate apărea de mai multe ori. O plată reușită nu confirmă livrarea unei comenzi. Definiția poate diferi de indicatorii standard Stripe.

Fontul Manrope este inclus local, cu licența din `assets/LICENSE`. Sigla originală GreenGO din `assets/greengo.png` este inclusă în pagină la fiecare actualizare.
