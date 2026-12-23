import { NextRequest, NextResponse, connection } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { BASE_PATH } from "@/lib/basePath";
import { exchangeCodeForTokens, getRedirectUri, verifyOAuthState } from "@/lib/googleDrive";

function getRequestOrigin(req: NextRequest): string {
  const proto = req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "") || "https";
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || req.nextUrl.host;
  return `${proto}://${host}`;
}

export async function GET(req: NextRequest) {
  await connection();
  const origin = getRequestOrigin(req);
  const returnBase = `${origin}${BASE_PATH || ""}/?tab=upload`;

  const code = req.nextUrl.searchParams.get("code") || "";
  const state = req.nextUrl.searchParams.get("state") || "";
  const errorParam = req.nextUrl.searchParams.get("error") || "";

  if (errorParam) {
    return NextResponse.redirect(`${returnBase}&drive=cancelled`);
  }

  const auth = await getAuthContext();
  const verified = verifyOAuthState(state);

  if (!auth || !code || !verified || verified.userId !== auth.userId || verified.orgId !== auth.organizationId) {
    return NextResponse.redirect(`${returnBase}&drive=error`);
  }

  try {
    const redirectUri = getRedirectUri(origin);
    await exchangeCodeForTokens(auth.organizationId, code, redirectUri);
    return NextResponse.redirect(`${returnBase}&drive=connected`);
  } catch (err) {
    console.error("GET /api/drive/callback error:", err);
    return NextResponse.redirect(`${returnBase}&drive=error`);
  }
}
