import { NextRequest, NextResponse, connection } from "next/server";
import { and, eq, ilike, or } from "drizzle-orm";
import { db } from "@/db";
import { receiptFiles, statements, transactions } from "@/db/schema";
import { getAuthContext } from "@/lib/auth";
import {
  extractDriveFileId,
  fetchDriveFileForPreview,
  isDriveConfigured,
} from "@/lib/googleDrive";

function sanitizeFilename(name: string): string {
  return name.replace(/["\r\n\\]/g, "_");
}

export async function GET(req: NextRequest) {
  await connection();
  try {
    const auth = await getAuthContext();
    if (!auth) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!isDriveConfigured()) {
      return NextResponse.json(
        { error: "Google Drive is not configured on the server." },
        { status: 501 }
      );
    }

    const rawFileId = req.nextUrl.searchParams.get("fileId");
    const rawUrl = req.nextUrl.searchParams.get("url");
    const download = req.nextUrl.searchParams.get("download") === "1";

    const fileId = extractDriveFileId(rawFileId) || extractDriveFileId(rawUrl);
    if (!fileId) {
      return NextResponse.json(
        { error: "Valid Google Drive fileId or url is required." },
        { status: 400 }
      );
    }

    // Security boundary: only allow viewing Drive files linked to this organization's ledger
    const [txMatch, stmtMatch, receiptMatch] = await Promise.all([
      db.query.transactions.findFirst({
        where: and(
          eq(transactions.organizationId, auth.organizationId),
          or(
            eq(transactions.googleDriveFileId, fileId),
            ilike(transactions.googleDriveUrl, `%${fileId}%`)
          )
        ),
        columns: { id: true },
      }),
      db.query.statements.findFirst({
        where: and(
          eq(statements.organizationId, auth.organizationId),
          or(
            eq(statements.driveFileId, fileId),
            ilike(statements.driveUrl, `%${fileId}%`)
          )
        ),
        columns: { id: true },
      }),
      db.query.receiptFiles.findFirst({
        where: and(
          eq(receiptFiles.organizationId, auth.organizationId),
          eq(receiptFiles.driveFileId, fileId)
        ),
        columns: { id: true },
      }),
    ]);

    if (!txMatch && !stmtMatch && !receiptMatch) {
      return NextResponse.json(
        { error: "Access denied: this file is not linked to your workspace ledger." },
        { status: 403 }
      );
    }

    const file = await fetchDriveFileForPreview(auth.organizationId, fileId);
    const disposition = download ? "attachment" : "inline";
    const safeName = sanitizeFilename(file.fileName);

    return new NextResponse(new Uint8Array(file.buffer), {
      status: 200,
      headers: {
        "Content-Type": file.mimeType,
        "Content-Disposition": `${disposition}; filename="${safeName}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (err: any) {
    console.error("GET /api/drive/view error:", err);
    if (err.message === "DRIVE_NOT_CONNECTED" || err.message === "DRIVE_EXPIRED") {
      return NextResponse.json(
        {
          error:
            "Workspace Google Drive is not connected (or needs reconnection by an Owner in Upload Statements → Google Drive).",
        },
        { status: 503 }
      );
    }
    if (err.message === "DRIVE_NOT_FOUND") {
      return NextResponse.json(
        { error: "File not found in the connected Google Drive account." },
        { status: 404 }
      );
    }
    return NextResponse.json(
      { error: err.message || "Failed to load file preview." },
      { status: 500 }
    );
  }
}
