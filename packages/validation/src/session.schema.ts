/**
 * Session schemas — canonical shapes for support sessions.
 * Mirrors the `sessions` table. z.infer is the only Session type.
 */
import { z } from "zod";
import { UkDateSchema } from "./primitives";

export const SessionTypeSchema = z.enum(["daily", "weekly", "monthly"]);
export type SessionType = z.infer<typeof SessionTypeSchema>;

// 114 — structured support sessions (Rume 2026-12-03). "kind" separates the
// ~1-hour Support session from the ~15-min Wellbeing check. "mode" is how
// it happened. The pre-existing `session_type` (daily/weekly/monthly) is
// orthogonal and kept for back-compat with existing rows.
export const SessionKindSchema = z.enum(["support_session", "wellbeing_check"]);
export const SessionModeSchema = z.enum(["in_person", "phone", "text", "video"]);
export type SessionKind = z.infer<typeof SessionKindSchema>;
export type SessionMode = z.infer<typeof SessionModeSchema>;

export const SessionSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  session_type: SessionTypeSchema,
  session_date: UkDateSchema,
  notes: z.string().min(1, "Notes are required"),
  entered_by: z.string().uuid().optional(),
  entered_by_name: z.string().optional(),
  blockchain_hash: z.string().optional(),
  created_at: z.string().datetime().optional(),
  /** Sign-off (migration 066): both people in the room sign under the note. Data-URL PNGs. */
  worker_signature: z.string().nullable().optional(),
  worker_signed_at: z.string().nullable().optional(),
  tenant_signature: z.string().nullable().optional(),
  tenant_signed_at: z.string().nullable().optional(),
  // 114 — new structured fields. Nullable for back-compat with pre-114 rows.
  kind: SessionKindSchema.nullable().optional(),
  mode: SessionModeSchema.nullable().optional(),
  attended: z.boolean().nullable().optional(),
  everything_ok: z.boolean().nullable().optional(),
  duration_minutes: z.number().int().positive().nullable().optional(),
  // 142 — bidirectional link to diary_entries (migration 072). Nullable:
  // sessions created directly from the Sessions tab fill it after the sync
  // pass; sessions auto-created from a diary tick-off fill it at insert.
  diary_entry_id: z.string().uuid().nullable().optional(),
});

export const SessionCreateSchema = SessionSchema.omit({
  id: true,
  entered_by: true,
  blockchain_hash: true,
  created_at: true,
}).extend({
  /** 114 — optional per-objective notes for a support_session. The objective_id
   *  is one of the ids in SUPPORT_PLAN_PRESETS (e.g. "aew-bank", "bh-gp"). */
  area_notes: z.array(z.object({
    objective_id: z.string().min(1).max(64),
    notes: z.string().min(1),
  })).optional(),
});

export type Session = z.infer<typeof SessionSchema>;
export type SessionCreate = z.infer<typeof SessionCreateSchema>;
