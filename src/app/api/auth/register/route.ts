import crypto from "crypto";
import { NextRequest, NextResponse, connection } from "next/server";
import { db } from "@/db";
import { users, organizations, organizationMembers, organizationInvites } from "@/db/schema";
import { eq, sql } from "drizzle-orm";
import { hashPassword } from "@/lib/password";
import {
  createUserSession,
  seedDefaultOrganizationData,
  syncUserInvitesAndMemberships,
  DEFAULT_DEV_ORG_ID,
} from "@/lib/auth";

export async function POST(req: NextRequest) {
  await connection();
  try {
    if (process.env.TRUST_PROXY_AUTH === "true") {
      return NextResponse.json(
        { error: "User registration is managed centrally in the Finance Portal." },
        { status: 403 }
      );
    }

    const { email, password, companyName } = await req.json();

    if (!email || !String(email).includes("@")) {
      return NextResponse.json(
        { error: "Please enter a valid email address." },
        { status: 400 }
      );
    }

    if (!password || String(password).length < 6) {
      return NextResponse.json(
        { error: "Password must be at least 6 characters long." },
        { status: 400 }
      );
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const cleanCompanyName = String(companyName || "").trim();

    const existingUser = await db.query.users.findFirst({
      where: eq(users.email, cleanEmail),
    });

    if (existingUser) {
      return NextResponse.json(
        { error: "An account with this email already exists. Please sign in instead." },
        { status: 409 }
      );
    }

    // Check if this is the very first registered user in the database
    const [{ count: existingUserCount }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(users);

    const userId = `u-${crypto.randomUUID()}`;
    const passwordHash = await hashPassword(String(password));

    await db.insert(users).values({
      id: userId,
      email: cleanEmail,
      name: cleanCompanyName || cleanEmail.split("@")[0],
      passwordHash,
    });

    // Check if invited to any existing organization(s)
    const pendingInvites = await db.query.organizationInvites.findMany({
      where: eq(organizationInvites.email, cleanEmail),
    });

    const emailPlaceholderMembers = await db.query.organizationMembers.findMany({
      where: eq(organizationMembers.email, cleanEmail),
    });

    if (pendingInvites.length > 0 || emailPlaceholderMembers.length > 0) {
      await syncUserInvitesAndMemberships(userId, cleanEmail);
    } else if (existingUserCount === 0) {
      // If migrating from an existing default org, claim it so migrated data stays visible
      const defaultOrg = await db.query.organizations.findFirst({
        where: eq(organizations.id, DEFAULT_DEV_ORG_ID),
      });

      if (defaultOrg) {
        if (cleanCompanyName) {
          await db
            .update(organizations)
            .set({ name: cleanCompanyName, updatedAt: new Date() })
            .where(eq(organizations.id, defaultOrg.id));
        }
        await db
          .insert(organizationMembers)
          .values({
            organizationId: defaultOrg.id,
            userId,
            email: cleanEmail,
            role: "owner",
          })
          .onConflictDoNothing();
      } else {
        const newOrgId = `org-${crypto.randomBytes(6).toString("hex")}`;
        await db.insert(organizations).values({
          id: newOrgId,
          name: cleanCompanyName || cleanEmail.split("@")[0] || "My Company",
          slug: `org-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
          currency: "BRL",
          locale: "pt-BR",
        });

        await db.insert(organizationMembers).values({
          organizationId: newOrgId,
          userId,
          email: cleanEmail,
          role: "owner",
        });

        await seedDefaultOrganizationData(newOrgId);
      }
    } else {
      // Create a fresh isolated organization for this new user
      const newOrgId = `org-${crypto.randomBytes(6).toString("hex")}`;
      await db.insert(organizations).values({
        id: newOrgId,
        name: cleanCompanyName || cleanEmail.split("@")[0] || "My Company",
        slug: `org-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
        currency: "BRL",
        locale: "pt-BR",
      });

      await db.insert(organizationMembers).values({
        organizationId: newOrgId,
        userId,
        email: cleanEmail,
        role: "owner",
      });

      await seedDefaultOrganizationData(newOrgId);
    }

    await createUserSession(userId);

    return NextResponse.json({
      success: true,
      user: {
        id: userId,
        email: cleanEmail,
      },
    });
  } catch (err: any) {
    console.error("Register error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to register account." },
      { status: 500 }
    );
  }
}
