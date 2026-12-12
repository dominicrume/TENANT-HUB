/**
 * @tenant-hub/audit/doc-chain — pure SHA-256 math for the signed-document
 * hash chain (migration 078, H4).
 *
 * Mirrors packages/audit/src/chain.ts: NO infrastructure imports. Node and
 * browser both work via globalThis.crypto.subtle. Callers that need to
 * append to or verify the chain in the database compose these helpers with
 * a Queryable from packages/db (see packages/db/src/doc-chain.ts).
 *
 * Invariant:
 *   chain_hash = SHA256(prev_hash || content_sha256)
 *   first link's prev_hash = tenant_signature_hash (or GENESIS_HASH if the
 *   tenant was created before H4 was enforced).
 */

/** SHA-256 hex digest for an arbitrary byte buffer or string. Lower-cased, 64 chars. */
export async function sha256Hex(input: ArrayBuffer | Uint8Array | string): Promise<string> {
  const data = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const view = data instanceof Uint8Array ? data : new Uint8Array(data);
  const buf = await globalThis.crypto.subtle.digest("SHA-256", view);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Compute a chain_hash for one link.
 *
 * `prev_hash` may be the tenant_signature_hash (first link), the previous
 * link's chain_hash, or — for tenants pre-dating H4 — the GENESIS placeholder.
 * `content_sha256` must be a 64-char lowercase hex string (validate in the
 * schema; this helper does not re-check).
 */
export function computeChainHash(prev_hash: string, content_sha256: string): Promise<string> {
  return sha256Hex(`${prev_hash}${content_sha256}`);
}

/**
 * A chain link, as the Postgres row carries it. Kept local so this file has
 * no cross-package type dependency.
 */
export interface DocChainLinkInput {
  prev_hash: string;
  content_sha256: string;
}

/**
 * Walk a sorted list of (prev_hash, content_sha256) pairs and report the
 * first sequence (1-based) whose chain_hash doesn't recompute to the
 * recorded value. Returns `{ valid: true }` when every link reconciles.
 *
 * This is the pure verifier the DB-bound verifier in packages/db wraps —
 * exported so tests and other pure consumers can use it without pg.
 */
export async function verifyChainPure(links: Array<DocChainLinkInput & { chain_hash: string; sequence: number }>): Promise<{ valid: boolean; brokenAt?: number }> {
  // Walk in ascending sequence order so brokenAt names the first bad link.
  const sorted = [...links].sort((a, b) => a.sequence - b.sequence);
  for (const link of sorted) {
    const expected = await computeChainHash(link.prev_hash, link.content_sha256);
    if (expected !== link.chain_hash) return { valid: false, brokenAt: link.sequence };
  }
  return { valid: true };
}
