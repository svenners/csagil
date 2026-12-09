import { NextRequest, NextResponse, connection } from "next/server";
import { getAuthContext, assertCanMutate } from "@/lib/auth";
import { db } from "@/db";
import { categories, categoryRules, transactions } from "@/db/schema";
import { eq, and, ilike, ne, sql, desc } from "drizzle-orm";
import { findMatchingCategoryRule, evaluateSingleCategoryRule, type CategoryRuleItem } from "@/lib/categoryRulesEngine";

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

    // Action 2b: Update Existing Category Rule
    if (action === "update_rule") {
      const {
        id,
        keyword,
        matchType = "contains",
        matchField = "all",
        targetCategoryId,
        applyToExisting = false,
      } = body;

      const trimmedKeyword = String(keyword || "").trim();
      if (!id || !trimmedKeyword || !targetCategoryId) {
        return NextResponse.json(
          { error: "Rule ID, keyword, and target category are required." },
          { status: 400 }
        );
      }

      const existingRule = await db.query.categoryRules.findFirst({
        where: and(
          eq(categoryRules.id, id),
          eq(categoryRules.organizationId, auth.organizationId)
        ),
      });
      if (!existingRule) {
        return NextResponse.json({ error: "Rule not found" }, { status: 404 });
      }

      const normalizedMatchType: "contains" | "exact" | "starts_with" =
        matchType === "exact" || matchType === "starts_with" ? matchType : "contains";
      const normalizedMatchField: "all" | "merchant" | "description" | "filename" =
        matchField === "merchant" || matchField === "description" || matchField === "filename"
          ? matchField
          : "all";

      await db
        .update(categoryRules)
        .set({
          keyword: trimmedKeyword,
          matchType: normalizedMatchType,
          matchField: normalizedMatchField,
          targetCategoryId,
        })
        .where(
          and(
            eq(categoryRules.id, id),
            eq(categoryRules.organizationId, auth.organizationId)
          )
        );

      let updatedCount = 0;
      if (applyToExisting) {
        const allTx = await db.query.transactions.findMany({
          where: eq(transactions.organizationId, auth.organizationId),
        });
        const updatedRuleObj: CategoryRuleItem = {
          id,
          keyword: trimmedKeyword,
          matchType: normalizedMatchType,
          matchField: normalizedMatchField,
          targetCategoryId,
        };
        for (const tx of allTx) {
          const match = evaluateSingleCategoryRule(
            updatedRuleObj,
            tx.merchant,
            tx.description,
            tx.googleDriveFileName || ""
          );
          if (match.matched && tx.categoryId !== targetCategoryId) {
            await db
              .update(transactions)
              .set({ categoryId: targetCategoryId, updatedAt: new Date() })
              .where(
                and(
                  eq(transactions.id, tx.id),
                  eq(transactions.organizationId, auth.organizationId)
                )
              );
            updatedCount++;
          }
        }
      }

      return NextResponse.json({ success: true, id, updatedCount });
    }

    // Action 2c: Preview an Individual Rule (identify transactions & overlapping rules before applying)
    if (action === "preview_rule") {
      const { ruleId, keyword, matchType, matchField, targetCategoryId } = body;

      let ruleToEval: CategoryRuleItem | null = null;
      if (ruleId) {
        const dbRule = await db.query.categoryRules.findFirst({
          where: and(
            eq(categoryRules.id, ruleId),
            eq(categoryRules.organizationId, auth.organizationId)
          ),
        });
        if (!dbRule) {
          return NextResponse.json({ error: "Rule not found" }, { status: 404 });
        }
        ruleToEval = {
          id: dbRule.id,
          keyword: keyword !== undefined ? String(keyword).trim() : dbRule.keyword,
          matchType:
            matchType === "exact" || matchType === "starts_with" || matchType === "contains"
              ? matchType
              : dbRule.matchType,
          matchField:
            matchField === "all" ||
            matchField === "merchant" ||
            matchField === "description" ||
            matchField === "filename"
              ? matchField
              : dbRule.matchField,
          targetCategoryId: targetCategoryId || dbRule.targetCategoryId,
        };
      } else if (keyword && targetCategoryId) {
        ruleToEval = {
          id: "preview-draft",
          keyword: String(keyword).trim(),
          matchType:
            matchType === "exact" || matchType === "starts_with" ? matchType : "contains",
          matchField:
            matchField === "merchant" || matchField === "description" || matchField === "filename"
              ? matchField
              : "all",
          targetCategoryId,
        };
      }

      if (!ruleToEval || !ruleToEval.keyword || !ruleToEval.targetCategoryId) {
        return NextResponse.json(
          { error: "Provide ruleId or keyword + targetCategoryId to preview." },
          { status: 400 }
        );
      }

      const [orgCats, allRules, allTx] = await Promise.all([
        db.query.categories.findMany({
          where: eq(categories.organizationId, auth.organizationId),
        }),
        db.query.categoryRules.findMany({
          where: eq(categoryRules.organizationId, auth.organizationId),
          orderBy: (r, { asc }) => [asc(r.priority)],
        }),
        db.query.transactions.findMany({
          where: eq(transactions.organizationId, auth.organizationId),
          orderBy: [desc(transactions.txDate)],
        }),
      ]);

      const catNameMap = new Map(orgCats.map((c) => [c.id, c.name]));
      const targetCategoryName = catNameMap.get(ruleToEval.targetCategoryId) || "Unknown";

      const otherRules: CategoryRuleItem[] = allRules
        .filter((r) => r.id !== ruleToEval!.id)
        .map((r) => ({
          id: r.id,
          keyword: r.keyword,
          matchType: r.matchType,
          matchField: r.matchField,
          targetCategoryId: r.targetCategoryId,
        }));

      let totalMatched = 0;
      let alreadyAssignedCount = 0;
      const toChange: Array<{
        id: string;
        txDate: string;
        merchant: string;
        description: string;
        amountCents: number;
        matchedField: string | null;
        currentCategoryId: string | null;
        currentCategoryName: string;
        targetCategoryId: string;
        targetCategoryName: string;
        overlappingRules: Array<{ id: string; keyword: string; targetCategoryName: string }>;
      }> = [];

      const overlappingRuleMap = new Map<
        string,
        { id: string; keyword: string; targetCategoryName: string; count: number }
      >();

      for (const tx of allTx) {
        const res = evaluateSingleCategoryRule(
          ruleToEval,
          tx.merchant,
          tx.description,
          tx.googleDriveFileName || ""
        );
        if (!res.matched) continue;
        totalMatched++;

        if (tx.categoryId === ruleToEval.targetCategoryId) {
          alreadyAssignedCount++;
          continue;
        }

        const overlappingForTx: Array<{ id: string; keyword: string; targetCategoryName: string }> = [];
        for (const other of otherRules) {
          if (
            evaluateSingleCategoryRule(
              other,
              tx.merchant,
              tx.description,
              tx.googleDriveFileName || ""
            ).matched
          ) {
            const otherCatName = catNameMap.get(other.targetCategoryId) || "Unknown";
            overlappingForTx.push({
              id: other.id,
              keyword: other.keyword,
              targetCategoryName: otherCatName,
            });
            const prev = overlappingRuleMap.get(other.id);
            if (prev) prev.count++;
            else {
              overlappingRuleMap.set(other.id, {
                id: other.id,
                keyword: other.keyword,
                targetCategoryName: otherCatName,
                count: 1,
              });
            }
          }
        }

        toChange.push({
          id: tx.id,
          txDate: tx.txDate,
          merchant: tx.merchant,
          description: tx.description,
          amountCents: Number(tx.amountCents),
          matchedField: res.matchedField,
          currentCategoryId: tx.categoryId,
          currentCategoryName: tx.categoryId
            ? catNameMap.get(tx.categoryId) || "Unknown"
            : "Unassigned",
          targetCategoryId: ruleToEval.targetCategoryId,
          targetCategoryName,
          overlappingRules: overlappingForTx,
        });
      }

      return NextResponse.json({
        success: true,
        rule: {
          ...ruleToEval,
          targetCategoryName,
        },
        totalMatched,
        alreadyAssignedCount,
        toChangeCount: toChange.length,
        toChange,
        overlappingRulesSummary: Array.from(overlappingRuleMap.values()),
      });
    }

    // Action 2d: Run / Apply an Individual Rule Against the Database
    if (action === "apply_single_rule") {
      const { ruleId, transactionIds } = body;
      if (!ruleId) {
        return NextResponse.json({ error: "ruleId is required." }, { status: 400 });
      }

      const dbRule = await db.query.categoryRules.findFirst({
        where: and(
          eq(categoryRules.id, ruleId),
          eq(categoryRules.organizationId, auth.organizationId)
        ),
      });
      if (!dbRule) {
        return NextResponse.json({ error: "Rule not found" }, { status: 404 });
      }

      const allowedTxIds =
        Array.isArray(transactionIds) && transactionIds.length > 0
          ? new Set<string>(transactionIds.map(String))
          : null;

      const allTx = await db.query.transactions.findMany({
        where: eq(transactions.organizationId, auth.organizationId),
      });

      const ruleObj: CategoryRuleItem = {
        id: dbRule.id,
        keyword: dbRule.keyword,
        matchType: dbRule.matchType,
        matchField: dbRule.matchField,
        targetCategoryId: dbRule.targetCategoryId,
      };

      let updatedCount = 0;
      for (const tx of allTx) {
        if (allowedTxIds && !allowedTxIds.has(tx.id)) continue;
        const match = evaluateSingleCategoryRule(
          ruleObj,
          tx.merchant,
          tx.description,
          tx.googleDriveFileName || ""
        );
        if (match.matched && tx.categoryId !== dbRule.targetCategoryId) {
          await db
            .update(transactions)
            .set({ categoryId: dbRule.targetCategoryId, updatedAt: new Date() })
            .where(
              and(
                eq(transactions.id, tx.id),
                eq(transactions.organizationId, auth.organizationId)
              )
            );
          updatedCount++;
        }
      }

      return NextResponse.json({ success: true, updatedCount });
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
