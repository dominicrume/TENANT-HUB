/**
 * 167 / F1 — Signed-document hash chain (migration 078, H4).
 *
 * These are pure tests: they exercise the SHA-256 math in
 * `@tenant-hub/audit/doc-chain.ts` plus the `@tenant-hub/db/doc-chain.ts`
 * append+verify helpers against an in-memory fake Queryable. No Postgres,
 * no HTTP — the invariants we care about are:
 *
 *   1. Appending N docs produces a chain where every chain_hash =
 *      SHA256(prev_hash || content_sha256).
 *   2. First link's prev_hash is the tenant_signature_hash.
 *   3. Tampering with a middle content_sha256 breaks verification at that
 *      sequence (verify returns valid=false, brokenAt=seq).
 *   4. The classifier doesn't chain non-signed file kinds.
 */
import { describe, it, expect } from "vitest";
import { computeChainHash, sha256Hex, verifyChainPure, GENESIS_HASH } from "@tenant-hub/audit";
import { appendDocumentHash, verifyDocumentChain } from "@tenant-hub/db";
import { classifySignedDocKind } from "../lib/signed-doc-classifier";
import { isSignedDocKind, SIGNED_DOC_KINDS } from "@tenant-hub/validation";

// ─────────────────────────────────────────────────────────────────────────
// In-memory Queryable: just enough SQL to exercise append + verify.
// ─────────────────────────────────────────────────────────────────────────
interface Row {
  id: string; tenant_id: string; file_id: string; file_kind: string;
  content_sha256: string; prev_hash: string; chain_hash: string;
  sequence: number; created_at: string; created_by: string | null;
}

function fakeDb(opts: { tenantSignatureHash: string | null }) {
  const rows: Row[] = [];
  let nextId = 1;
  const tenants = new Map<string, { tenant_signature_hash: string | null }>();

  const client = {
    async query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[]; rowCount: number }> {
      const p = params ?? [];
      if (/SELECT tenant_signature_hash FROM tenants/i.test(sql)) {
        const tid = String(p[0]);
        const t = tenants.get(tid) ?? { tenant_signature_hash: opts.tenantSignatureHash };
        return { rows: [t] as unknown as T[], rowCount: 1 };
      }
      if (/FROM document_hash_chain WHERE tenant_id = \$1 AND file_id = \$2/i.test(sql)) {
        const [tid, fid] = [String(p[0]), String(p[1])];
        const hit = rows.find((r) => r.tenant_id === tid && r.file_id === fid);
        return { rows: hit ? [hit as unknown as T] : [], rowCount: hit ? 1 : 0 };
      }
      if (/SELECT chain_hash, sequence FROM document_hash_chain/i.test(sql)) {
        const tid = String(p[0]);
        const chain = rows.filter((r) => r.tenant_id === tid).sort((a, b) => b.sequence - a.sequence);
        return { rows: (chain[0] ? [chain[0]] : []) as unknown as T[], rowCount: chain[0] ? 1 : 0 };
      }
      if (/INSERT INTO document_hash_chain/i.test(sql)) {
        const [tenant_id, file_id, file_kind, content_sha256, prev_hash, chain_hash, sequence, created_by] = p as [string, string, string, string, string, string, number, string | null];
        const row: Row = {
          id: `row-${nextId++}`,
          tenant_id, file_id, file_kind, content_sha256, prev_hash, chain_hash,
          sequence: Number(sequence),
          created_at: new Date().toISOString(),
          created_by: created_by ?? null,
        };
        rows.push(row);
        return { rows: [row as unknown as T], rowCount: 1 };
      }
      if (/SELECT \* FROM document_hash_chain WHERE tenant_id = \$1 ORDER BY sequence ASC/i.test(sql)) {
        const tid = String(p[0]);
        const out = rows.filter((r) => r.tenant_id === tid).sort((a, b) => a.sequence - b.sequence);
        return { rows: out as unknown as T[], rowCount: out.length };
      }
      throw new Error(`fakeDb: unsupported SQL in test — ${sql}`);
    },
  };
  return { client, rows, tenants };
}

const TENANT_ID = "11111111-1111-1111-1111-111111111111";
const TENANT_SIG = "a".repeat(64);

