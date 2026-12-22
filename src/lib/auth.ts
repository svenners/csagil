import crypto from "crypto";
import { cookies, headers } from "next/headers";
import { db } from "@/db";
import {
  users,
  sessions,
  organizations,
  organizationMembers,
  organizationInvites,
  companySettings,
  categories,
  categoryRules,
} from "@/db/schema";
import { eq, and, gt, inArray } from "drizzle-orm";
import { generateSessionToken, hashPassword, hashSessionToken } from "./password";
import { COOKIE_PATH } from "./basePath";

export type UserRole = "owner" | "editor" | "accountant";

export function isSecureCookie(): boolean {
  if (process.env.COOKIE_SECURE === "false") return false;
  if (process.env.COOKIE_SECURE === "true") return true;
  return process.env.NODE_ENV === "production";
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  role: UserRole;
}

export interface AuthContext {
  userId: string;
  email: string;
  organizationId: string;
  organizationName: string;
  role: UserRole;
  isAccountant: boolean; // Convenience flag: if true, all state mutations are blocked
  availableWorkspaces: WorkspaceSummary[];
}

export const SESSION_COOKIE_NAME = "csagil_session";
export const DEFAULT_DEV_ORG_ID = "org-default-csagil";
const DEFAULT_DEV_USER_ID = "usr-dev-local";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

/**
 * Creates default seed categories and company settings for a new organization
 */
export async function seedDefaultOrganizationData(orgId: string) {
  // 1. Initial Company Settings
  await db
    .insert(companySettings)
    .values({
      organizationId: orgId,
      legalName: "CS AGIL SERVICOS FINANCEIROS LTDA",
      tradeName: "CS Agil Finance",
      cnpj: "12.345.678/0001-90",
      stateRegistration: "123.456.789.111",
      municipalRegistration: "9876543-2",
      taxRegime: "simples_nacional",
      email: "financeiro@csagil.com.br",
      phone: "(11) 98765-4321",
      street: "Avenida Paulista",
      number: "1000",
      complement: "Conjunto 1402",
      neighborhood: "Bela Vista",
      city: "São Paulo",
      state: "SP",
      zipCode: "01310-100",
      ibgeCode: "3550308",
      bankCode: "001",
      bankName: "001 - Banco do Brasil S.A.",
      agency: "1234",
      accountNumber: "56789",
      accountDigit: "0",
      accountType: "checking",
      pixKeyType: "cnpj",
      pixKey: "12.345.678/0001-90",
      defaultNfSeries: "1",
      nextNfNumber: 104,
      defaultServiceCode: "01.07",
      cnaePrincipal: "6202-3/00",
    })
    .onConflictDoNothing();

  // 2. Default Seed Categories
  const initialCategories = [
    { id: `cat-${orgId}-unassigned`, name: "Unassigned", icon: "help-circle", color: "#6b7280", bgColor: "#f3f4f6", textColor: "#374151" },
    { id: `cat-${orgId}-software`, name: "Software Subscriptions", icon: "laptop", color: "#4a7c59", bgColor: "#e8ead1", textColor: "#2f5c40" },
    { id: `cat-${orgId}-operations`, name: "Operations", icon: "briefcase", color: "#2563eb", bgColor: "#dbeafe", textColor: "#1e40af" },
    { id: `cat-${orgId}-revenue`, name: "Revenue", icon: "trending-up", color: "#16a34a", bgColor: "#dcfce7", textColor: "#15803d" },
    { id: `cat-${orgId}-payroll`, name: "Payroll", icon: "users", color: "#9333ea", bgColor: "#f3e8ff", textColor: "#7e22ce" },
    { id: `cat-${orgId}-housing`, name: "Housing & Utilities", icon: "home", color: "#ea580c", bgColor: "#ffedd5", textColor: "#c2410c" },
    { id: `cat-${orgId}-travel`, name: "Travel & Meals", icon: "plane", color: "#0891b2", bgColor: "#cffafe", textColor: "#0e7490" },
    { id: `cat-${orgId}-food`, name: "Food & Dining", icon: "coffee", color: "#d97706", bgColor: "#fef3c7", textColor: "#b45309" },
    { id: `cat-${orgId}-investments`, name: "Investments", icon: "piggy-bank", color: "#059669", bgColor: "#d1fae5", textColor: "#047857" },
  ];

  for (const cat of initialCategories) {
    await db
      .insert(categories)
      .values({
        id: cat.id,
        organizationId: orgId,
        name: cat.name,
        icon: cat.icon,
        color: cat.color,
        bgColor: cat.bgColor,
        textColor: cat.textColor,
      })
      .onConflictDoNothing();
  }

  // 3. Default Category Rules
  const initialRules = [
    { keyword: "aws", categoryName: "Software Subscriptions" },
    { keyword: "google", categoryName: "Software Subscriptions" },
    { keyword: "github", categoryName: "Software Subscriptions" },
    { keyword: "claro", categoryName: "Software Subscriptions" },
    { keyword: "debito net", categoryName: "Software Subscriptions" },
    { keyword: "cred pix", categoryName: "Revenue" },
    { keyword: "rec pix", categoryName: "Revenue" },
    { keyword: "cred ted", categoryName: "Revenue" },
    { keyword: "payout", categoryName: "Revenue" },
    { keyword: "gusto", categoryName: "Payroll" },
    { keyword: "luz/gas", categoryName: "Housing & Utilities" },
    { keyword: "energia", categoryName: "Housing & Utilities" },
    { keyword: "starbucks", categoryName: "Food & Dining" },
    { keyword: "uber", categoryName: "Travel & Meals" },
    { keyword: "cesta", categoryName: "Operations" },
    { keyword: "tarifa", categoryName: "Operations" },
  ];

  for (let i = 0; i < initialRules.length; i++) {
    const r = initialRules[i];
    const targetCat = initialCategories.find((c) => c.name === r.categoryName);
    if (targetCat) {
      await db
        .insert(categoryRules)
        .values({
          id: `rule-${orgId}-${i + 1}`,
          organizationId: orgId,
          keyword: r.keyword,
          matchType: "contains",
          matchField: "all",
          targetCategoryId: targetCat.id,
          priority: i,
        })
        .onConflictDoNothing();
    }
  }
}

