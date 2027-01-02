SELECT name, count() AS rows_received, uniqExact(properties['event_id']) AS distinct_ids,
 rows_received-distinct_ids AS duplicate_rows,
 quantilesExact(0.5,0.95,0.99)(toInt64(properties['receiver_ms'])-t) AS lag_ms
FROM (SELECT name,properties,
 toUnixTimestamp64Milli(parseDateTime64BestEffort(properties['occurred_at'],3,'UTC')) AS t
 FROM openpanel.events WHERE project_id={project:String} AND properties['schema_version']='1'
 AND multiIf(properties['tenant_key']!=repeat('0',64),0,length(properties['event_id'])=36,1,2)={synthetic:UInt8})
WHERE t>={start_ms:Int64} AND t<{end_ms:Int64}
GROUP BY name ORDER BY name
