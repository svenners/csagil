import { NextRequest, NextResponse, connection } from "next/server";
import { getAuthContext, assertCanMutate } from "@/lib/auth";
import { db } from "@/db";
import { users, organizationMembers, organizationInvites } from "@/db/schema";
import { eq, and } from "drizzle-orm";
import crypto from "crypto";
import { hashPassword } from "@/lib/password";

export async function GET() {
  await connection();
  try {
    const auth = await getAuthContext();
    if (!auth) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const members = await db.query.organizationMembers.findMany({
      where: eq(organizationMembers.organizationId, auth.organizationId),
      orderBy: (table, { asc }) => [asc(table.createdAt)],
    });

    const invites = await db.query.organizationInvites.findMany({
      where: eq(organizationInvites.organizationId, auth.organizationId),
      orderBy: (table, { desc }) => [desc(table.createdAt)],
    });

    const pendingInvites = invites.filter((inv) => !inv.acceptedAt);

    return NextResponse.json({
      members,
      pendingInvites,
      currentUserId: auth.userId,
      currentRole: auth.role,
      isAccountant: auth.isAccountant,
    });
  } catch (err: any) {
    console.error("Fetch organization members error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  await connection();
  try {
    const auth = await getAuthContext();
    if (!auth) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    assertCanMutate(auth);

    const { email, role, password } = await req.json();
    if (!email || !String(email).includes("@")) {
      return NextResponse.json(
        { error: "A valid email address is required." },
        { status: 400 }
      );
    }

    if (password && String(password).length < 6) {
      return NextResponse.json(
        { error: "Initial password must be at least 6 characters." },
        { status: 400 }
      );
    }

    const targetRole = role === "accountant" ? "accountant" : "editor";
    const cleanEmail = String(email).trim().toLowerCase();

    // 1. Resolve or provision user in native PostgreSQL `users` table
    let resolvedUserId: string | null = null;
    let authNote = "";

    const existingUser = await db.query.users.findFirst({
      where: eq(users.email, cleanEmail),
    });

    if (existingUser) {
      resolvedUserId = existingUser.id;
      if (password && String(password).length >= 6) {
        const newHash = await hashPassword(String(password));
        await db
          .update(users)
          .set({ passwordHash: newHash, updatedAt: new Date() })
          .where(eq(users.id, existingUser.id));
        authNote = " Password updated! User can sign in immediately at /login.";
      } else {
        authNote = " Linked to existing account — user can sign in at /login.";
      }
    } else if (password && String(password).length >= 6) {
      const newUserId = `u-${crypto.randomUUID()}`;
      const passwordHash = await hashPassword(String(password));
      await db.insert(users).values({
        id: newUserId,
        email: cleanEmail,
        name: cleanEmail.split("@")[0],
        passwordHash,
      });
      resolvedUserId = newUserId;
      authNote = " Account & password created! User can sign in immediately at /login.";
    } else {
      authNote = " Invite saved! Ask the user to register with this email at /login to set their password.";
    }

    // 2. Check if email is already listed in this organization
    const existingMember = await db.query.organizationMembers.findFirst({
      where: and(
        eq(organizationMembers.organizationId, auth.organizationId),
        eq(organizationMembers.email, cleanEmail)
      ),
    });

    if (existingMember) {
      const nextUserId = resolvedUserId || existingMember.userId;

      if (nextUserId !== existingMember.userId) {
        // Replace placeholder membership with real user ID
        await db
          .insert(organizationMembers)
          .values({
            organizationId: auth.organizationId,
            userId: nextUserId,
            email: cleanEmail,
            role: targetRole,
          })
          .onConflictDoNothing();

        await db
          .delete(organizationMembers)
          .where(
            and(
              eq(organizationMembers.organizationId, auth.organizationId),
              eq(organizationMembers.userId, existingMember.userId)
            )
          );
      } else {
        await db
          .update(organizationMembers)
          .set({ role: targetRole })
          .where(
            and(
              eq(organizationMembers.organizationId, auth.organizationId),
              eq(organizationMembers.userId, existingMember.userId)
            )
          );
      }

      return NextResponse.json({
        success: true,
        message: `Member ${cleanEmail} updated to ${targetRole}.${authNote}`,
        role: targetRole,
      });
    }

    // 3. Create an invitation record (auto-marked accepted if account already provisioned)
    const token = crypto.randomBytes(24).toString("hex");
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 30);

    const inviteId = `inv-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;

    await db
      .insert(organizationInvites)
      .values({
        id: inviteId,
        organizationId: auth.organizationId,
        email: cleanEmail,
        role: targetRole,
        token,
        expiresAt,
        acceptedAt: resolvedUserId ? new Date() : null,
      })
      .onConflictDoNothing();

    // 4. Add to organizationMembers
    const finalUserId = resolvedUserId || `usr-${crypto.randomBytes(6).toString("hex")}`;
    await db
      .insert(organizationMembers)
      .values({
        organizationId: auth.organizationId,
        userId: finalUserId,
        email: cleanEmail,
        role: targetRole,
      })
      .onConflictDoNothing();

    return NextResponse.json({
      success: true,
      message: `${targetRole === "accountant" ? "Accountant" : "User"} access granted to ${cleanEmail}.${authNote}`,
      token,
      role: targetRole,
    });
  } catch (err: any) {
    console.error("Add organization member error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  await connection();
  try {
    const auth = await getAuthContext();
    if (!auth) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    assertCanMutate(auth);

    const { userId, role } = await req.json();
    if (!userId || !["owner", "editor", "accountant"].includes(role)) {
      return NextResponse.json({ error: "Invalid userId or role" }, { status: 400 });
    }

    await db
      .update(organizationMembers)
      .set({ role })
      .where(
        and(
          eq(organizationMembers.organizationId, auth.organizationId),
          eq(organizationMembers.userId, userId)
        )
      );

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error("Update member role error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  await connection();
  try {
    const auth = await getAuthContext();
    if (!auth) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    assertCanMutate(auth);

    const { searchParams } = new URL(req.url);
    const userId = searchParams.get("userId");
    const inviteId = searchParams.get("inviteId");

    if (userId) {
      // Prevent deleting self if owner
      if (userId === auth.userId) {
        return NextResponse.json(
          { error: "Cannot delete your own active owner account." },
          { status: 400 }
        );
      }

      await db
        .delete(organizationMembers)
        .where(
          and(
            eq(organizationMembers.organizationId, auth.organizationId),
            eq(organizationMembers.userId, userId)
          )
        );
    } else if (inviteId) {
      await db
        .delete(organizationInvites)
        .where(
          and(
            eq(organizationInvites.organizationId, auth.organizationId),
            eq(organizationInvites.id, inviteId)
          )
        );
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error("Delete member error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
