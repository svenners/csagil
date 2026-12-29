import crypto from "crypto";
import path from "path";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { driveConnections } from "@/db/schema";
import { BASE_PATH } from "@/lib/basePath";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly openid email";
const MAX_DRIVE_FILE_BYTES = 15 * 1024 * 1024; // 15 MB

const FOLDER_MIME = "application/vnd.google-apps.folder";
const SHEET_MIME = "application/vnd.google-apps.spreadsheet";

const ALLOWED_STATEMENT_MIMES = new Map<string, string>([
  ["text/csv", ".csv"],
  ["application/csv", ".csv"],
  ["text/plain", ".txt"],
  ["application/vnd.ms-excel", ".xls"],
  ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".xlsx"],
  ["application/pdf", ".pdf"],
  ["application/x-ofx", ".ofx"],
  ["application/ofx", ".ofx"],
]);

const ALLOWED_EXTENSIONS = new Set([".csv", ".xlsx", ".xls", ".pdf", ".ofx", ".txt"]);

// In-memory short-lived access token cache per organizationId
const accessTokenCache = new Map<string, { token: string; expiresAt: number }>();

function getGoogleClientId(): string {
  return (process.env.GOOGLE_CLIENT_ID || "").trim();
}

function getGoogleClientSecret(): string {
  return (process.env.GOOGLE_CLIENT_SECRET || "").trim();
}

export function isDriveConfigured(): boolean {
  return Boolean(getGoogleClientId() && getGoogleClientSecret());
}

function getEncryptionKey(): Buffer {
  const seed =
    (process.env.TOKEN_ENCRYPTION_KEY || "").trim() ||
    getGoogleClientSecret() ||
    "csagil-dev-drive-key";
  return crypto.createHash("sha256").update(`csagil-drive:${seed}`).digest();
}

export function encryptToken(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptToken(ciphertext: string): string {
  const parts = ciphertext.split(".");
  if (parts.length !== 3) throw new Error("Invalid encrypted token format");
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    getEncryptionKey(),
    Buffer.from(ivB64, "base64url")
  );
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64url")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

export function isValidDriveId(id: string): boolean {
  return id === "root" || /^[a-zA-Z0-9_-]{5,120}$/.test(id);
}

export function getRedirectUri(originFallback: string): string {
  const configured = (process.env.GOOGLE_REDIRECT_URI || "").trim();
  if (configured) return configured;
  const cleanOrigin = originFallback.replace(/\/+$/, "");
  return `${cleanOrigin}${BASE_PATH}/api/drive/callback`;
}

export function signOAuthState(orgId: string, userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ orgId, userId, exp: Date.now() + 10 * 60 * 1000 }),
    "utf8"
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getEncryptionKey())
    .update(`drive-state:${payload}`)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyOAuthState(state: string): { orgId: string; userId: string } | null {
  const parts = state.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto
    .createHmac("sha256", getEncryptionKey())
    .update(`drive-state:${payload}`)
    .digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      orgId?: string;
      userId?: string;
      exp?: number;
    };
    if (!data.orgId || !data.userId || typeof data.exp !== "number") return null;
    if (Date.now() > data.exp) return null;
    return { orgId: data.orgId, userId: data.userId };
  } catch {
    return null;
  }
}