describe("doc-hash-chain — append produces a valid chain", () => {
  it("chains three docs starting from tenant_signature_hash", async () => {
    const db = fakeDb({ tenantSignatureHash: TENANT_SIG });
    const content = [
      await sha256Hex("support agreement bytes"),
      await sha256Hex("tenancy agreement bytes"),
      await sha256Hex("excluded licence bytes"),
    ];
    const r1 = await appendDocumentHash({ tenant_id: TENANT_ID, file_id: "f1", file_kind: "support_agreement", content_sha256: content[0]!, client: db.client });
    const r2 = await appendDocumentHash({ tenant_id: TENANT_ID, file_id: "f2", file_kind: "tenancy_agreement", content_sha256: content[1]!, client: db.client });
    const r3 = await appendDocumentHash({ tenant_id: TENANT_ID, file_id: "f3", file_kind: "excluded_licence", content_sha256: content[2]!, client: db.client });

    // Sequences 1..3.
    expect(r1.sequence).toBe(1);
    expect(r2.sequence).toBe(2);
    expect(r3.sequence).toBe(3);

    // First link's prev_hash is the tenant signature.
    expect(r1.prev_hash).toBe(TENANT_SIG);
    // Each subsequent link's prev_hash is the previous link's chain_hash.
    expect(r2.prev_hash).toBe(r1.chain_hash);
    expect(r3.prev_hash).toBe(r2.chain_hash);

    // Every chain_hash = SHA256(prev_hash || content_sha256).
    expect(r1.chain_hash).toBe(await computeChainHash(TENANT_SIG, content[0]!));
    expect(r2.chain_hash).toBe(await computeChainHash(r1.chain_hash, content[1]!));
    expect(r3.chain_hash).toBe(await computeChainHash(r2.chain_hash, content[2]!));

    // verifyDocumentChain reports a valid chain.
    const verdict = await verifyDocumentChain(TENANT_ID, { client: db.client });
    expect(verdict.valid).toBe(true);
    expect(verdict.brokenAt).toBeUndefined();
    expect(verdict.entries).toHaveLength(3);
  });

  it("falls back to GENESIS_HASH when tenant has no signature hash", async () => {
    const db = fakeDb({ tenantSignatureHash: null });
    const content = await sha256Hex("some bytes");
    const first = await appendDocumentHash({ tenant_id: TENANT_ID, file_id: "fx", file_kind: "consent", content_sha256: content, client: db.client });
    expect(first.prev_hash).toBe(GENESIS_HASH);
    expect(first.chain_hash).toBe(await computeChainHash(GENESIS_HASH, content));
  });

  it("is idempotent for the same (tenant_id, file_id)", async () => {
    const db = fakeDb({ tenantSignatureHash: TENANT_SIG });
    const content = await sha256Hex("bytes");
    const a = await appendDocumentHash({ tenant_id: TENANT_ID, file_id: "f1", file_kind: "consent", content_sha256: content, client: db.client });
    const b = await appendDocumentHash({ tenant_id: TENANT_ID, file_id: "f1", file_kind: "consent", content_sha256: content, client: db.client });
    expect(b.id).toBe(a.id);
    expect(db.rows.filter((r) => r.file_id === "f1")).toHaveLength(1);
  });
});

describe("doc-hash-chain — tamper detection", () => {
  it("breaks at the sequence whose content_sha256 was tampered", async () => {
    const db = fakeDb({ tenantSignatureHash: TENANT_SIG });
    await appendDocumentHash({ tenant_id: TENANT_ID, file_id: "f1", file_kind: "support_agreement", content_sha256: await sha256Hex("a"), client: db.client });
    await appendDocumentHash({ tenant_id: TENANT_ID, file_id: "f2", file_kind: "tenancy_agreement", content_sha256: await sha256Hex("b"), client: db.client });
    await appendDocumentHash({ tenant_id: TENANT_ID, file_id: "f3", file_kind: "excluded_licence", content_sha256: await sha256Hex("c"), client: db.client });

    // Flip the middle link's content_sha256 ON DISK — the stored chain_hash
    // stays the same, so recomputation fails at seq 2.
    const middle = db.rows.find((r) => r.sequence === 2)!;
    middle.content_sha256 = await sha256Hex("TAMPERED");

    const verdict = await verifyDocumentChain(TENANT_ID, { client: db.client });
    expect(verdict.valid).toBe(false);
    expect(verdict.brokenAt).toBe(2);
  });

  it("verifyChainPure reports the same brokenAt without any DB", async () => {
    const links = [
      { sequence: 1, prev_hash: TENANT_SIG, content_sha256: "11".repeat(32), chain_hash: await computeChainHash(TENANT_SIG, "11".repeat(32)) },
      { sequence: 2, prev_hash: "", content_sha256: "22".repeat(32), chain_hash: "deadbeef".repeat(8) /* wrong */ },
    ];
    links[1]!.prev_hash = links[0]!.chain_hash;
    const verdict = await verifyChainPure(links);
    expect(verdict.valid).toBe(false);
    expect(verdict.brokenAt).toBe(2);
  });
});

describe("doc-hash-chain — classifier gates non-signed kinds", () => {
  it("classifies the legal/consent slot names onto SIGNED_DOC_KINDS", () => {
    expect(classifySignedDocKind("Support Agreement")).toBe("support_agreement");
    expect(classifySignedDocKind("Tenancy Agreement")).toBe("tenancy_agreement");
    expect(classifySignedDocKind("Excluded licence agreement")).toBe("excluded_licence");
    expect(classifySignedDocKind("New extended licence agreement")).toBe("extended_licence");
    expect(classifySignedDocKind("Authorisation form")).toBe("authorisation_licence");
    expect(classifySignedDocKind("Licence key facts")).toBe("key_facts");
    expect(classifySignedDocKind("Fire evacuation form")).toBe("consent");
    expect(classifySignedDocKind("Weekly service charge agreement")).toBe("service_charge");
  });

  it("returns null for non-signed uploads", () => {
    expect(classifySignedDocKind("ID")).toBeNull();
    expect(classifySignedDocKind("Proof of Income (Universal Credit / Pension)")).toBeNull();
    expect(classifySignedDocKind("Photo")).toBeNull();
    expect(classifySignedDocKind("Housing Benefit form")).toBeNull();
    expect(classifySignedDocKind("")).toBeNull();
  });

  it("every SIGNED_DOC_KINDS value round-trips through the classifier", () => {
    for (const k of SIGNED_DOC_KINDS) {
      expect(isSignedDocKind(k)).toBe(true);
      expect(classifySignedDocKind(k)).toBe(k);
    }
  });
});
