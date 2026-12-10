#!/usr/bin/env node
/**
 * 149 — apply a single SQL migration against DATABASE_URL, inside the
 * Railway container or anywhere else that has DATABASE_URL set.
 *
 * Usage (from the repo root):
 *   node packages/db/scripts/apply-migration.mjs supabase/migrations/072_diary_session_link.sql
 *
 * Context: Rume 2026-12-10 tried to apply 072 + 073 and hit "Command 'pg'
 * not found" — there was never a pnpm pg script; the AI assistant made it
 * up. This replaces that gap with a real one-liner that reads the file,
 * connects via the pg client (already a packages/db dep), runs the SQL
 * inside a transaction, and prints what happened.
 *
 * Transactional + idempotent-friendly: the migration itself uses CREATE
 * INDEX IF NOT EXISTS / ADD COLUMN IF NOT EXISTS / DROP TRIGGER IF EXISTS
 * patterns so re-running is safe. Any error rolls the whole thing back.
 */
import { readFileSync } from "node:fs";
import { resolve, basename } from "node:path";
import pg from "pg";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node apply-migration.mjs <path-to-migration.sql>");
  process.exit(2);
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set. Run this inside the Railway container (railway ssh --service web) or export it locally.");
  process.exit(2);
}

const sqlPath = resolve(process.cwd(), file);
const sql = readFileSync(sqlPath, "utf8");
const label = basename(sqlPath);

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  // Railway's Postgres cert isn't in the standard CA bundle; same relaxation
  // every other production pg client in this repo uses (packages/db/pool).
  ssl: process.env.DATABASE_URL.includes("localhost") ? false : { rejectUnauthorized: false },
});

const client = await pool.connect();
try {
  console.log(`→ applying ${label}…`);
  await client.query("BEGIN");
  await client.query(sql);
  await client.query("COMMIT");
  console.log(`✓ ${label} applied successfully.`);
} catch (err) {
  try { await client.query("ROLLBACK"); } catch {}
  console.error(`✗ ${label} failed:`, err instanceof Error ? err.message : String(err));
  process.exit(1);
} finally {
  client.release();
  await pool.end();
}