export function buildGoogleAuthUrl(orgId: string, userId: string, redirectUri: string): string {
  if (!isDriveConfigured()) {
    throw new Error(
      "Google Drive integration is not configured on the server. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET."
    );
  }
  const params = new URLSearchParams({
    client_id: getGoogleClientId(),
    redirect_uri: redirectUri,
    response_type: "code",
    scope: DRIVE_SCOPE,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state: signOAuthState(orgId, userId),
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  id_token?: string;
}

export async function exchangeCodeForTokens(
  orgId: string,
  code: string,
  redirectUri: string
): Promise<{ googleEmail: string }> {
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: getGoogleClientId(),
      client_secret: getGoogleClientSecret(),
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    console.error("[googleDrive] Token exchange failed:", res.status, text);
    throw new Error("Failed to exchange Google authorization code.");
  }

  const tokens = (await res.json()) as TokenResponse;
  let googleEmail = "Connected Google Account";
  if (tokens.id_token) {
    try {
      const payload = JSON.parse(
        Buffer.from(tokens.id_token.split(".")[1], "base64url").toString("utf8")
      ) as { email?: string };
      if (payload.email) googleEmail = payload.email;
    } catch {
      // Optional display email
    }
  }

  const existing = await db.query.driveConnections.findFirst({
    where: eq(driveConnections.organizationId, orgId),
  });

  const encryptedRefresh = tokens.refresh_token
    ? encryptToken(tokens.refresh_token)
    : existing?.encryptedRefreshToken;

  if (!encryptedRefresh) {
    throw new Error(
      "Google did not return a refresh token. Please revoke app access in your Google account and reconnect."
    );
  }

  await db
    .insert(driveConnections)
    .values({
      organizationId: orgId,
      encryptedRefreshToken: encryptedRefresh,
      connectedEmail: googleEmail,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: driveConnections.organizationId,
      set: {
        encryptedRefreshToken: encryptedRefresh,
        connectedEmail: googleEmail,
        updatedAt: new Date(),
      },
    });

  accessTokenCache.set(orgId, {
    token: tokens.access_token,
    expiresAt: Date.now() + Math.max(60, (tokens.expires_in || 3600) - 60) * 1000,
  });

  return { googleEmail };
}

export async function getValidAccessToken(orgId: string): Promise<string> {
  const cached = accessTokenCache.get(orgId);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.token;
  }

  const conn = await db.query.driveConnections.findFirst({
    where: eq(driveConnections.organizationId, orgId),
  });

  if (!conn) {
    throw new Error("DRIVE_NOT_CONNECTED");
  }

  let refreshToken: string;
  try {
    refreshToken = decryptToken(conn.encryptedRefreshToken);
  } catch {
    await db.delete(driveConnections).where(eq(driveConnections.organizationId, orgId));
    accessTokenCache.delete(orgId);
    throw new Error("DRIVE_EXPIRED");
  }

  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: getGoogleClientId(),
      client_secret: getGoogleClientSecret(),
      grant_type: "refresh_token",
    }),
  });

  if (!res.ok) {
    await db.delete(driveConnections).where(eq(driveConnections.organizationId, orgId));
    accessTokenCache.delete(orgId);
    throw new Error("DRIVE_EXPIRED");
  }

  const tokens = (await res.json()) as TokenResponse;
  accessTokenCache.set(orgId, {
    token: tokens.access_token,
    expiresAt: Date.now() + Math.max(60, (tokens.expires_in || 3600) - 60) * 1000,
  });

  return tokens.access_token;
}

export function clearDriveTokenCache(orgId: string): void {
  accessTokenCache.delete(orgId);
}

export interface DriveItem {
  id: string;
  name: string;
  mimeType: string;
  isFolder: boolean;
  size: number | null;
  modifiedTime: string | null;
}