/**
 * Creates a database-backed session and sets an HttpOnly session cookie.
 */
export async function createUserSession(userId: string) {
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);

  await db.insert(sessions).values({
    id: `sess-${crypto.randomUUID()}`,
    userId,
    tokenHash,
    expiresAt,
  });

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureCookie(),
    path: COOKIE_PATH,
    maxAge: SESSION_TTL_SECONDS,
  });
}

/**
 * Destroys the active session from PostgreSQL and clears auth cookies.
 */
export async function destroyUserSession() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;

  if (token) {
    const tokenHash = hashSessionToken(token);
    await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
  }

  const clearOptions = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isSecureCookie(),
    path: COOKIE_PATH,
    maxAge: 0,
  };
  cookieStore.set(SESSION_COOKIE_NAME, "", clearOptions);
  cookieStore.set("csagil_active_role", "", clearOptions);
  cookieStore.set("csagil_active_org_id", "", clearOptions);
}

/**
 * Links any pending invites or email-matched placeholder memberships to a real user account.
 */
export async function syncUserInvitesAndMemberships(userId: string, email: string) {
  const cleanEmail = email.trim().toLowerCase();

  // 1. Accept pending invites for this email
  const invites = await db.query.organizationInvites.findMany({
    where: eq(organizationInvites.email, cleanEmail),
  });

  for (const invite of invites) {
    await db
      .insert(organizationMembers)
      .values({
        organizationId: invite.organizationId,
        userId,
        email: cleanEmail,
        role: invite.role,
      })
      .onConflictDoNothing();

    if (!invite.acceptedAt) {
      await db
        .update(organizationInvites)
        .set({ acceptedAt: new Date() })
        .where(eq(organizationInvites.id, invite.id));
    }
  }

  // 2. Migrate any placeholder organization_members rows created before registration
  const emailMemberships = await db.query.organizationMembers.findMany({
    where: eq(organizationMembers.email, cleanEmail),
  });

  for (const m of emailMemberships) {
    if (m.userId !== userId && m.userId.startsWith("usr-")) {
      await db
        .insert(organizationMembers)
        .values({
          organizationId: m.organizationId,
          userId,
          email: cleanEmail,
          role: m.role,
        })
        .onConflictDoNothing();

      await db
        .delete(organizationMembers)
        .where(
          and(
            eq(organizationMembers.organizationId, m.organizationId),
            eq(organizationMembers.userId, m.userId)
          )
        );
    }
  }
}

/**
 * Ensures a default development organization exists and returns auth context
 */
