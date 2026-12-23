import { NextResponse, connection } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { driveConnections } from "@/db/schema";
import { getAuthContext } from "@/lib/auth";
import { isDriveConfigured } from "@/lib/googleDrive";

export async function GET() {
  await connection();
  try {
    const auth = await getAuthContext();
    if (!auth) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const conn = await db.query.driveConnections.findFirst({
      where: eq(driveConnections.organizationId, auth.organizationId),
      columns: {
        connectedEmail: true,
        defaultReceiptFolderId: true,
        lastSyncedAt: true,
      },
    });

    return NextResponse.json({
      configured: isDriveConfigured(),
      connected: Boolean(conn),
      email: conn?.connectedEmail ?? null,
      lastFolderId: conn?.defaultReceiptFolderId ?? "root",
    });
  } catch (err: any) {
    console.error("GET /api/drive/status error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
