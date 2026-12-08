import { complete, activeProvider } from "@tenant-hub/ai";
import { db, insertDocumentBlob, writeWithAudit } from "@tenant-hub/db";
import { materialiseUserAiKey, toCompleteUserKey } from "./user-ai-key";

/**
 * 110 / M7 — storage moved off Supabase Storage onto Railway's own file
 * layer (packages/db). The markdown is stored as a document_blob and
 * referenced as /api/documents/<blobId>/file, the same pattern every other
 * document upload uses (the hb_document_url field, the units/media
 * galleries, etc.). No external bucket, no public URL to rotate.
 */
export async function generateSupportPlan(
  tenantId: string,
  tenant: Record<string, unknown>,
  actor: { user_id: string; user_name: string; user_role: string; org_id?: string },
): Promise<string> {
  if (activeProvider() === "none") throw new Error("No AI provider configured");
  if (!actor.org_id) throw new Error("Missing organisation on actor");

  const prompt = `You are generating a formal "Reliance Support Plan" for a supported housing tenant.
Please write a professional, comprehensive support plan in Markdown format based on the following details:
- Name: ${tenant.full_name}
- Date of Birth: ${tenant.dob || "Unknown"}
- Nationality: ${tenant.nationality || "Unknown"}
- Moved In: ${tenant.moved_in || "Unknown"}
- Languages: ${tenant.languages || "Unknown"}
- Doctor/GP: ${tenant.doctor || "Unknown"}
- Probation Officer: ${tenant.probation_officer || "Unknown"}
- Next of Kin: ${tenant.nok_name || "Unknown"} (${tenant.nok_relationship || "Unknown"})

Structure the document with clear headings:
1. Personal Overview
2. Health & Wellbeing (mention GP details)
3. Risk & Probation (mention Probation details if applicable)
4. Emergency Contacts (mention Next of Kin)
5. Action Plan & Goals

Write it in a formal, supportive, UK-English tone suitable for a housing association file. Return ONLY the markdown.`;

  // 130: BYOK — the acting user's key (not the tenant's).
  const material = await materialiseUserAiKey(actor.user_id);
  const userKey = material ? toCompleteUserKey(material) : undefined;
  const rawMarkdown = await complete({ prompt, maxTokens: 1500, userKey });
  const markdown = rawMarkdown.replace(/^```(?:markdown)?/i, "").replace(/```$/, "").trim();

  const fileName = `support-plan-${tenantId}-${Date.now()}.md`;
  const bytes = Buffer.from(markdown, "utf8");
  const blobId = await insertDocumentBlob(db(), {
    orgId: actor.org_id,
    fileName,
    mimeType: "text/markdown",
    data: bytes,
  });
  const fileUrl = `/api/documents/${blobId}/file`;

  await writeWithAudit({
    table: "tenant_documents",
    action: "CREATE",
    record: {
      tenant_id: tenantId,
      name: "Reliance Support Plan (AI Generated)",
      file_url: fileUrl,
      uploaded_by: actor.user_name,
    } as Record<string, unknown>,
    ...actor,
  });

  const existing = await db().query<{ id: string }>("SELECT id FROM intake_checklists WHERE tenant_id = $1", [tenantId]);
  await writeWithAudit({
    table: "intake_checklists",
    action: existing.rows[0] ? "UPDATE" : "CREATE",
    record: { id: existing.rows[0]?.id, tenant_id: tenantId, initial_assessment: true } as Record<string, unknown>,
    ...actor,
  });

  return fileUrl;
}
