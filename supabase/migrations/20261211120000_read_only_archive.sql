-- Ghosted is a read-only archive since the hackathon ended (2026-12-11). Every check stays readable; nothing new
-- starts. The Monday re-check and the weekly report email are stopped here (the Worker also refuses both).
-- purge-expired stays: it only clears rate-limit counters and the 30-day answer cache, never a check.
select cron.unschedule('recheck-tracked');
select cron.unschedule('weekly-reports');
