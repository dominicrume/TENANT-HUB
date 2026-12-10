-- 072 — Bidirectional link between diary_entries and sessions.
-- Rume, 2026-12-10: "the dynamic sync of appointments with the diary
-- sessions, and support open sessions with the diary. There should be
-- dynamic sync, automatically." Two forward references, applied in both
-- directions so neither side is the sole source of truth and neither can
-- duplicate the other.
--
-- Flow:
--   · Booking an appointment on the diary (kind='meeting' with a tenant_id)
--     and marking it done → auto-creates a sessions row linked back.
--   · Logging a session via the Sessions tab → either reuses an existing
--     open diary entry for that tenant on that date (filling its session_id
--     and done_at), or creates a new diary 'meeting' entry (linking it via
--     diary_entries.session_id).
--
-- Columns are nullable so pre-072 rows stay valid; indexes support the
-- "find the matching one for this tenant on this date" lookup pattern.

ALTER TABLE public.sessions
  ADD COLUMN IF NOT EXISTS diary_entry_id UUID
    REFERENCES public.diary_entries(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_sessions_diary_entry ON public.sessions (diary_entry_id)
  WHERE diary_entry_id IS NOT NULL;

ALTER TABLE public.diary_entries
  ADD COLUMN IF NOT EXISTS session_id UUID
    REFERENCES public.sessions(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_diary_entries_session ON public.diary_entries (session_id)
  WHERE session_id IS NOT NULL;

-- Support the "is there an open diary meeting for this tenant on this date?"
-- query the Sessions POST uses before deciding whether to create or reuse.
-- `starts_at::date` on a timestamptz isn't IMMUTABLE (depends on session TZ),
-- so we index on starts_at directly and let the planner range-scan.
CREATE INDEX IF NOT EXISTS idx_diary_open_meeting_by_tenant_starts
  ON public.diary_entries (tenant_id, starts_at)
  WHERE kind = 'meeting' AND done_at IS NULL;
