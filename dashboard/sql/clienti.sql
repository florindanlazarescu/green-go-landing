-- Compute customer frequency, repeat visits and spending for any date range without exporting identities.
WITH events AS (
  SELECT date(at_timezone(with_timezone(c.created, 'UTC'),'Europe/Bucharest')) AS d,
         c.currency, c.created, c.id, c.amount, nullif(lower(trim(u.email)), '') AS contact
  FROM charges c
  JOIN customers u ON c.customer_id=u.id
  WHERE c.created < TIMESTAMP '{{END_UTC}}' AND c.status='succeeded' AND c.captured
), payments_by_contact AS (
  SELECT d, currency, contact,
         row_number() OVER (PARTITION BY currency,contact,d ORDER BY created,id) AS position_in_day,
         count(*) OVER (PARTITION BY currency,contact,d) AS payments,
         sum(amount) OVER (PARTITION BY currency,contact,d) AS gross,
         lead(d,1) OVER (PARTITION BY currency,contact ORDER BY created,id) AS second_d,
         lead(d,2) OVER (PARTITION BY currency,contact ORDER BY created,id) AS third_d,
         lead(d,3) OVER (PARTITION BY currency,contact ORDER BY created,id) AS fourth_d,
         lead(d,4) OVER (PARTITION BY currency,contact ORDER BY created,id) AS fifth_d
  FROM events WHERE contact IS NOT NULL
), history AS (
  SELECT d, currency, payments, gross, second_d, third_d, fourth_d, fifth_d,
         lag(d) OVER (PARTITION BY currency,contact ORDER BY d) AS prev_d,
         lead(d) OVER (PARTITION BY currency,contact ORDER BY d) AS next_d
  FROM payments_by_contact WHERE position_in_day=1
)
SELECT d, currency, prev_d, second_d, next_d, third_d, fourth_d, fifth_d,
       count(*) AS contacts, sum(payments) AS payments, sum(gross) AS known_gross
FROM history GROUP BY 1,2,3,4,5,6,7,8
ORDER BY 1,2,3 NULLS LAST,4 NULLS LAST,5 NULLS LAST,6 NULLS LAST,7 NULLS LAST,8 NULLS LAST
