| Surface | Actual title use and effect of removal |
| --- | --- |
| Forge trigger and backend mapper | The direct page-update trigger hands the event to the remote endpoint. The mapper reads the title into `content_title`, and the raw analytics R2 object stores that field. New raw objects will omit it. A manual reader of historical raw objects will not see a title in new records. Existing objects are not rewritten. |
| D1 fact and report views | `AnalyticsEventFact` has no title column. Content ID and the canonical dimensions used by the views are unchanged. No migration or backfill. |
| Aggregation, replay and retention | The analytics utility aggregates canonical dimensions and replays the canonical event from the archive; the cron worker purges facts by date. None reads the raw title. |
| Mixpanel | The page-update forwarding call is disabled. Active frontend and install forwarding use other events. No Mixpanel dependency on this title. |
| Checked-in skills and scripts | The customer-data, client-health/editor-share, and customer-timeline readers consume event type, date/time, site and user IDs from D1. No checked-in reader of this raw title was found. The page-capture snapshot reader is a different path and is unchanged. |
