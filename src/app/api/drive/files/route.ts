import { NextRequest, NextResponse, connection } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { listDriveItems } from "@/lib/googleDrive";

export async function GET(req: NextRequest) {
  await connection();
  try {
    const auth = await getAuthContext();
    if (!auth) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const folderId = req.nextUrl.searchParams.get("folderId")?.trim() || "root";
    const search = req.nextUrl.searchParams.get("search") || undefined;
    const pageToken = req.nextUrl.searchParams.get("pageToken") || undefined;

    const data = await listDriveItems(auth.organizationId, { folderId, search, pageToken });
    return NextResponse.json(data);
  } catch (err: any) {
    console.error("GET /api/drive/files error:", err);
    if (err.message === "DRIVE_NOT_CONNECTED" || err.message === "DRIVE_EXPIRED") {
      return NextResponse.json(
        { error: "Google Drive is not connected or authorization expired. Please reconnect." },
        { status: 401 }
      );
    }
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
