WITH raw AS (
 SELECT event_id,event_name,tenant_key,user_key,diagram_key,diagram_version,
        CAST(occurred_at AS TIMESTAMP) AS ts
 FROM pilot.events
 WHERE schema_version=1 AND tenant_key __OP__ '0000000000000000000000000000000000000000000000000000000000000000' AND occurred_at >= '__START__' AND occurred_at < '__END__'
), dedup AS (
 SELECT * FROM raw QUALIFY ROW_NUMBER() OVER (PARTITION BY event_id ORDER BY ts)=1
), matched AS (
 SELECT w.event_id,w.event_name,w.diagram_version,w.ts,
   MIN(CASE WHEN v.event_name='diagram_rendered' THEN v.ts END) AS rendered,
   MIN(CASE WHEN v.event_name='diagram_visible' THEN v.ts END) AS exposed,
   MIN(CASE WHEN v.event_name='diagram_interacted' THEN v.ts END) AS clicked
 FROM dedup w LEFT JOIN dedup v ON w.tenant_key=v.tenant_key AND w.user_key=v.user_key
   AND w.diagram_key=v.diagram_key AND w.diagram_version=v.diagram_version
   AND w.diagram_version<>'' AND v.ts>=w.ts AND v.ts<=w.ts+INTERVAL '15 minutes'
   AND v.event_name IN ('diagram_rendered','diagram_visible','diagram_interacted')
 WHERE w.event_name IN ('diagram_created','diagram_updated')
 GROUP BY w.event_id,w.event_name,w.diagram_version,w.ts
), windows AS (
 SELECT 1 AS minutes, INTERVAL '1 minute' AS span
 UNION ALL SELECT 5, INTERVAL '5 minutes'
 UNION ALL SELECT 15, INTERVAL '15 minutes'
), cohorts AS (
 SELECT matched.*, minutes, ts+span AS deadline,
        diagram_version<>'' AND ts+span<CAST('__END__' AS TIMESTAMP) AS eligible
 FROM matched CROSS JOIN windows
)
SELECT event_name AS kind, minutes, COUNT(*) AS writes_total,
 SUM(CASE WHEN diagram_version='' THEN 1 ELSE 0 END) AS unknown_version,
 SUM(CASE WHEN diagram_version<>'' AND NOT eligible THEN 1 ELSE 0 END) AS incomplete,
 SUM(CASE WHEN eligible THEN 1 ELSE 0 END) AS eligible_writes,
 SUM(CASE WHEN eligible AND exposed<=deadline THEN 1 ELSE 0 END) AS visible_writes,
 SUM(CASE WHEN eligible AND clicked<=deadline THEN 1 ELSE 0 END) AS interacted_writes,
 SUM(CASE WHEN eligible AND rendered<=deadline THEN 1 ELSE 0 END) AS rendered_writes
FROM cohorts GROUP BY event_name,minutes ORDER BY event_name,minutes
