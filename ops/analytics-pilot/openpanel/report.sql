-- Parameters are UTC epoch milliseconds. end_ms is the exclusive observation cutoff.
WITH raw AS (
 SELECT properties['event_id'] AS eid, name AS kind,
   properties['tenant_key'] AS tenant, properties['user_key'] AS author,
   properties['diagram_key'] AS diagram, properties['diagram_version'] AS ver,
   toUnixTimestamp64Milli(parseDateTime64BestEffort(properties['occurred_at'],3,'UTC')) AS t,
   toInt64(properties['receiver_ms']) AS arrived
 FROM openpanel.events
 WHERE project_id={project:String} AND properties['schema_version']='1'
   AND multiIf(properties['tenant_key']!=repeat('0',64),0,length(properties['event_id'])=36,1,2)={synthetic:UInt8}
   AND t>={start_ms:Int64} AND t<{end_ms:Int64}
), events_once AS (
 SELECT * FROM raw ORDER BY arrived LIMIT 1 BY eid
), writes AS (
 SELECT * FROM events_once WHERE kind IN ('diagram_created','diagram_updated')
), signals AS (
 SELECT * FROM events_once WHERE kind IN ('diagram_visible','diagram_interacted','diagram_rendered')
), matched AS (
 SELECT w.eid, w.kind, w.t, w.ver,
   minOrNullIf(s.t-w.t,s.kind='diagram_visible' AND s.t>=w.t) AS visible,
   minOrNullIf(s.t-w.t,s.kind='diagram_interacted' AND s.t>=w.t) AS clicked,
   minOrNullIf(s.t-w.t,s.kind='diagram_rendered' AND s.t>=w.t) AS rendered
 FROM writes w LEFT JOIN signals s ON w.tenant=s.tenant AND w.author=s.author
   AND w.diagram=s.diagram AND w.ver=s.ver
 GROUP BY w.eid,w.kind,w.t,w.ver
)
SELECT kind, minutes, count() AS writes_total, countIf(ver='') AS unknown_version,
 countIf(ver!='' AND t+minutes*60000>={end_ms:Int64}) AS incomplete,
 countIf(eligible) AS eligible_writes, countIf(eligible AND visible<=minutes*60000) AS visible_writes,
 countIf(eligible AND clicked<=minutes*60000) AS interacted_writes,
 countIf(eligible AND rendered<=minutes*60000) AS rendered_writes
FROM (SELECT *, arrayJoin([1,5,15]) AS minutes,
  ver!='' AND t+minutes*60000<{end_ms:Int64} AS eligible FROM matched)
GROUP BY kind,minutes ORDER BY kind,minutes
