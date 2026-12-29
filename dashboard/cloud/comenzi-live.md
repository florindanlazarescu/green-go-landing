# Activarea comenzilor în lucru

**Pentru instalarea existentă, modificați doar variabilele și secretele din Workerul `greengo-dashboard`.** Interfața și citirea din GreenGO sunt deja instalate. Păstrați codul din producție, regulile Cloudflare Access și configurarea Stripe. Ramura publică include configurări de exemplu și un buget fictiv.

## 1. Acces de citire la livrări

Emiteți un token tehnic Bearer dedicat, limitat la căutarea comenzilor GreenGO pentru toate restaurantele din Administrare. Nu acordați permisiuni de modificare sau o sesiune individuală de administrator. Workerul trimite `POST https://app.green-go.ro/api/deliveries/search` cu corp JSON.

```json
{
  "queryFilter": { "AllDeliveries": {} },
  "merchants": [],
  "statuses": ["IN_PROGRESS", "ACCEPTED", "READY_TO_PICK", "PICKED_UP"]
}
```

Răspunsul așteptat este HTTP 200 cu `Content-Type: application/json` și lista completă, inclusiv comenzile deschise înainte de miezul nopții. Exemplul folosește date fictive.

```json
{
  "deliveries": [
    {
      "orderId": 704,
      "status": "READY_TO_PICK",
      "merchantId": 23,
      "merchantName": "Restaurant demonstrativ",
      "courierName": null,
      "chargedTotalCents": 8500,
      "creationTime": "2026-12-10T17:10:00Z",
      "pickUpTime": "2026-12-10T17:30:00Z",
      "courierPickedUpTime": null
    }
  ]
}
```

- Fiecare `orderId` trebuie să fie un întreg pozitiv unic. O listă goală validă este `{"deliveries":[]}`. La erori de acces, întoarceți HTTP 401 sau 403. Portalul respinge listele parțiale, paginate și duplicatele.
- `IN_PROGRESS` și `ACCEPTED` apar la „În pregătire”, `READY_TO_PICK` la „Gata de ridicare”, iar `PICKED_UP` la „În livrare”.
- Confirmați că `pickUpTime` este termenul de ridicare, iar `courierPickedUpTime` momentul ridicării efective. Folosiți ISO 8601 cu fus orar. Formatul vechi `YYYY-MM-DD HH:mm:ss` este interpretat în ora României.
- Suma este în bani RON. Trimiteți `null` dacă lipsește. Pentru restaurant folosiți `merchantName`. Evitați datele clientului, adresele de livrare și telefoanele.

## 2. Configurare în Cloudflare

În **Workers & Pages → greengo-dashboard → Settings → Variables and Secrets**, adăugați doar valorile necesare. Introduceți secretele direct în Cloudflare. Păstrați-le în afara Git, a mesajelor și a capturilor.

| Nume | Tip | Utilizare |
|---|---|---|
| `GREENGO_ADMIN_EMAIL` | Secret | Obligatoriu pentru lista de comenzi și lista nominală a curierilor. E-mailul contului de serviciu Admin dedicat dashboardului. |
| `GREENGO_ADMIN_PASSWORD` | Secret | Obligatoriu, împreună cu e-mailul. Parola contului de serviciu; Workerul obține singur tokenul de sesiune. |
| `GREENGO_DELIVERIES_INTERVAL` | Text | Implicit 120 de secunde. Setați `15` numai dacă backendul acceptă ritmul. |
| `GREENGO_PICKUP_IS_NAME` | Text | Opțional. Setați `true` numai dacă `pickupAddress` conține exclusiv denumirea comercială. |

Salvați schimbările de configurare pe versiunea instalată. Aceleași credențiale Admin activează și lista nominală a curierilor din `GET /api/admin/couriers` ([detalii](curieri-backend.md)). Numărul public al curierilor disponibili se citește fără autentificare și funcționează și fără credențiale.

## 3. Verificare după activare

1. Reîncărcați portalul autentificat și deschideți **Comenzi LIVE → În lucru**. Comparați la aceeași oră numărul comenzilor și fiecare etapă cu Administrare.
2. Verificați suma, curierul nealocat, o ridicare întârziată și dispariția alertei după preluare. Comparați iar după intervalul de actualizare. Verificați și revenirea la **Plăți Stripe**.
3. Verificați că **Curieri disponibili** afișează nume scurtate cu „Disponibil”/„Indisponibil” și că lista dispare la 45 de secunde de la ultima măsurare confirmată. O eroare de conexiune trebuie să rămână distinctă de o listă validă goală.
4. Pentru revenire, eliminați `GREENGO_ADMIN_EMAIL` și `GREENGO_ADMIN_PASSWORD`: comenzile apar neconfigurate, iar curierii revin la numărul public. Schimbați parola contului de serviciu în backend dacă a fost expusă.

Codul de integrare este în [deliveries.mjs](deliveries.mjs) și [couriers.mjs](couriers.mjs). Pentru verificarea locală cu răspunsuri simulate, rulați din `dashboard/` comenzile de mai jos după instalarea [dependențelor de test](README.md#verificare-și-publicare).

```sh
node cloud/prepare.mjs
node --test tests/deliveries.mjs tests/couriers.mjs
node tests/cloud-integration.mjs
node tests/live-integration.mjs
node tests/orders-ui.mjs
```
