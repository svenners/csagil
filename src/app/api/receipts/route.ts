import { NextRequest, NextResponse, connection } from "next/server";
import { getAuthContext, assertCanMutate } from "@/lib/auth";
import { db } from "@/db";
import {
  transactions,
  categories,
  receiptFiles,
  receiptMatchReviews,
  auditLogs,
} from "@/db/schema";
import { eq, and, desc, ilike, sql, isNotNull } from "drizzle-orm";

export async function GET(req: NextRequest) {
  await connection();
  try {
    const auth = await getAuthContext();
    if (!auth) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const mode = searchParams.get("mode") || "summary";

    if (mode === "catalog") {
      const q = (searchParams.get("q") || "").trim();
      const txDate = searchParams.get("txDate") || "";
      const amountCentsParam = searchParams.get("amountCents");
      const targetAbsCents = amountCentsParam ? Math.abs(parseInt(amountCentsParam, 10)) : null;

      const conditions = [eq(receiptFiles.organizationId, auth.organizationId)];
      if (q) {
        conditions.push(ilike(receiptFiles.fileName, `%${q}%`));
      }

      const files = await db
        .select()
        .from(receiptFiles)
        .where(and(...conditions))
        .orderBy(desc(receiptFiles.docDate), desc(receiptFiles.modifiedTime))
        .limit(q ? 100 : 250);

      // Rank results by proximity to txDate & targetAbsCents when provided
      const txMs = txDate ? Date.parse(txDate) : Number.NaN;
      const ranked = files.map((f) => {
        let relevance = 0;
        let dayOffset: number | null = null;
        if (!Number.isNaN(txMs) && f.docDate) {
          const docMs = Date.parse(f.docDate);
          if (!Number.isNaN(docMs)) {
            dayOffset = Math.round((docMs - txMs) / (1000 * 60 * 60 * 24));
            const diffDays = Math.abs(dayOffset);
            if (diffDays <= 90) {
              relevance += Math.max(5, 60 - Math.floor(diffDays / 2));
            }
          }
        }
        if (targetAbsCents && f.extractedAmountCents !== null && f.extractedAmountCents !== undefined) {
          const diff = Math.abs(Number(f.extractedAmountCents) - targetAbsCents);
          if (diff <= 1) relevance += 120;
          else if (diff / targetAbsCents <= 0.12) relevance += 50;
        }
        return {
          driveFileId: f.driveFileId,
          fileName: f.fileName,
          driveUrl: f.driveUrl,
          folderName: f.folderName,
          docDate: f.docDate,
          extractedAmountCents: f.extractedAmountCents !== null ? Number(f.extractedAmountCents) : null,
          dayOffset,
          relevance,
        };
      });

      if (!Number.isNaN(txMs) || targetAbsCents) {
        ranked.sort((a, b) => {
          if (b.relevance !== a.relevance) return b.relevance - a.relevance;
          return (b.docDate || "").localeCompare(a.docDate || "");
        });
      }

      return NextResponse.json({
        success: true,
        files: ranked.slice(0, 60),
        totalMatched: ranked.length,
      });
    }

    // Default summary mode: stats + pending uncertain review items
    const [linkedStats] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(transactions)
      .where(
        and(
          eq(transactions.organizationId, auth.organizationId),
          isNotNull(transactions.googleDriveUrl)
        )
      );

    const [catalogStats] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(receiptFiles)
      .where(eq(receiptFiles.organizationId, auth.organizationId));

    const pendingReviews = await db
      .select({
        reviewId: receiptMatchReviews.id,
        transactionId: receiptMatchReviews.transactionId,
        status: receiptMatchReviews.status,
        reason: receiptMatchReviews.reason,
        candidates: receiptMatchReviews.candidatesJson,
        updatedAt: receiptMatchReviews.updatedAt,
        txDate: transactions.txDate,
        merchant: transactions.merchant,
        description: transactions.description,
        amountCents: transactions.amountCents,
        type: transactions.type,
        accountName: transactions.accountName,
        categoryName: categories.name,
        currentReceiptUrl: transactions.googleDriveUrl,
        currentReceiptFileName: transactions.googleDriveFileName,
      })
      .from(receiptMatchReviews)
      .innerJoin(transactions, eq(receiptMatchReviews.transactionId, transactions.id))
      .leftJoin(categories, eq(transactions.categoryId, categories.id))
      .where(
        and(
          eq(receiptMatchReviews.organizationId, auth.organizationId),
          eq(receiptMatchReviews.status, "pending")
        )
      )
      .orderBy(desc(transactions.txDate));

    return NextResponse.json({
      success: true,
      stats: {
        linkedCount: linkedStats?.count || 0,
        pendingReviewCount: pendingReviews.length,
        catalogCount: catalogStats?.count || 0,
      },
      pendingReviews,
    });
  } catch (error: any) {
    console.error("Receipts GET error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to fetch receipt data" },
      { status: 500 }
    );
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
    const { action, transactionId, driveFileId, fileName, driveUrl } = body;

    if (!transactionId) {
      return NextResponse.json({ error: "transactionId is required" }, { status: 400 });
    }

    const existingTx = await db.query.transactions.findFirst({
      where: and(
        eq(transactions.id, transactionId),
        eq(transactions.organizationId, auth.organizationId)
      ),
    });

    if (!existingTx) {
      return NextResponse.json({ error: "Transaction not found" }, { status: 404 });
    }

    if (action === "assign") {
      if (!driveFileId || !fileName) {
        return NextResponse.json(
          { error: "driveFileId and fileName are required to assign a receipt" },
          { status: 400 }
        );
      }
      const resolvedUrl =
        driveUrl || `https://drive.google.com/file/d/${driveFileId}/view`;

      await db
        .update(transactions)
        .set({
          googleDriveFileId: driveFileId,
          googleDriveFileName: fileName,
          googleDriveUrl: resolvedUrl,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(transactions.id, transactionId),
            eq(transactions.organizationId, auth.organizationId)
          )
        );

      await db
        .update(receiptMatchReviews)
        .set({
          status: "resolved",
          resolvedDriveFileId: driveFileId,
          resolvedBy: auth.email,
          resolvedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(receiptMatchReviews.organizationId, auth.organizationId),
            eq(receiptMatchReviews.transactionId, transactionId)
          )
        );

      await db.insert(auditLogs).values({
        id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        organizationId: auth.organizationId,
        actorId: auth.userId,
        actorEmail: auth.email,
        action: "update",
        entityType: "transaction",
        entityId: transactionId,
        diffJson: { linkedReceipt: fileName, driveFileId },
      });

      return NextResponse.json({ success: true, action: "assigned" });
    }

    if (action === "dismiss") {
      await db
        .update(receiptMatchReviews)
        .set({
          status: "dismissed",
          resolvedDriveFileId: null,
          resolvedBy: auth.email,
          resolvedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(receiptMatchReviews.organizationId, auth.organizationId),
            eq(receiptMatchReviews.transactionId, transactionId)
          )
        );

      return NextResponse.json({ success: true, action: "dismissed" });
    }

    if (action === "unlink") {
      await db
        .update(transactions)
        .set({
          googleDriveFileId: null,
          googleDriveFileName: null,
          googleDriveUrl: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(transactions.id, transactionId),
            eq(transactions.organizationId, auth.organizationId)
          )
        );

      return NextResponse.json({ success: true, action: "unlinked" });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (error: any) {
    console.error("Receipts POST error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to update receipt assignment" },
      { status: error.message?.includes("FORBIDDEN") ? 403 : 500 }
    );
  }
}