export async function listDriveItems(
  orgId: string,
  params: { folderId: string; search?: string; pageToken?: string }
): Promise<{ items: DriveItem[]; nextPageToken: string | null; folderName: string }> {
  if (!isValidDriveId(params.folderId)) {
    throw new Error("Invalid Google Drive folder ID.");
  }

  const token = await getValidAccessToken(orgId);

  const parts: string[] = ["trashed = false"];
  if (params.search && params.search.trim()) {
    const escaped = escapeDriveQueryValue(params.search.trim());
    parts.push(`name contains '${escaped}'`);
  } else {
    parts.push(`'${escapeDriveQueryValue(params.folderId)}' in parents`);
  }

  const mimeFilters = [
    `mimeType = '${FOLDER_MIME}'`,
    `mimeType = '${SHEET_MIME}'`,
    ...Array.from(ALLOWED_STATEMENT_MIMES.keys()).map((m) => `mimeType = '${m}'`),
  ];
  parts.push(`(${mimeFilters.join(" or ")})`);

  const qs = new URLSearchParams({
    q: parts.join(" and "),
    pageSize: "50",
    orderBy: "folder,name",
    fields: "nextPageToken,files(id,name,mimeType,size,modifiedTime)",
    includeItemsFromAllDrives: "true",
    supportsAllDrives: "true",
  });
  if (params.pageToken) qs.set("pageToken", params.pageToken);

  const res = await fetch(`${GOOGLE_DRIVE_API}/files?${qs.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401) {
    accessTokenCache.delete(orgId);
    throw new Error("DRIVE_EXPIRED");
  }
  if (!res.ok) {
    const text = await res.text();
    console.error("[googleDrive] List failed:", res.status, text);
    throw new Error("Failed to list files from Google Drive.");
  }

  const data = (await res.json()) as {
    nextPageToken?: string;
    files?: Array<{
      id: string;
      name: string;
      mimeType: string;
      size?: string;
      modifiedTime?: string;
    }>;
  };

  let folderName = "My Drive";
  if (params.folderId !== "root") {
    const metaRes = await fetch(
      `${GOOGLE_DRIVE_API}/files/${encodeURIComponent(params.folderId)}?fields=name&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (metaRes.ok) {
      const meta = (await metaRes.json()) as { name?: string };
      if (meta.name) folderName = meta.name;
    }
  }

  const items: DriveItem[] = (data.files ?? []).map((f) => ({
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    isFolder: f.mimeType === FOLDER_MIME,
    size: f.size ? Number(f.size) || null : null,
    modifiedTime: f.modifiedTime ?? null,
  }));

  return {
    items,
    nextPageToken: data.nextPageToken ?? null,
    folderName,
  };
}

export async function downloadDriveFileBuffer(
  orgId: string,
  fileId: string
): Promise<{
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  driveFileId: string;
  driveFileUrl: string;
}> {
  if (!isValidDriveId(fileId) || fileId === "root") {
    throw new Error("Invalid Google Drive file ID.");
  }

  const token = await getValidAccessToken(orgId);
  const metaRes = await fetch(
    `${GOOGLE_DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,webViewLink&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!metaRes.ok) {
    throw new Error("Could not retrieve file metadata from Google Drive.");
  }

  const meta = (await metaRes.json()) as {
    id: string;
    name: string;
    mimeType: string;
    size?: string;
    webViewLink?: string;
  };

  if (meta.size && Number(meta.size) > MAX_DRIVE_FILE_BYTES) {
    throw new Error("Selected file exceeds the 15 MB size limit.");
  }

  let downloadUrl: string;
  let displayName = path.basename(meta.name);
  let finalMime = meta.mimeType;

  if (meta.mimeType === SHEET_MIME) {
    downloadUrl = `${GOOGLE_DRIVE_API}/files/${encodeURIComponent(fileId)}/export?mimeType=text/csv`;
    finalMime = "text/csv";
    if (!displayName.toLowerCase().endsWith(".csv")) displayName += ".csv";
  } else {
    const mappedExt = ALLOWED_STATEMENT_MIMES.get(meta.mimeType);
    const nameExt = path.extname(displayName).toLowerCase();
    const ext = mappedExt || (ALLOWED_EXTENSIONS.has(nameExt) ? nameExt : null);
    if (!ext) {
      throw new Error("Only PDF, CSV, XLSX, XLS, OFX, TXT, or Google Sheets files can be imported.");
    }
    downloadUrl = `${GOOGLE_DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
    if (!displayName.toLowerCase().endsWith(ext)) displayName += ext;
  }

  const fileRes = await fetch(downloadUrl, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!fileRes.ok) {
    throw new Error("Failed to download file from Google Drive.");
  }

  const buffer = Buffer.from(await fileRes.arrayBuffer());
  if (buffer.length > MAX_DRIVE_FILE_BYTES) {
    throw new Error("Downloaded file exceeds the 15 MB size limit.");
  }

  return {
    buffer,
    fileName: displayName,
    mimeType: finalMime,
    driveFileId: meta.id,
    driveFileUrl:
      meta.webViewLink || `https://drive.google.com/file/d/${encodeURIComponent(meta.id)}/view`,
  };
}

/**
 * Extracts a Google Drive file ID from either a raw ID or a drive.google.com / docs.google.com URL.
 */
export function extractDriveFileId(input?: string | null): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z0-9_-]{10,120}$/.test(trimmed)) return trimmed;

  const patterns = [
    /\/file\/d\/([a-zA-Z0-9_-]{10,120})/,
    /\/d\/([a-zA-Z0-9_-]{10,120})/,
    /[?&]id=([a-zA-Z0-9_-]{10,120})/,
  ];
  for (const re of patterns) {
    const m = trimmed.match(re);
    if (m?.[1]) return m[1];
  }
  return null;
}

