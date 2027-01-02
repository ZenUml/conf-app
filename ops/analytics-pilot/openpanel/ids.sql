SELECT DISTINCT properties['event_id'] AS event_id
FROM openpanel.events
WHERE project_id={project:String} AND properties['schema_version']='1'
 AND multiIf(properties['tenant_key']!=repeat('0',64),0,length(properties['event_id'])=36,1,2)={synthetic:UInt8}
 AND toUnixTimestamp64Milli(parseDateTime64BestEffort(properties['occurred_at'],3,'UTC'))>={start_ms:Int64}
 AND toUnixTimestamp64Milli(parseDateTime64BestEffort(properties['occurred_at'],3,'UTC'))<{end_ms:Int64}
ORDER BY event_id
