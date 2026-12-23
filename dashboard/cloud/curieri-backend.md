# GreenGO · Curieri în Comenzi LIVE

## Ce poate citi deja portalul

Aplicația clientului folosește `GET https://app.green-go.ro/api/users/available-couriers`. Răspunsul conține un singur număr întreg, disponibil și fără o sesiune individuală. Acesta alimentează indicatorul „Curieri disponibili”. Nu putem deduce din el cine are aplicația conectată, cine are deja o livrare sau cine este liber.

## Ce avem nevoie de la echipa backend

Dacă există deja o rută privată pentru lista curierilor, avem nevoie de metoda HTTP, calea, un exemplu de răspuns anonimizat, definiția stării online și metoda de autorizare. Dacă lipsește, propunem următorul contract de citire.

`GET /api/admin/courier-presence` pe `https://app.green-go.ro` cu un token Bearer dedicat, autorizat exclusiv pentru citirea prezenței curierilor GreenGO. Calea este o propunere. Accesul trebuie validat pe server.

Exemplu fictiv de răspuns JSON

```json
{
  "asOf": "2026-12-23T10:20:00Z",
  "couriers": [
    { "id": 41, "name": "Daria", "online": true, "available": true },
    { "id": 42, "name": "Victor", "online": true, "available": false },
    { "id": 43, "name": "Mihai", "online": null, "available": true }
  ]
}
```

- `asOf` indică momentul măsurării, în UTC. Portalul respinge listele cu o vechime de cel puțin 45 de secunde.
- `couriers` este o listă completă, fără paginare, cu o singură intrare per ID numeric pozitiv. Un răspuns gol valid confirmă că lista este goală. La eroare se întoarce un cod HTTP de eroare.
- `name` conține prenumele și, dacă trebuie diferențiați doi curieri, inițiala numelui. Omiterea e-mailului, telefonului și poziției GPS este intenționată.
- `online` este confirmat de server prin conexiunea curierului sau un semnal periodic cu expirare. Documentați intervalul după care o conexiune se consideră pierdută. Dacă nu se poate determina starea, valoarea este `null`.
- `available` exprimă opțiunea curierului de a primi comenzi noi, independent de conexiune și de numărul comenzilor în curs.

Portalul afișează curierii confirmați online și arată care dintre ei și-au declarat disponibilitatea. Un curier cu `online: null` și `available: true` apare separat ca neconfirmat și nu intră în totalurile online. Curierii confirmați offline sunt omiși. Dacă lista privată e indisponibilă, se afișează numai numărul public, cu avertisment.

## Activare și verificare

1. Confirmați că backendul acceptă citirea la 15 secunde și că tokenul nu acordă drept de modificare. Răspunsurile de prezență trebuie marcate `Cache-Control: no-store`.
2. Pentru contractul propus, configurați în Workerul privat `greengo-dashboard` variabila `GREENGO_COURIERS_PATH` cu calea relativă confirmată din `/api/admin/` și secretul criptat `GREENGO_COURIERS_TOKEN`. Tokenul se introduce direct în Cloudflare. Nu se trimite prin chat, e-mail, cod sau capturi de ecran.
3. Comparați stările din portal cu un curier conectat, unul care și-a oprit disponibilitatea și unul deconectat. Verificați expirarea prezenței după pierderea conexiunii. Portalul nu apelează `POST /api/users/check-in`, care ar modifica disponibilitatea.

Pentru comenzile active, vezi [activarea filei În lucru](comenzi-live.md).
