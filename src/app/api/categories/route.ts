import { NextRequest, NextResponse, connection } from "next/server";
import { getAuthContext, assertCanMutate } from "@/lib/auth";
import { db } from "@/db";
import { categories, categoryRules, transactions } from "@/db/schema";
import { eq, and, ilike, ne, sql } from "drizzle-orm";
import { findMatchingCategoryRule } from "@/lib/categoryRulesEngine";

export async function GET() {
  await connection();
  try {
    const auth = await getAuthContext();
    if (!auth) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgCategories = await db.query.categories.findMany({
      where: eq(categories.organizationId, auth.organizationId),
      orderBy: (c, { asc }) => [asc(c.name)],
    });

    const orgRules = await db.query.categoryRules.findMany({
      where: eq(categoryRules.organizationId, auth.organizationId),
      orderBy: (r, { asc }) => [asc(r.priority)],
    });

    const txCounts = await db
      .select({
        categoryId: transactions.categoryId,
        count: sql<number>`count(*)::int`,
      })
      .from(transactions)
      .where(eq(transactions.organizationId, auth.organizationId))
      .groupBy(transactions.categoryId);

    const countByCatId = new Map<string, number>();
    let uncategorizedCount = 0;
    for (const row of txCounts) {
      if (row.categoryId) {
        countByCatId.set(row.categoryId, Number(row.count) || 0);
      } else {
        uncategorizedCount = Number(row.count) || 0;
      }
    }

    const enrichedCategories = orgCategories.map((cat) => ({
      ...cat,
      transactionCount: countByCatId.get(cat.id) ?? 0,
    }));

    return NextResponse.json({
      success: true,
      categories: enrichedCategories,
      rules: orgRules,
      uncategorizedCount,
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || "Failed to fetch categories" }, { status: 500 });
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

    const body = await req.json();
    const { action } = body;

    // Action 1: Create Category
    if (action === "create_category") {
      const { name, icon = "folder", color = "#4a7c59", bgColor = "#e8ead1", textColor = "#2f5c40", monthlyBudgetCents = 0, description } = body;
      const trimmedName = String(name || "").trim();
      if (!trimmedName) {
        return NextResponse.json({ error: "Category name is required." }, { status: 400 });
      }

      const duplicate = await db.query.categories.findFirst({
        where: and(
          eq(categories.organizationId, auth.organizationId),
          ilike(categories.name, trimmedName)
        ),
      });
      if (duplicate) {
        return NextResponse.json(
          {
            error: `Category "${duplicate.name}" already exists. Click the Edit icon on "${duplicate.name}" to change its color or budget, or choose a different name.`,
          },
          { status: 409 }
        );
      }

      const catId = `cat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      await db.insert(categories).values({
        id: catId,
        organizationId: auth.organizationId,
        name: trimmedName,
        icon,
        color,
        bgColor,
        textColor,
        monthlyBudgetCents: Number.isFinite(Number(monthlyBudgetCents)) ? Math.round(Number(monthlyBudgetCents)) : 0,
        description,
      });
      return NextResponse.json({ success: true, id: catId });
    }

    // Action 1b: Update Existing Category
    if (action === "update_category") {
      const { id, name, color, bgColor, textColor, monthlyBudgetCents, description } = body;
      const trimmedName = String(name || "").trim();
      if (!id || !trimmedName) {
        return NextResponse.json({ error: "Category ID and name are required." }, { status: 400 });
      }

      const duplicate = await db.query.categories.findFirst({
        where: and(
          eq(categories.organizationId, auth.organizationId),
          ilike(categories.name, trimmedName),
          ne(categories.id, id)
        ),
      });
      if (duplicate) {
        return NextResponse.json(
          { error: `Another category named "${duplicate.name}" already exists.` },
          { status: 409 }
        );
      }

      await db
        .update(categories)
        .set({
          name: trimmedName,
          ...(color ? { color } : {}),
          ...(bgColor ? { bgColor } : {}),
          ...(textColor ? { textColor } : {}),
          ...(monthlyBudgetCents !== undefined
            ? { monthlyBudgetCents: Number.isFinite(Number(monthlyBudgetCents)) ? Math.round(Number(monthlyBudgetCents)) : 0 }
            : {}),
          ...(description !== undefined ? { description } : {}),
        })
        .where(and(eq(categories.id, id), eq(categories.organizationId, auth.organizationId)));

      return NextResponse.json({ success: true, id });
    }

    // Action 2: Create Category Rule
    if (action === "create_rule") {
      const { keyword, matchType = "contains", matchField = "all", targetCategoryId, applyToExisting = false } = body;
      const ruleId = `rule-${Date.now()}`;

      await db.insert(categoryRules).values({
        id: ruleId,
        organizationId: auth.organizationId,
        keyword: keyword.trim(),
        matchType,
        matchField,
        targetCategoryId,
      });

      let updatedCount = 0;
      if (applyToExisting) {
        // Fetch all uncategorized or matching transactions
        const allTx = await db.query.transactions.findMany({
          where: eq(transactions.organizationId, auth.organizationId),
        });

        const activeRules = await db.query.categoryRules.findMany({
          where: eq(categoryRules.organizationId, auth.organizationId),
        });

        for (const tx of allTx) {
          const matchedId = findMatchingCategoryRule(
            tx.merchant,
            tx.description,
            activeRules.map((r) => ({
              id: r.id,
              keyword: r.keyword,
              matchType: r.matchType,
              matchField: r.matchField,
              targetCategoryId: r.targetCategoryId,
            })),
            tx.googleDriveFileName || ""
          );

          if (matchedId && matchedId !== tx.categoryId) {
            await db
              .update(transactions)
              .set({ categoryId: matchedId, updatedAt: new Date() })
              .where(eq(transactions.id, tx.id));
            updatedCount++;
          }
        }
      }

      return NextResponse.json({ success: true, id: ruleId, updatedCount });
    }

    // Action 3: Batch Apply All Active Rules
    if (action === "apply_rules_to_ledger") {
      const allTx = await db.query.transactions.findMany({
        where: eq(transactions.organizationId, auth.organizationId),
      });

      const activeRules = await db.query.categoryRules.findMany({
        where: eq(categoryRules.organizationId, auth.organizationId),
      });

      let updatedCount = 0;
      for (const tx of allTx) {
        const matchedId = findMatchingCategoryRule(
          tx.merchant,
          tx.description,
          activeRules.map((r) => ({
            id: r.id,
            keyword: r.keyword,
            matchType: r.matchType,
            matchField: r.matchField,
            targetCategoryId: r.targetCategoryId,
          })),
          tx.googleDriveFileName || ""
        );

        if (matchedId && matchedId !== tx.categoryId) {
          await db
            .update(transactions)
            .set({ categoryId: matchedId, updatedAt: new Date() })
            .where(eq(transactions.id, tx.id));
          updatedCount++;
        }
      }

      return NextResponse.json({ success: true, updatedCount });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (error: any) {
    const pgCode = error?.code || error?.cause?.code;
    if (pgCode === "23505") {
      return NextResponse.json(
        { error: "A category with this name already exists in your workspace." },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: error.message || "Failed to process category action" }, { status: 500 });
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
    const categoryId = searchParams.get("categoryId");
    const ruleId = searchParams.get("ruleId");

    if (categoryId) {
      // Deleting category cascades rules via FK target_category_id ON DELETE CASCADE
      // Set any transactions with this category to null
      await db
        .update(transactions)
        .set({ categoryId: null })
        .where(and(eq(transactions.categoryId, categoryId), eq(transactions.organizationId, auth.organizationId)));

      await db
        .delete(categories)
        .where(and(eq(categories.id, categoryId), eq(categories.organizationId, auth.organizationId)));

      return NextResponse.json({ success: true });
    }

    if (ruleId) {
      await db
        .delete(categoryRules)
        .where(and(eq(categoryRules.id, ruleId), eq(categoryRules.organizationId, auth.organizationId)));
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: "No category or rule ID provided" }, { status: 400 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || "Failed to delete" }, { status: 500 });
  }
}
