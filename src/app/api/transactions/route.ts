import { NextRequest, NextResponse, connection } from "next/server";
import { getAuthContext, assertCanMutate } from "@/lib/auth";
import { db } from "@/db";
import { transactions, categories, categoryRules, periodLocks, auditLogs, statements, receiptMatchReviews } from "@/db/schema";
import { eq, and, desc, gte, lte, ilike, or, sql, isNull, isNotNull, inArray } from "drizzle-orm";
import { findMatchingCategoryRule } from "@/lib/categoryRulesEngine";

export async function GET(req: NextRequest) {
  await connection();
  try {
    const auth = await getAuthContext();
    if (!auth) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const pageSize = Math.min(100, Math.max(10, parseInt(searchParams.get("pageSize") || "25", 10)));
    const offset = (page - 1) * pageSize;

    const year = searchParams.get("year");
    const month = searchParams.get("month");
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");
    const categoryId = searchParams.get("categoryId");
    const statementId = searchParams.get("statementId");
    const receiptStatus = searchParams.get("receiptStatus"); // 'All' | 'linked' | 'missing' | 'uncertain'
    const type = searchParams.get("type"); // 'credit' | 'debit'
    const status = searchParams.get("status"); // 'Cleared' | 'Pending' | 'Flagged'
    const query = searchParams.get("q")?.trim();

    const conditions = [eq(transactions.organizationId, auth.organizationId)];

    if (year && year !== "All") {
      const y = parseInt(year, 10);
      if (month && month !== "All") {
        const m = parseInt(month, 10);
        const mStr = String(m).padStart(2, "0");
        const lastDay = new Date(y, m, 0).getDate();
        conditions.push(gte(transactions.txDate, `${y}-${mStr}-01`));
        conditions.push(lte(transactions.txDate, `${y}-${mStr}-${String(lastDay).padStart(2, "0")}`));
      } else {
        conditions.push(gte(transactions.txDate, `${y}-01-01`));
        conditions.push(lte(transactions.txDate, `${y}-12-31`));
      }
    }

    if (startDate) conditions.push(gte(transactions.txDate, startDate));
    if (endDate) conditions.push(lte(transactions.txDate, endDate));
    if (categoryId === "uncategorized") {
      conditions.push(isNull(transactions.categoryId));
    } else if (categoryId && categoryId !== "All") {
      conditions.push(eq(transactions.categoryId, categoryId));
    }
    if (statementId === "unlinked") {
      conditions.push(isNull(transactions.statementId));
    } else if (statementId && statementId !== "All") {
      conditions.push(eq(transactions.statementId, statementId));
    }
    if (receiptStatus === "linked") {
      conditions.push(isNotNull(transactions.googleDriveUrl));
    } else if (receiptStatus === "missing") {
      conditions.push(isNull(transactions.googleDriveUrl));
    } else if (receiptStatus === "uncertain") {
      conditions.push(eq(receiptMatchReviews.status, "pending"));
    }
    if (type && type !== "All") conditions.push(eq(transactions.type, type as "credit" | "debit"));
    if (status && status !== "All") conditions.push(eq(transactions.status, status as any));

    if (query) {
      const searchClauses: any[] = [
        ilike(transactions.merchant, `%${query}%`),
        ilike(transactions.description, `%${query}%`),
        ilike(transactions.notes, `%${query}%`),
        ilike(transactions.accountName, `%${query}%`),
        ilike(transactions.googleDriveFileName, `%${query}%`),
        ilike(statements.fileName, `%${query}%`),
        ilike(categories.name, `%${query}%`),
        sql`${transactions.txDate}::text ILIKE ${`%${query}%`}`,
      ];

      // Also support searching by monetary amount (e.g. "2189.63", "2189,63", "2.189,63", "2189-63")
      const cleanedNum = query
        .replace(/^r\$\s*/i, "")
        .replace(/\s+/g, "")
        .replace(/^-/, "");
      let parsedCents: number | null = null;
      if (/^\d{1,3}(\.\d{3})*,\d{1,2}$/.test(cleanedNum)) {
        const normalized = cleanedNum.replace(/\./g, "").replace(",", ".");
        parsedCents = Math.round(parseFloat(normalized) * 100);
      } else if (/^\d+[.,-]\d{1,2}$/.test(cleanedNum)) {
        const normalized = cleanedNum.replace(/[,-]/g, ".");
        parsedCents = Math.round(parseFloat(normalized) * 100);
      } else if (/^\d{1,7}$/.test(cleanedNum)) {
        parsedCents = parseInt(cleanedNum, 10) * 100;
      }
      if (parsedCents !== null && Number.isFinite(parsedCents) && parsedCents > 0) {
        searchClauses.push(sql`abs(${transactions.amountCents}) = ${parsedCents}`);
      }

      conditions.push(or(...searchClauses)!);
    }

    const whereClause = and(...conditions);

    // Count total items (with same joins so statement/category/receipt filters & search work identically)
    const [countResult] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(transactions)
      .leftJoin(categories, eq(transactions.categoryId, categories.id))
      .leftJoin(statements, eq(transactions.statementId, statements.id))
      .leftJoin(
        receiptMatchReviews,
        and(
          eq(receiptMatchReviews.transactionId, transactions.id),
          eq(receiptMatchReviews.organizationId, auth.organizationId)
        )
      )
      .where(whereClause);

    const totalCount = countResult?.count || 0;
    const totalPages = Math.ceil(totalCount / pageSize) || 1;

    // Fetch paginated transactions with category name, linked statement & receipt review status
    const rows = await db
      .select({
        id: transactions.id,
        txDate: transactions.txDate,
        merchant: transactions.merchant,
        description: transactions.description,
        amountCents: transactions.amountCents,
        type: transactions.type,
        status: transactions.status,
        accountName: transactions.accountName,
        notes: transactions.notes,
        googleDriveUrl: transactions.googleDriveUrl,
        googleDriveFileName: transactions.googleDriveFileName,
        googleDriveFileId: transactions.googleDriveFileId,
        receiptReviewStatus: receiptMatchReviews.status,
        receiptReviewReason: receiptMatchReviews.reason,
        receiptReviewCandidatesCount: sql<number>`coalesce(jsonb_array_length(${receiptMatchReviews.candidatesJson}), 0)::int`,
        linkedInvoiceId: transactions.linkedInvoiceId,
        statementId: transactions.statementId,
        statementFileName: statements.fileName,
        statementFileType: statements.fileType,
        statementSource: statements.source,
        statementHasArchive: sql<boolean>`(${statements.fileContentBase64} IS NOT NULL)`,
        categoryId: transactions.categoryId,
        categoryName: categories.name,
        categoryColor: categories.color,
        categoryBgColor: categories.bgColor,
        categoryTextColor: categories.textColor,
      })
      .from(transactions)
      .leftJoin(categories, eq(transactions.categoryId, categories.id))
      .leftJoin(statements, eq(transactions.statementId, statements.id))
      .leftJoin(
        receiptMatchReviews,
        and(
          eq(receiptMatchReviews.transactionId, transactions.id),
          eq(receiptMatchReviews.organizationId, auth.organizationId)
        )
      )
      .where(whereClause)
      .orderBy(desc(transactions.txDate), desc(transactions.createdAt))
      .limit(pageSize)
      .offset(offset);

    return NextResponse.json({
      success: true,
      data: rows,
      pagination: {
        page,
        pageSize,
        totalCount,
        totalPages,
      },
      isAccountant: auth.isAccountant,
    });
  } catch (error: any) {
    console.error("Transactions GET error:", error);
    return NextResponse.json({ error: error.message || "Failed to fetch transactions" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await getAuthContext();
    if (!auth) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    assertCanMutate(auth);

    const body = await req.json();
    const {
      txDate,
      merchant,
      description,
      amountCents,
      type,
      status = "Cleared",
      accountName = "Conta Corrente",
      categoryId,
      notes,
      googleDriveUrl,
      googleDriveFileName,
    } = body;

    if (!txDate || !merchant || amountCents === undefined) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    // Check if month is locked
    const [y, m] = txDate.split("-").map(Number);
    const lock = await db.query.periodLocks.findFirst({
      where: and(
        eq(periodLocks.organizationId, auth.organizationId),
        eq(periodLocks.year, y),
        eq(periodLocks.month, m)
      ),
    });

    if (lock) {
      return NextResponse.json(
        { error: `MONTH_LOCKED: The period ${m}/${y} is locked by ${lock.lockedBy}. Modifying entries is forbidden.` },
        { status: 403 }
      );
    }

    const txId = `tx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let finalCategoryId = categoryId || null;
    if (!finalCategoryId) {
      const activeRules = await db.query.categoryRules.findMany({
        where: eq(categoryRules.organizationId, auth.organizationId),
        orderBy: (r, { asc }) => [asc(r.priority)],
      });
      const matched = findMatchingCategoryRule(
        merchant,
        description || merchant,
        activeRules.map((r) => ({
          id: r.id,
          keyword: r.keyword,
          matchType: r.matchType,
          matchField: r.matchField,
          targetCategoryId: r.targetCategoryId,
        })),
        googleDriveFileName || ""
      );
      if (matched) {
        finalCategoryId = matched;
      }
    }

    const finalAmount = type === "credit" ? Math.abs(amountCents) : -Math.abs(amountCents);

    await db.insert(transactions).values({
      id: txId,
      organizationId: auth.organizationId,
      txDate,
      merchant: merchant.trim(),
      description: (description || merchant).trim(),
      amountCents: finalAmount,
      type: type || (finalAmount >= 0 ? "credit" : "debit"),
      status,
      accountName,
      categoryId: finalCategoryId,
      notes,
      googleDriveUrl,
      googleDriveFileName,
      createdBy: auth.email,
    });

    await db.insert(auditLogs).values({
      id: `audit-${Date.now()}`,
      organizationId: auth.organizationId,
      actorId: auth.userId,
      actorEmail: auth.email,
      action: "create",
      entityType: "transaction",
      entityId: txId,
      diffJson: { merchant, amountCents: finalAmount, txDate },
    });

    return NextResponse.json({ success: true, id: txId });
  } catch (error: any) {
    console.error("Transactions POST error:", error);
    return NextResponse.json({ error: error.message || "Failed to create transaction" }, { status: error.message?.includes("FORBIDDEN") ? 403 : 500 });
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

    const body = await req.json();

    // Bulk Mass Edit path: { ids: string[], ...fields }
    if (Array.isArray(body.ids)) {
      const ids: string[] = Array.from(
        new Set(body.ids.map((v: any) => String(v || "").trim()).filter(Boolean))
      );
      if (ids.length === 0) {
        return NextResponse.json({ error: "Select at least one transaction to update." }, { status: 400 });
      }

      const {
        categoryId,
        status,
        type,
        accountName,
        merchant,
        notes,
        notesMode, // "replace" | "append" | "clear"
      } = body;

      const hasAnyChange =
        categoryId !== undefined ||
        status !== undefined ||
        type !== undefined ||
        (accountName !== undefined && String(accountName).trim() !== "") ||
        (merchant !== undefined && String(merchant).trim() !== "") ||
        notesMode === "clear" ||
        notesMode === "replace" ||
        notesMode === "append";

      if (!hasAnyChange) {
        return NextResponse.json(
          { error: "Choose at least one field to update in bulk." },
          { status: 400 }
        );
      }

      const targetRows = await db
        .select()
        .from(transactions)
        .where(
          and(
            eq(transactions.organizationId, auth.organizationId),
            inArray(transactions.id, ids)
          )
        );

      if (targetRows.length === 0) {
        return NextResponse.json({ error: "No matching transactions found." }, { status: 404 });
      }

      // Check period locks for any affected month
      const locks = await db.query.periodLocks.findMany({
        where: eq(periodLocks.organizationId, auth.organizationId),
      });
      if (locks.length > 0) {
        const lockedPeriods = new Set(locks.map((l) => `${l.year}-${String(l.month).padStart(2, "0")}`));
        const lockedHit = targetRows.find((r) => lockedPeriods.has(r.txDate.slice(0, 7)));
        if (lockedHit) {
          return NextResponse.json(
            {
              error: `MONTH_LOCKED: Transaction on ${lockedHit.txDate} is inside a locked accounting period. Unlock that month before bulk editing.`,
            },
            { status: 403 }
          );
        }
      }

      const now = new Date();
      let updatedCount = 0;

      for (const row of targetRows) {
        const updates: any = { updatedAt: now };
        if (categoryId !== undefined) updates.categoryId = categoryId || null;
        if (status !== undefined && ["Cleared", "Pending", "Flagged"].includes(status)) {
          updates.status = status;
        }
        if (accountName !== undefined && String(accountName).trim()) {
          updates.accountName = String(accountName).trim();
        }
        if (merchant !== undefined && String(merchant).trim()) {
          updates.merchant = String(merchant).trim();
        }
        if (type === "credit" || type === "debit") {
          updates.type = type;
          const absAmt = Math.abs(Number(row.amountCents));
          updates.amountCents = type === "credit" ? absAmt : -absAmt;
        }
        if (notesMode === "clear") {
          updates.notes = null;
        } else if (notesMode === "replace") {
          updates.notes = String(notes || "").trim() || null;
        } else if (notesMode === "append") {
          const addition = String(notes || "").trim();
          if (addition) {
            updates.notes = row.notes ? `${row.notes} | ${addition}` : addition;
          }
        }

        await db
          .update(transactions)
          .set(updates)
          .where(
            and(
              eq(transactions.id, row.id),
              eq(transactions.organizationId, auth.organizationId)
            )
          );
        updatedCount++;
      }

      await db.insert(auditLogs).values({
        id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        organizationId: auth.organizationId,
        actorId: auth.userId,
        actorEmail: auth.email,
        action: "update",
        entityType: "transaction",
        entityId: `bulk:${updatedCount}`,
        diffJson: {
          bulkCount: updatedCount,
          categoryId,
          status,
          type,
          accountName,
          merchant,
          notesMode,
        },
      });

      return NextResponse.json({ success: true, updatedCount });
    }

    const {
      id,
      txDate,
      merchant,
      description,
      amountCents,
      type,
      accountName,
      categoryId,
      status,
      notes,
      googleDriveUrl,
      googleDriveFileName,
      googleDriveFileId,
    } = body;

    if (!id) {
      return NextResponse.json({ error: "Transaction ID is required" }, { status: 400 });
    }

    const existing = await db.query.transactions.findFirst({
      where: and(eq(transactions.id, id), eq(transactions.organizationId, auth.organizationId)),
    });

    if (!existing) {
      return NextResponse.json({ error: "Transaction not found" }, { status: 404 });
    }

    const updates: any = { updatedAt: new Date() };
    if (txDate !== undefined && txDate) updates.txDate = txDate;
    if (merchant !== undefined && merchant.trim()) updates.merchant = merchant.trim();
    if (description !== undefined) updates.description = description.trim() || existing.merchant;
    if (accountName !== undefined && accountName.trim()) updates.accountName = accountName.trim();
    if (type !== undefined && (type === "credit" || type === "debit")) updates.type = type;
    if (amountCents !== undefined && !isNaN(Number(amountCents))) {
      const effectiveType = updates.type || existing.type;
      const absAmt = Math.abs(Math.round(Number(amountCents)));
      updates.amountCents = effectiveType === "credit" ? absAmt : -absAmt;
    } else if (updates.type && updates.type !== existing.type) {
      const absAmt = Math.abs(Number(existing.amountCents));
      updates.amountCents = updates.type === "credit" ? absAmt : -absAmt;
    }
    if (categoryId !== undefined) updates.categoryId = categoryId || null;
    if (status !== undefined) updates.status = status;
    if (notes !== undefined) updates.notes = notes;
    if (googleDriveUrl !== undefined) updates.googleDriveUrl = googleDriveUrl;
    if (googleDriveFileName !== undefined) updates.googleDriveFileName = googleDriveFileName;
    if (googleDriveFileId !== undefined) updates.googleDriveFileId = googleDriveFileId;

    await db
      .update(transactions)
      .set(updates)
      .where(and(eq(transactions.id, id), eq(transactions.organizationId, auth.organizationId)));

    return NextResponse.json({ success: true });
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || "Failed to update transaction" },
      { status: error.message?.includes("FORBIDDEN") ? 403 : 500 }
    );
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
    const id = searchParams.get("id");
    const idsParam = searchParams.get("ids");

    if (id) {
      await db
        .delete(transactions)
        .where(and(eq(transactions.id, id), eq(transactions.organizationId, auth.organizationId)));
      return NextResponse.json({ success: true, deleted: 1 });
    }

    if (idsParam) {
      const ids = idsParam.split(",").map((s) => s.trim()).filter(Boolean);
      for (const singleId of ids) {
        await db
          .delete(transactions)
          .where(and(eq(transactions.id, singleId), eq(transactions.organizationId, auth.organizationId)));
      }
      return NextResponse.json({ success: true, deleted: ids.length });
    }

    return NextResponse.json({ error: "No transaction ID(s) provided" }, { status: 400 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || "Failed to delete transaction" }, { status: 500 });
  }
}
