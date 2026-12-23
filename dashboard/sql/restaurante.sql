-- Aggregate destination charges, order references and reversals by restaurant and local day.
-- Optional matches contain only digests and amounts for Checkout fallbacks and adjustments.
WITH checkout AS (
  SELECT payment_intent_id, max(nullif(trim(client_reference_id), '')) AS reference,
         count(DISTINCT nullif(trim(client_reference_id), '')) = 1 AS unique_reference
  FROM checkout_sessions
  WHERE payment_intent_id IS NOT NULL
  GROUP BY 1
), paid AS (
  SELECT c.id, c.created, c.currency, c.amount, coalesce(c.amount_refunded,0) AS refunds,
         c.destination_id AS dest, coalesce(nullif(trim(m.value),''),s.reference) AS sale,
         (nullif(trim(m.value),'') IS NULL AND s.unique_reference) AS fallback_ref,
         coalesce(a.amount,0) AS commission, coalesce(a.amount_refunded,0) AS returned,
         coalesce(t.amount,0) AS sent, coalesce(t.amount_reversed,0) AS recovered,
         (c.destination_id IS NULL OR t.id IS NULL OR t.destination_id<>c.destination_id
           OR c.dispute_id IS NOT NULL OR (c.application_fee_id IS NOT NULL AND a.id IS NULL)
           OR (a.account_id IS NOT NULL AND a.account_id<>c.destination_id)) AS pending
  FROM charges c
  LEFT JOIN charges_metadata m ON m.charge_id=c.id AND m.key='order_id'
  LEFT JOIN checkout s ON s.payment_intent_id=c.payment_intent
  LEFT JOIN transfers t ON t.id=c.transfer_id AND t.currency=c.currency
  LEFT JOIN application_fees a ON a.id=c.application_fee_id AND a.currency=c.currency
  WHERE c.created < TIMESTAMP '{{END_UTC}}' AND c.status='succeeded' AND c.captured
), ranked AS (
  SELECT *, row_number() OVER (PARTITION BY dest,currency,sale ORDER BY created,id) AS pos,
         (NOT pending AND (refunds>0 OR returned>0 OR recovered>0 OR sent<>amount)) AS adjusted
  FROM paid
)
SELECT date(at_timezone(with_timezone(x.created,'UTC'),'Europe/Bucharest')) AS d,
       x.currency,
       CASE WHEN x.dest IS NULL THEN 'none'
            ELSE lower(substr(to_hex(sha256(to_utf8(x.dest))),1,32)) END AS rid,
       CASE WHEN x.dest IS NULL THEN 'Fără restaurant'
            WHEN coalesce(nullif(trim(u.business_name),''),nullif(trim(u.display_name),''),'') LIKE '%@%' THEN 'Restaurant fără nume'
            ELSE coalesce(nullif(trim(u.business_name),''),nullif(trim(u.display_name),''),'Restaurant fără nume') END AS brand,
       count(*) AS n, count_if(x.sale IS NOT NULL AND x.pos=1) AS orders,
       count_if(x.sale IS NULL) AS unverified, sum(x.amount) AS gross,
       sum(x.refunds) AS refunds, count_if(x.refunds>0) AS ref_n,
       sum(x.commission) AS app, sum(x.returned) AS app_back,
       sum(x.sent) AS sent, sum(x.recovered) AS recovered, count_if(x.pending) AS missing,
       array_join(array_agg(
         lower(substr(to_hex(sha256(to_utf8('charge:' || x.id))),1,32)) || ':' ||
         CASE WHEN x.fallback_ref THEN lower(substr(to_hex(sha256(to_utf8('order:' || x.sale))),1,32)) ELSE '' END ||
         CASE WHEN x.adjusted THEN
           ':' || cast(x.amount AS varchar) || ':' || cast(x.refunds AS varchar) ||
           ':' || cast(x.commission AS varchar) || ':' || cast(x.returned AS varchar) ||
           ':' || cast(x.sent AS varchar) || ':' || cast(x.recovered AS varchar)
         ELSE '' END
         ORDER BY x.id
       ) FILTER (WHERE x.fallback_ref OR x.adjusted), ',') AS matches
FROM ranked x LEFT JOIN connected_accounts u ON u.id=x.dest
GROUP BY 1,2,3,4 ORDER BY 1,2,3
