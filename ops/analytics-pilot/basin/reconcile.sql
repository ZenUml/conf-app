SELECT event_name, COUNT(*) AS receipts, COUNT(DISTINCT event_id) AS unique_events,
 COUNT(*)-COUNT(DISTINCT event_id) AS duplicates,
 COUNT(DISTINCT CASE WHEN diagram_version='' THEN event_id END) AS unknown_version
FROM pilot.events
WHERE schema_version=1 AND tenant_key __OP__ '0000000000000000000000000000000000000000000000000000000000000000' AND occurred_at >= '__START__' AND occurred_at < '__END__'
GROUP BY event_name
