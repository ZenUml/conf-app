SELECT json_extract(payload,'$.event_name') AS event_name, COUNT(*) AS unique_events,
 SUM(duplicates) AS repeated_receipts, SUM(length(payload)) AS json_bytes,
 SUM(basin>0) AS stream_accepted, SUM(openpanel>0) AS http_accepted,
 SUM(basin IS NULL) AS basin_pending, SUM(openpanel IS NULL) AS openpanel_pending,
 SUM(basin=-1) AS basin_disabled, SUM(openpanel=-1) AS openpanel_disabled,
 SUM(basin_attempts) AS basin_attempts, SUM(openpanel_attempts) AS openpanel_attempts,
 AVG(CASE WHEN basin>0 THEN basin-received END) AS mean_basin_ms,
 AVG(CASE WHEN openpanel>0 THEN openpanel-received END) AS mean_http_ms
FROM events WHERE id NOT LIKE 'synthetic-%' GROUP BY event_name
