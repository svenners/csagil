import { NextResponse, connection } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { driveConnections } from "@/db/schema";
import { getAuthContext, assertCanMutate } from "@/lib/auth";
import { clearDriveTokenCache } from "@/lib/googleDrive";

export async function POST() {
  await connection();
  try {
    const auth = await getAuthContext();
    if (!auth) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    assertCanMutate(auth);

    await db.delete(driveConnections).where(eq(driveConnections.organizationId, auth.organizationId));
    clearDriveTokenCache(auth.organizationId);

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error("POST /api/drive/disconnect error:", err);
    const status = err.message?.includes("FORBIDDEN_ACCOUNTANT") ? 403 : 500;
    return NextResponse.json({ error: err.message }, { status });
  }
}
