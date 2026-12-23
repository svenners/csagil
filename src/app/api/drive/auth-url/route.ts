import { NextRequest, NextResponse, connection } from "next/server";
import { getAuthContext, assertCanMutate } from "@/lib/auth";
import { buildGoogleAuthUrl, getRedirectUri } from "@/lib/googleDrive";

function getRequestOrigin(req: NextRequest): string {
  const proto = req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "") || "https";
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || req.nextUrl.host;
  return `${proto}://${host}`;
}

export async function GET(req: NextRequest) {
  await connection();
  try {
    const auth = await getAuthContext();
    if (!auth) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    assertCanMutate(auth);

    const redirectUri = getRedirectUri(getRequestOrigin(req));
    const url = buildGoogleAuthUrl(auth.organizationId, auth.userId, redirectUri);
    return NextResponse.json({ url, redirectUri });
  } catch (err: any) {
    console.error("GET /api/drive/auth-url error:", err);
    const status = err.message?.includes("FORBIDDEN_ACCOUNTANT") ? 403 : 500;
    return NextResponse.json({ error: err.message }, { status });
  }
}
