import { NextRequest, NextResponse, connection } from "next/server";
import { getAuthContext, assertCanMutate } from "@/lib/auth";
import { downloadDriveFileBuffer, isDriveConfigured } from "@/lib/googleDrive";

export async function POST(req: NextRequest) {
  await connection();
  try {
    const auth = await getAuthContext();
    if (!auth) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    assertCanMutate(auth);

    if (!isDriveConfigured()) {
      return NextResponse.json(
        { error: "Google Drive is not configured on the server." },
        { status: 501 }
      );
    }

    const body = await req.json();
    const fileId = typeof body?.fileId === "string" ? body.fileId.trim() : "";
    if (!fileId) {
      return NextResponse.json({ error: "fileId is required" }, { status: 400 });
    }

    const downloaded = await downloadDriveFileBuffer(auth.organizationId, fileId);

    return NextResponse.json({
      success: true,
      fileName: downloaded.fileName,
      mimeType: downloaded.mimeType,
      fileSizeBytes: downloaded.buffer.length,
      fileBase64: downloaded.buffer.toString("base64"),
      driveFileId: downloaded.driveFileId,
      driveFileUrl: downloaded.driveFileUrl,
    });
  } catch (err: any) {
    console.error("POST /api/drive/import error:", err);
    if (err.message === "DRIVE_NOT_CONNECTED" || err.message === "DRIVE_EXPIRED") {
      return NextResponse.json(
        { error: "Google Drive authorization expired. Please reconnect." },
        { status: 401 }
      );
    }
    const status = err.message?.includes("FORBIDDEN_ACCOUNTANT") ? 403 : 400;
    return NextResponse.json({ error: err.message }, { status });
  }
}
