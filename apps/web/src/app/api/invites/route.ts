import { NextResponse } from "next/server";
import { withRouteHandler } from "../../../lib/api-handler";
import { db, inviteUser } from "@tenant-hub/db";

export const POST = withRouteHandler(
  { resource: "sessions", action: "create", rateLimit: true }, // Using sessions as proxy for managers
  async (req, _context, auth) => {
    if (auth.actor.user_role !== "manager" && auth.actor.user_role !== "admin") {
      return NextResponse.json({ error: "Only admins or managers can invite team members" }, { status: 403 });
    }

    const body = await req.json();
    const email = body.email as string;
    const role = body.role as string;

    if (!email || !role) {
      return NextResponse.json({ error: "Email and role are required" }, { status: 400 });
    }

    // 110 / M7 — profile lookup through the pg driver instead of Supabase.
    const profileR = await db().query<{ org_id: string | null }>(
      "SELECT org_id FROM profiles WHERE id = $1 LIMIT 1",
      [auth.actor.user_id],
    );
    const orgId = profileR.rows[0]?.org_id;
    if (!orgId) {
      return NextResponse.json({ error: "You must belong to an organisation" }, { status: 400 });
    }

    const namePrefix = email.split("@")[0] || "Team Member";
    await inviteUser(email, role, orgId, namePrefix, auth.actor.brand || "mattys_place");

    return NextResponse.json({ success: true, message: "Invitation sent" }, { status: 200 });
  }
);
