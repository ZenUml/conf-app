INSERT OR IGNORE INTO events(id,payload,received)
SELECT 'synthetic-'||nonce,json_object('event_id',nonce,'event_name','diagram_created',
 'occurred_at',strftime('%Y-%m-%dT%H:%M:%fZ','now'),'tenant_key',lower(hex(zeroblob(32))),
 'user_key',lower(hex(zeroblob(32))),'diagram_key',lower(hex(zeroblob(32))),
 'diagram_version','1','diagram_format','mermaid','surface','agent_link','interaction','',
 'visible_ms',0,'schema_version',1),unixepoch()*1000
FROM (SELECT '00000000-0000-4000-8000-000000000001' nonce)
WHERE EXISTS(SELECT 1 FROM control WHERE start_ms IS NULL);
UPDATE control SET basin=1 WHERE start_ms IS NULL;
INSERT OR IGNORE INTO events(id,payload,received)
SELECT 'synthetic-'||suffix,
 json_set(payload,'$.event_id','00000000-0000-4000-8000-'||suffix,'$.event_name',kind,
 '$.occurred_at',strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(payload,'$.occurred_at'),delta),
 '$.diagram_version',ver,'$.visible_ms',CASE WHEN kind='diagram_visible' THEN 1000 ELSE 0 END,
 '$.interaction',CASE WHEN kind='diagram_interacted' THEN 'click' ELSE '' END,
 '$.surface',CASE WHEN kind='diagram_updated' THEN 'agent_link' ELSE 'viewer' END),received
FROM events CROSS JOIN (
 SELECT '000000000002' suffix, 'diagram_rendered' kind, '+5 seconds' delta, '1' ver
 UNION ALL SELECT '000000000003','diagram_visible','+60 seconds','1'
 UNION ALL SELECT '000000000004','diagram_interacted','+301 seconds','1'
 UNION ALL SELECT '000000000005','diagram_updated','+302 seconds','2'
 UNION ALL SELECT '000000000006','diagram_visible','+303 seconds','1'
) WHERE id='synthetic-00000000-0000-4000-8000-000000000001'
AND EXISTS (SELECT 1 FROM control WHERE start_ms IS NULL);