async function getDevAuthContext(): Promise<AuthContext> {
  const cookieStore = await cookies();
  const simulatedRole = cookieStore.get("csagil_active_role")?.value as UserRole | undefined;

  const devOrgId = DEFAULT_DEV_ORG_ID;
  const devUserId = DEFAULT_DEV_USER_ID;
  const devEmail = process.env.DEV_USER_EMAIL || "dev@csagil.local";
  const defaultRole = (process.env.DEV_USER_ROLE as UserRole) || "owner";
  const devRole =
    simulatedRole && ["owner", "editor", "accountant"].includes(simulatedRole)
      ? simulatedRole
      : defaultRole;

  // Ensure dev organization exists
  const existingOrg = await db.query.organizations.findFirst({
    where: eq(organizations.id, devOrgId),
  });

  if (!existingOrg) {
    await db
      .insert(organizations)
      .values({
        id: devOrgId,
        name: "Charlton Shaw Agil Finance",
        slug: "csagil-default",
        currency: "BRL",
        locale: "pt-BR",
      })
      .onConflictDoNothing();

    await db
      .insert(organizationMembers)
      .values({
        organizationId: devOrgId,
        userId: devUserId,
        email: devEmail,
        role: "owner",
      })
      .onConflictDoNothing();

    await seedDefaultOrganizationData(devOrgId);
  }

  return {
    userId: devUserId,
    email: devEmail,
    organizationId: devOrgId,
    organizationName: existingOrg?.name || "Charlton Shaw Agil Finance",
    role: devRole,
    isAccountant: devRole === "accountant",
    availableWorkspaces: [
      { id: devOrgId, name: existingOrg?.name || "Charlton Shaw Agil Finance", role: devRole },
    ],
  };
}

/**
 * Resolves authenticated user from trusted Caddy forward_auth headers when TRUST_PROXY_AUTH=true.
 * Auto-provisions/links the user in Postgres and syncs their portal role to the active organization.
 */
async function resolveProxyAuthContext(): Promise<AuthContext | null> {
  const hdrs = await headers();
  const rawEmail = hdrs.get("x-auth-user-email")?.trim().toLowerCase();
  if (!rawEmail || !rawEmail.includes("@")) return null;

  const rawName = hdrs.get("x-auth-user-name")?.trim() || rawEmail.split("@")[0];
  const rawRole = hdrs.get("x-auth-user-role")?.trim().toLowerCase() || "";
  const portalRole: UserRole =
    rawRole === "owner" || rawRole === "editor" || rawRole === "accountant"
      ? rawRole
      : "accountant";

  let user = await db.query.users.findFirst({
    where: eq(users.email, rawEmail),
  });

  if (!user) {
    const newUserId = `u-${crypto.randomUUID()}`;
    const unusablePassword = await hashPassword(crypto.randomBytes(32).toString("hex"));
    await db
      .insert(users)
      .values({
        id: newUserId,
        email: rawEmail,
        name: rawName,
        passwordHash: unusablePassword,
      })
      .onConflictDoNothing();
    user = await db.query.users.findFirst({
      where: eq(users.email, rawEmail),
    });
    if (!user) return null;
  }

  await syncUserInvitesAndMemberships(user.id, user.email);

  let allMemberships = await db.query.organizationMembers.findMany({
    where: eq(organizationMembers.userId, user.id),
  });

  if (allMemberships.length === 0) {
    // Attach authorized SSO user to the primary existing organization (preserving migrated data)
    let primaryOrg = await db.query.organizations.findFirst();
    if (!primaryOrg) {
      const newOrgId = DEFAULT_DEV_ORG_ID;
      await db
        .insert(organizations)
        .values({
          id: newOrgId,
          name: "Charlton Shaw Agil Finance",
          slug: "csagil-default",
          currency: "BRL",
          locale: "pt-BR",
        })
        .onConflictDoNothing();
      await seedDefaultOrganizationData(newOrgId);
      primaryOrg = await db.query.organizations.findFirst();
    }

    if (primaryOrg) {
      await db
        .insert(organizationMembers)
        .values({
          organizationId: primaryOrg.id,
          userId: user.id,
          email: user.email,
          role: portalRole,
        })
        .onConflictDoNothing();

      allMemberships = await db.query.organizationMembers.findMany({
        where: eq(organizationMembers.userId, user.id),
      });
    }
  }

  if (allMemberships.length === 0) return null;

  const cookieStore = await cookies();
  const activeOrgCookie = cookieStore.get("csagil_active_org_id")?.value;
  const activeMember =
    (activeOrgCookie && allMemberships.find((m) => m.organizationId === activeOrgCookie)) ||
    allMemberships[0];

  // Keep organization_members role in sync with Finance Portal role
  if (activeMember.role !== portalRole) {
    await db
      .update(organizationMembers)
      .set({ role: portalRole })
      .where(
        and(
          eq(organizationMembers.organizationId, activeMember.organizationId),
          eq(organizationMembers.userId, user.id)
        )
      );
  }

  const allOrgIds = allMemberships.map((m) => m.organizationId);
  const orgsList =
    allOrgIds.length > 0
      ? await db.query.organizations.findMany({
          where: inArray(organizations.id, allOrgIds),
        })
      : [];

  const availableWorkspaces: WorkspaceSummary[] = allMemberships.map((m) => {
    const org = orgsList.find((o) => o.id === m.organizationId);
    return {
      id: m.organizationId,
      name: org?.name || "Workspace",
      role: m.organizationId === activeMember.organizationId ? portalRole : m.role,
    };
  });

  const activeOrg = orgsList.find((o) => o.id === activeMember.organizationId);
  const simulatedRole = cookieStore.get("csagil_active_role")?.value as UserRole | undefined;
  const effectiveRole =
    portalRole === "owner" &&
    simulatedRole &&
    ["owner", "editor", "accountant"].includes(simulatedRole)
      ? simulatedRole
      : portalRole;

  return {
    userId: user.id,
    email: user.email,
    organizationId: activeMember.organizationId,
    organizationName: activeOrg?.name || "Charlton Shaw Agil Finance",
    role: effectiveRole,
    isAccountant: effectiveRole === "accountant",
    availableWorkspaces,
  };
}

