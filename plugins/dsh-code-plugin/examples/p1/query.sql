-- SQL sample: select, join, group by.
SELECT customer_id,
       COUNT(*) AS orders,
       SUM(total) AS revenue
FROM   invoices
WHERE  created_at >= '2026-01-01'
GROUP BY customer_id
ORDER BY revenue DESC;
