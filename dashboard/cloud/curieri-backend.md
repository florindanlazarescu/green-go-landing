# GreenGO · Curieri în Comenzi LIVE

## Surse de date

Workerul privat `greengo-dashboard` citește curierii din backendul `https://app.green-go.ro` în două moduri:

- `GET /api/admin/couriers` returnează lista nominală. Este o rută numai pentru Admin. Workerul o apelează cu JWT-ul obținut prin autentificarea contului de serviciu Admin dedicat (`POST /api/users/login` cu `GREENGO_ADMIN_EMAIL` și `GREENGO_ADMIN_PASSWORD`), aceeași sesiune folosită pentru fila În lucru.
- `GET /api/users/available-couriers` este ruta publică folosită de aplicația clientului. Răspunsul conține un singur număr întreg. Ruta rămâne deschisă și se citește fără autentificare, ca rezervă.

Exemplu fictiv de răspuns pentru lista nominală

```json
{
  "asOf": "2026-12-23T10:20:00Z",
  "couriers": [
    { "id": 41, "name": "Daria Popescu", "available": true },
    { "id": 42, "name": "Victor", "available": false },
    { "id": 43, "name": null, "available": true }
  ]
}
```

- `asOf` indică momentul măsurării, în UTC. Portalul verifică lista o dată pe minut și respinge listele cu o vechime de cel puțin 90 de secunde sau datate cu peste 5 secunde în viitor.
- `couriers` este lista completă a curierilor, fără paginare, ordonată după ID, cu o singură intrare per ID numeric pozitiv. Un răspuns gol valid confirmă că nu există curieri. Răspunsurile au `Cache-Control: no-store`.
- `name` este numele din profil sau `null`. Backendul nu trimite e-mail, telefon, tarif sau poziție GPS.
- `available` exprimă opțiunea curierului de a primi comenzi noi, declarată în aplicația GreenGO prin check-in.

## Ce afișează portalul

Panoul „Curieri disponibili” arată numărul curierilor cu `available: true` și lista tuturor curierilor, în ordinea primită, marcați „Disponibil” sau „Indisponibil”. Numele se scurtează la prenume și inițiala ultimului nume („Daria P.”). Un nume lipsă, mai lung de 100 de caractere, care conține `@`, `<`, `>`, caractere de control sau cel puțin 5 cifre consecutive se înlocuiește cu „Curier #ID”. Workerul nu transmite browserului ID-ul, e-mailul sau alte câmpuri.

Panoul nu indică dacă aplicația curierului este conectată. Backendul nu urmărește această stare.

Dacă lista nominală nu poate fi citită (autentificare respinsă, rol diferit de Admin, eroare sau listă invalidă), se afișează numai numărul public, cu mențiunea „Lista nominală este temporar indisponibilă.” Fără credențialele Admin configurate, panoul afișează numai numărul public.

## Activare și verificare

1. Configurați contul de serviciu Admin conform [activării filei În lucru](comenzi-live.md). Aceleași credențiale activează și lista nominală. Nu este nevoie de alt token.
2. Comparați panoul cu un curier care și-a declarat disponibilitatea și cu unul care a oprit-o. Portalul nu apelează `POST /api/users/check-in`, care ar modifica disponibilitatea.
3. Dezactivați temporar contul Admin sau schimbați-i parola în backend și verificați că panoul revine la numărul public, fără nume.