/**
 * Resolves current user and their active organization from trusted proxy auth, PostgreSQL sessions, or DEV_AUTH_BYPASS
 */
export async function getAuthContext(): Promise<AuthContext | null> {
  if (process.env.TRUST_PROXY_AUTH === "true") {
    const proxyAuth = await resolveProxyAuthContext();
    if (proxyAuth) return proxyAuth;
  }

  const cookieStore = await cookies();
  const rawSessionToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;

  if (rawSessionToken) {
    const tokenHash = hashSessionToken(rawSessionToken);
    const activeSession = await db.query.sessions.findFirst({
      where: and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())),
    });

    if (activeSession) {
      const user = await db.query.users.findFirst({
        where: eq(users.id, activeSession.userId),
      });

      if (user) {
        await syncUserInvitesAndMemberships(user.id, user.email);

        let allMemberships = await db.query.organizationMembers.findMany({
          where: eq(organizationMembers.userId, user.id),
        });

        if (allMemberships.length === 0) {
          const newOrgId = `org-${user.id.slice(0, 12)}`;
          await db
            .insert(organizations)
            .values({
              id: newOrgId,
              name: user.name || user.email.split("@")[0] || "My Company",
              slug: `org-${Date.now()}`,
              currency: "BRL",
              locale: "pt-BR",
            })
            .onConflictDoNothing();

          await db
            .insert(organizationMembers)
            .values({
              organizationId: newOrgId,
              userId: user.id,
              email: user.email,
              role: "owner",
            })
            .onConflictDoNothing();

          await seedDefaultOrganizationData(newOrgId);

          allMemberships = await db.query.organizationMembers.findMany({
            where: eq(organizationMembers.userId, user.id),
          });
        }

        const activeOrgCookie = cookieStore.get("csagil_active_org_id")?.value;
        const activeMember =
          (activeOrgCookie && allMemberships.find((m) => m.organizationId === activeOrgCookie)) ||
          allMemberships[0];

        const allOrgIds = allMemberships.map((m) => m.organizationId);
        const orgsList =
          allOrgIds.length > 0
            ? await db.query.organizations.findMany({
                where: inArray(organizations.id, allOrgIds),
              })
            : [];

        const availableWorkspaces: WorkspaceSummary[] = allMemberships.map((m) => {
          const org = orgsList.find((o) => o.id === m.organizationId);
          return {
            id: m.organizationId,
            name: org?.name || "Workspace",
            role: m.role,
          };
        });

        const activeOrg = orgsList.find((o) => o.id === activeMember.organizationId);
        const simulatedRole = cookieStore.get("csagil_active_role")?.value as UserRole | undefined;
        const effectiveRole =
          activeMember.role === "owner" &&
          simulatedRole &&
          ["owner", "editor", "accountant"].includes(simulatedRole)
            ? simulatedRole
            : activeMember.role;

        return {
          userId: user.id,
          email: user.email,
          organizationId: activeMember.organizationId,
          organizationName: activeOrg?.name || "My Company",
          role: effectiveRole,
          isAccountant: effectiveRole === "accountant",
          availableWorkspaces,
        };
      }
    }
  }

  // Local dev bypass when explicitly enabled
  if (process.env.DEV_AUTH_BYPASS === "true") {
    return await getDevAuthContext();
  }

  return null;
}

/**
 * Enforces role access for API mutations.
 * Throws 403 error response if user is an accountant trying to mutate data.
 */
export function assertCanMutate(auth: AuthContext) {
  if (auth.isAccountant) {
    throw new Error(
      "FORBIDDEN_ACCOUNTANT_READ_ONLY: The accountant role has read-only access and cannot modify financial records."
    );
  }
}
