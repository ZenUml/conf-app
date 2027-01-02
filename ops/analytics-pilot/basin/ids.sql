SELECT DISTINCT event_id FROM pilot.events
WHERE schema_version=1 AND tenant_key __OP__ '0000000000000000000000000000000000000000000000000000000000000000'
AND occurred_at >= '__START__' AND occurred_at < '__END__'
ORDER BY event_id