const GOOGLE_EXPORT_TO_PDF = new Set([
  "application/vnd.google-apps.document",
  "application/vnd.google-apps.spreadsheet",
  "application/vnd.google-apps.presentation",
]);

/**
 * Fetches any linked Google Drive file (PDF, image, document, spreadsheet) using the organization's
 * stored read-only OAuth connection so accountants and team members can preview files without a Google login.
 */
export async function fetchDriveFileForPreview(
  orgId: string,
  fileId: string
): Promise<{
  buffer: Buffer;
  fileName: string;
  mimeType: string;
}> {
  if (!isValidDriveId(fileId) || fileId === "root") {
    throw new Error("Invalid Google Drive file ID.");
  }

  const token = await getValidAccessToken(orgId);
  const metaRes = await fetch(
    `${GOOGLE_DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } }
  );

  if (metaRes.status === 401) {
    accessTokenCache.delete(orgId);
    throw new Error("DRIVE_EXPIRED");
  }
  if (metaRes.status === 404) {
    throw new Error("DRIVE_NOT_FOUND");
  }
  if (!metaRes.ok) {
    throw new Error("Could not retrieve file metadata from Google Drive.");
  }

  const meta = (await metaRes.json()) as {
    id: string;
    name: string;
    mimeType: string;
    size?: string;
  };

  if (meta.size && Number(meta.size) > MAX_DRIVE_FILE_BYTES) {
    throw new Error("File exceeds the 15 MB preview limit.");
  }

  let downloadUrl: string;
  let finalMime = meta.mimeType || "application/octet-stream";
  let fileName = path.basename(meta.name || "document");

  if (GOOGLE_EXPORT_TO_PDF.has(meta.mimeType)) {
    downloadUrl = `${GOOGLE_DRIVE_API}/files/${encodeURIComponent(fileId)}/export?mimeType=application/pdf`;
    finalMime = "application/pdf";
    if (!fileName.toLowerCase().endsWith(".pdf")) fileName += ".pdf";
  } else {
    downloadUrl = `${GOOGLE_DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
  }

  const fileRes = await fetch(downloadUrl, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (fileRes.status === 401) {
    accessTokenCache.delete(orgId);
    throw new Error("DRIVE_EXPIRED");
  }
  if (!fileRes.ok) {
    throw new Error("Failed to download file from Google Drive.");
  }

  const buffer = Buffer.from(await fileRes.arrayBuffer());
  if (buffer.length > MAX_DRIVE_FILE_BYTES) {
    throw new Error("File exceeds the 15 MB preview limit.");
  }

  return { buffer, fileName, mimeType: finalMime };
}

