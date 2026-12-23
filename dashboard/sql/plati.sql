-- Summarize Green Go payments by local day and hour, retaining only counts and monetary aggregates in minor units.
WITH events AS (
  SELECT at_timezone(with_timezone(c.created, 'UTC'), 'Europe/Bucharest') AS local_time,
         c.currency, c.status, c.status = 'succeeded' AND c.captured AS ok,
         c.amount, coalesce(c.amount_refunded, 0) AS refunds,
         CASE WHEN b.currency = c.currency AND b.amount = c.amount THEN b.fee END AS fee,
         c.customer_id IS NOT NULL AS identified,
         c.dispute_id IS NOT NULL AS disputed
  FROM charges c
  LEFT JOIN balance_transactions b ON b.id = c.balance_transaction_id
  WHERE c.created < TIMESTAMP '{{END_UTC}}'
), by_amount AS (
  SELECT date(local_time) AS d, currency, hour(local_time) AS h, amount,
         count_if(ok) AS n, sum(if(ok,amount,0)) AS gross,
         sum(if(ok,refunds,0)) AS refunds,
         count_if(ok AND refunds>0) AS ref_n,
         sum(if(ok,coalesce(fee,0),0)) AS fees, count_if(ok AND fee IS NULL) AS missing,
         count_if(ok AND identified) AS identified_n, count_if(ok AND disputed) AS disputed_n,
         count_if(status='failed') AS failed, count_if(NOT ok AND status<>'failed') AS other_n,
         count_if(ok AND amount<5000) AS s1, count_if(ok AND amount>=5000 AND amount<10000) AS s2,
         count_if(ok AND amount>=10000 AND amount<15000) AS s3, count_if(ok AND amount>=15000) AS s4
  FROM events GROUP BY 1,2,3,4
), hourly AS (
  SELECT d, currency, h, sum(n) AS n, sum(gross) AS gross, sum(refunds) AS refunds, sum(ref_n) AS ref_n,
         sum(fees) AS fees, sum(missing) AS missing, sum(identified_n) AS identified_n, sum(disputed_n) AS disputed_n,
         sum(failed) AS failed, sum(other_n) AS other_n,
         sum(s1) AS s1, sum(s2) AS s2, sum(s3) AS s3, sum(s4) AS s4,
         array_join(array_agg(format('%d:%d:%d', h,amount,n) ORDER BY amount) FILTER (WHERE n>0), ',') AS amount_groups
  FROM by_amount GROUP BY 1,2,3
)
SELECT d, currency, sum(n) AS n, sum(gross) AS gross, sum(refunds) AS refunds, sum(ref_n) AS ref_n,
       sum(fees) AS fees, sum(missing) AS missing, sum(identified_n) AS identified_n, sum(disputed_n) AS disputed_n,
       sum(failed) AS failed, sum(other_n) AS other_n,
       sum(s1) AS s1, sum(s2) AS s2, sum(s3) AS s3, sum(s4) AS s4,
       array_join(array_agg(format('%d:%d:%d', h,n,gross) ORDER BY h) FILTER (WHERE n>0), ',') AS hours,
       array_join(array_agg(amount_groups ORDER BY h) FILTER (WHERE n>0), ',') AS amounts
FROM hourly GROUP BY 1,2 ORDER BY 1,2
