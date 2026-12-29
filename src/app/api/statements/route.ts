import crypto from "crypto";
import { NextRequest, NextResponse, connection } from "next/server";
import { getAuthContext, assertCanMutate } from "@/lib/auth";
import { db } from "@/db";
import { statements, transactions, categoryRules } from "@/db/schema";
import { parseStatementFileBuffer } from "@/lib/statementParser";
import { findMatchingCategoryRule } from "@/lib/categoryRulesEngine";
import {
  reconcileStatement,
  reconcileAccounts,
  normalizeAccountGroup,
  StatementRecord,
  LedgerTxForRecon,
} from "@/lib/balanceReconciler";
import { eq, and, desc, isNull, inArray } from "drizzle-orm";

const MAX_ARCHIVE_BYTES = 3 * 1024 * 1024; // 3 MB

export async function GET(req: NextRequest) {
  await connection();
  try {
    const auth = await getAuthContext();
    if (!auth) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const downloadId = searchParams.get("downloadId");
    const viewId = searchParams.get("viewId");
    const fileId = viewId || downloadId;

    // View inline (PDF in browser tab) or download original archived file
    if (fileId) {
      const stmt = await db.query.statements.findFirst({
        where: and(
          eq(statements.id, fileId),
          eq(statements.organizationId, auth.organizationId)
        ),
      });

      if (!stmt || !stmt.fileContentBase64) {
        return NextResponse.json(
          { error: "Original file archive is not available for this statement." },
          { status: 404 }
        );
      }

      const buf = Buffer.from(stmt.fileContentBase64, "base64");
      const safeName = stmt.fileName.replace(/[^\w.\-\s()]/g, "_");
      const isPdf = stmt.fileType === "PDF" || stmt.fileName.toLowerCase().endsWith(".pdf");
      const isInline = Boolean(viewId) && isPdf;

      return new NextResponse(buf, {
        status: 200,
        headers: {
          "Content-Type": isPdf ? "application/pdf" : "application/octet-stream",
          "Content-Disposition": `${isInline ? "inline" : "attachment"}; filename="${safeName}"`,
          "Content-Length": String(buf.length),
        },
      });
    }

    // Fetch statements & transactions for reconciliation
    const [stmtRows, txRows] = await Promise.all([
      db
        .select({
          id: statements.id,
          fileName: statements.fileName,
          fileType: statements.fileType,
          fileSizeBytes: statements.fileSizeBytes,
          sha256: statements.sha256,
          bankName: statements.bankName,
          accountName: statements.accountName,
          dateFrom: statements.dateFrom,
          dateTo: statements.dateTo,
          source: statements.source,
          status: statements.status,
          parsedCount: statements.parsedCount,
          importedCount: statements.importedCount,
          duplicateCount: statements.duplicateCount,
          openingBalanceCents: statements.openingBalanceCents,
          closingBalanceCents: statements.closingBalanceCents,
          uploadedAt: statements.uploadedAt,
          hasArchive: statements.fileContentBase64,
          driveFileId: statements.driveFileId,
          driveUrl: statements.driveUrl,
        })
        .from(statements)
        .where(eq(statements.organizationId, auth.organizationId))
        .orderBy(desc(statements.uploadedAt)),
      db
        .select({
          id: transactions.id,
          statementId: transactions.statementId,
          txDate: transactions.txDate,
          amountCents: transactions.amountCents,
          accountName: transactions.accountName,
        })
        .from(transactions)
        .where(eq(transactions.organizationId, auth.organizationId)),
    ]);

    const normalizedStatements: StatementRecord[] = stmtRows.map((s) => ({
      id: s.id,
      fileName: s.fileName,
      fileType: s.fileType,
      fileSizeBytes: Number(s.fileSizeBytes || 0),
      sha256: s.sha256,
      bankName: s.bankName,
      accountName: s.accountName,
      dateFrom: s.dateFrom,
      dateTo: s.dateTo,
      source: s.source,
      status: s.status,
      parsedCount: s.parsedCount,
      importedCount: s.importedCount,
      duplicateCount: s.duplicateCount,
      openingBalanceCents:
        s.openingBalanceCents !== null && s.openingBalanceCents !== undefined
          ? Number(s.openingBalanceCents)
          : null,
      closingBalanceCents:
        s.closingBalanceCents !== null && s.closingBalanceCents !== undefined
          ? Number(s.closingBalanceCents)
          : null,
      uploadedAt: s.uploadedAt instanceof Date ? s.uploadedAt.toISOString() : String(s.uploadedAt),
      hasArchive: Boolean(s.hasArchive),
      driveFileId: s.driveFileId || null,
      driveUrl: s.driveUrl || null,
    }));

    const ledgerTxs: LedgerTxForRecon[] = txRows.map((t) => ({
      id: t.id,
      statementId: t.statementId,
      txDate: String(t.txDate),
      amountCents: Number(t.amountCents || 0),
      accountName: t.accountName,
    }));

    const byStatement: Record<string, ReturnType<typeof reconcileStatement>> = {};
    for (const s of normalizedStatements) {
      byStatement[s.id] = reconcileStatement(s, ledgerTxs);
    }

    const byAccount = reconcileAccounts(normalizedStatements, ledgerTxs);
    const totalDiscrepancies = byAccount.reduce(
      (sum, a) =>
        sum +
        a.discrepantStatements.length +
        a.continuityGaps.length +
        (typeof a.discrepancyCents === "number" && Math.abs(a.discrepancyCents) > 1 ? 1 : 0),
      0
    );

    const linkedTransactions = ledgerTxs.filter((t) => Boolean(t.statementId)).length;
    const unlinkedTransactions = ledgerTxs.length - linkedTransactions;

    return NextResponse.json({
      statements: normalizedStatements,
      reconciliation: {
        byStatement,
        byAccount,
        totalDiscrepancies,
      },
      ledgerStats: {
        totalTransactions: ledgerTxs.length,
        linkedTransactions,
        unlinkedTransactions,
      },
    });
  } catch (error: any) {
    console.error("GET /api/statements error:", error);
    return NextResponse.json({ error: error.message || "Failed to load statements" }, { status: 500 });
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

    const contentType = req.headers.get("content-type") || "";

    // Handle JSON action (e.g. sync_legacy)
    if (contentType.includes("application/json")) {
      const body = await req.json();
      if (body.action === "sync_legacy") {
        const unlinked = await db
          .select({
            id: transactions.id,
            txDate: transactions.txDate,
            accountName: transactions.accountName,
          })
          .from(transactions)
          .where(
            and(
              eq(transactions.organizationId, auth.organizationId),
              isNull(transactions.statementId)
            )
          );

        if (unlinked.length === 0) {
          return NextResponse.json({
            success: true,
            createdStatements: 0,
            linkedTransactions: 0,
            message: "All transactions are already linked to tracked statements.",
          });
        }

        // Group unlinked transactions by YYYY-MM + normalized account
        const groups = new Map<
          string,
          { ym: string; accountName: string; txIds: string[]; dates: string[] }
        >();

        for (const tx of unlinked) {
          const dateStr = String(tx.txDate);
          const ym = dateStr.slice(0, 7); // YYYY-MM
          const normAcct = normalizeAccountGroup(tx.accountName);
          const key = `${ym}::${normAcct}`;
          const existing = groups.get(key);
          if (existing) {
            existing.txIds.push(tx.id);
            existing.dates.push(dateStr);
          } else {
            groups.set(key, {
              ym,
              accountName: normAcct,
              txIds: [tx.id],
              dates: [dateStr],
            });
          }
        }

        let createdCount = 0;
        let linkedCount = 0;

        for (const group of Array.from(groups.values()).sort((a, b) =>
          a.ym.localeCompare(b.ym)
        )) {
          group.dates.sort();
          const dateFrom = group.dates[0];
          const dateTo = group.dates[group.dates.length - 1];
          const stmtId = `stmt-legacy-${group.ym}-${crypto.randomBytes(4).toString("hex")}`;
          const fileName = `Synced Ledger — ${group.ym} (${group.accountName})`;
          const fingerprint = crypto
            .createHash("sha256")
            .update(`legacy:${auth.organizationId}:${group.ym}:${group.accountName}:${group.txIds.length}`)
            .digest("hex");

          await db.insert(statements).values({
            id: stmtId,
            organizationId: auth.organizationId,
            fileName,
            fileType: "LEGACY",
            fileSizeBytes: 0,
            sha256: fingerprint,
            bankName: group.accountName.toLowerCase().includes("caixa")
              ? "Caixa Econômica Federal"
              : "Legacy Import",
            dateFrom,
            dateTo,
            source: "Legacy Sync",
            status: "Synced",
            parsedCount: group.txIds.length,
            importedCount: group.txIds.length,
            duplicateCount: 0,
            accountName: group.accountName,
          });

          await db
            .update(transactions)
            .set({ statementId: stmtId })
            .where(
              and(
                eq(transactions.organizationId, auth.organizationId),
                inArray(transactions.id, group.txIds)
              )
            );

          createdCount++;
          linkedCount += group.txIds.length;
        }

        return NextResponse.json({
          success: true,
          createdStatements: createdCount,
          linkedTransactions: linkedCount,
          message: `Synced ${linkedCount} previously loaded transactions into ${createdCount} tracked monthly statement records.`,
        });
      }

      return NextResponse.json({ error: "Invalid JSON action" }, { status: 400 });
    }

    // Handle FormData actions ('parse' | 'confirm_import')
    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    const action = formData.get("action") as string;

    // ACTION 1: Parse uploaded file, fingerprint SHA-256, extract balances & run duplicate audit
    if (!action || action === "parse") {
      if (!file) {
        return NextResponse.json({ error: "No statement file provided" }, { status: 400 });
      }

      const buffer = Buffer.from(await file.arrayBuffer());
      const fileName = file.name;
      const mimeType = file.type;
      const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");

      // Check if an identical file (exact SHA-256) was already tracked
      const existingFile = await db.query.statements.findFirst({
        where: and(
          eq(statements.organizationId, auth.organizationId),
          eq(statements.sha256, sha256)
        ),
        columns: {
          id: true,
          fileName: true,
          uploadedAt: true,
          importedCount: true,
        },
      });

      const parsed = await parseStatementFileBuffer(buffer, fileName, mimeType);

      // Fetch active rules & existing transactions for duplicate/sync audit
      const [activeRules, existingTx] = await Promise.all([
        db.query.categoryRules.findMany({
          where: eq(categoryRules.organizationId, auth.organizationId),
        }),
        db.query.transactions.findMany({
          where: eq(transactions.organizationId, auth.organizationId),
        }),
      ]);

      const usedMatchedIds = new Set<string>();

      const auditItems = parsed.transactions.map((tx, idx) => {
        const matchedCategory = findMatchingCategoryRule(
          tx.merchant,
          tx.description,
          activeRules.map((r) => ({
            id: r.id,
            keyword: r.keyword,
            matchType: r.matchType,
            matchField: r.matchField,
            targetCategoryId: r.targetCategoryId,
          }))
        );

        // Check for duplicates against previously loaded transactions
        const matchedExisting = existingTx.find(
          (e) =>
            !usedMatchedIds.has(e.id) &&
            String(e.txDate) === tx.date &&
            Number(e.amountCents) === tx.amountCents &&
            (e.merchant.toLowerCase().includes(tx.merchant.toLowerCase()) ||
              tx.merchant.toLowerCase().includes(e.merchant.toLowerCase()) ||
              e.description.toLowerCase().includes(tx.description.toLowerCase()) ||
              tx.description.toLowerCase().includes(e.description.toLowerCase()))
        );

        // Secondary looser match by exact date + exact amount if description formatting differed
        const fallbackMatched =
          matchedExisting ||
          existingTx.find(
            (e) =>
              !usedMatchedIds.has(e.id) &&
              String(e.txDate) === tx.date &&
              Number(e.amountCents) === tx.amountCents
          );

        if (fallbackMatched) {
          usedMatchedIds.add(fallbackMatched.id);
        }

        const isDuplicate = !!fallbackMatched;

        return {
          id: `preview-${idx}`,
          date: tx.date,
          merchant: tx.merchant,
          description: tx.description,
          amountCents: tx.amountCents,
          type: tx.type,
          account: tx.account || parsed.account,
          suggestedCategoryId: matchedCategory || null,
          isDuplicate,
          matchedTransactionId: fallbackMatched?.id || null,
          duplicateReason: isDuplicate
            ? `Matches existing entry on ${tx.date} (${(tx.amountCents / 100).toFixed(2)})`
            : undefined,
          selected: !isDuplicate,
        };
      });

      const allDates = auditItems.map((i) => i.date).filter(Boolean).sort();
      let dateFrom = allDates.length > 0 ? allDates[0] : null;
      let dateTo = allDates.length > 0 ? allDates[allDates.length - 1] : null;
      if (!dateFrom && !dateTo) {
        const ymMatch = fileName.match(/(20\d{2})[-_]?(0[1-9]|1[0-2])/);
        if (ymMatch) {
          const y = parseInt(ymMatch[1], 10);
          const m = parseInt(ymMatch[2], 10);
          const lastDay = new Date(y, m, 0).getDate();
          dateFrom = `${y}-${String(m).padStart(2, "0")}-01`;
          dateTo = `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
        }
      }

      return NextResponse.json({
        success: true,
        fileName,
        fileSizeBytes: file.size,
        fileType: fileName.split(".").pop()?.toUpperCase() || "CSV",
        sha256,
        existingFileMatch: existingFile
          ? {
              id: existingFile.id,
              fileName: existingFile.fileName,
              uploadedAt: existingFile.uploadedAt,
              importedCount: existingFile.importedCount,
            }
          : null,
        bankName: parsed.bankName,
        account: normalizeAccountGroup(parsed.account || parsed.bankName),
        dateFrom,
        dateTo,
        openingBalanceCents: parsed.openingBalanceCents ?? null,
        closingBalanceCents: parsed.closingBalanceCents ?? null,
        isScannedPdf: Boolean(parsed.isScannedPdf),
        items: auditItems,
        totalParsed: auditItems.length,
        duplicateCount: auditItems.filter((i) => i.isDuplicate).length,
      });
    }

    // ACTION 2: Confirm import and/or sync matched previously-loaded transactions
    if (action === "confirm_import") {
      const itemsJson = formData.get("items") as string;
      const linkedTxIdsJson = (formData.get("linkedTransactionIds") as string) || "[]";
      const fileName = (formData.get("fileName") as string) || "Bank_Statement";
      const fileSizeBytes = parseInt((formData.get("fileSizeBytes") as string) || "0", 10);
      const fileType = ((formData.get("fileType") as string) || "CSV").toUpperCase() as any;
      const bankName = (formData.get("bankName") as string) || null;
      const accountName = normalizeAccountGroup(
        (formData.get("accountName") as string) || bankName || "Conta Corrente"
      );
      const sha256 = (formData.get("sha256") as string) || null;
      const dateFrom = (formData.get("dateFrom") as string) || null;
      const dateTo = (formData.get("dateTo") as string) || null;
      const parsedCount = parseInt((formData.get("parsedCount") as string) || "0", 10);
      const duplicateCount = parseInt((formData.get("duplicateCount") as string) || "0", 10);

      const openingRaw = formData.get("openingBalanceCents") as string | null;
      const closingRaw = formData.get("closingBalanceCents") as string | null;
      const openingBalanceCents =
        openingRaw !== null && openingRaw !== "" && !isNaN(Number(openingRaw))
          ? Math.round(Number(openingRaw))
          : null;
      const closingBalanceCents =
        closingRaw !== null && closingRaw !== "" && !isNaN(Number(closingRaw))
          ? Math.round(Number(closingRaw))
          : null;

      const itemsToImport = JSON.parse(itemsJson || "[]");
      const linkedTransactionIds: string[] = JSON.parse(linkedTxIdsJson || "[]");
      const hasFileOrDrive = Boolean((file && file.size > 0) || formData.get("driveFileId"));

      if (
        itemsToImport.length === 0 &&
        linkedTransactionIds.length === 0 &&
        !hasFileOrDrive &&
        openingBalanceCents === null &&
        closingBalanceCents === null
      ) {
        return NextResponse.json(
          { error: "Select at least one new entry to import, link matched transactions, or archive a statement file." },
          { status: 400 }
        );
      }

      // Optional archive of the original file (up to 3MB)
      let fileContentBase64: string | null = null;
      if (file && file.size > 0 && file.size <= MAX_ARCHIVE_BYTES) {
        const buf = Buffer.from(await file.arrayBuffer());
        fileContentBase64 = buf.toString("base64");
      }

      const stmtId = `stmt-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
      const isPureSync = itemsToImport.length === 0 && linkedTransactionIds.length > 0;

      const rawSource = (formData.get("source") as string) || "Manual";
      const source = rawSource === "Google Drive" ? "Google Drive" : "Manual";
      const driveFileId = (formData.get("driveFileId") as string) || null;
      const driveUrl = (formData.get("driveUrl") as string) || null;

      await db.insert(statements).values({
        id: stmtId,
        organizationId: auth.organizationId,
        fileName,
        fileType,
        fileSizeBytes,
        sha256,
        bankName,
        dateFrom: dateFrom || null,
        dateTo: dateTo || null,
        source,
        driveFileId,
        driveUrl,
        status: isPureSync ? "Synced" : "Uploaded",
        parsedCount: parsedCount || itemsToImport.length + linkedTransactionIds.length,
        importedCount: itemsToImport.length + linkedTransactionIds.length,
        duplicateCount,
        openingBalanceCents,
        closingBalanceCents,
        fileContentBase64,
        accountName,
      });

      // 1. Insert genuinely new selected transactions
      for (let i = 0; i < itemsToImport.length; i++) {
        const it = itemsToImport[i];
        const txId = `tx-imp-${Date.now()}-${i}-${crypto.randomBytes(2).toString("hex")}`;
        await db.insert(transactions).values({
          id: txId,
          organizationId: auth.organizationId,
          statementId: stmtId,
          txDate: it.date,
          merchant: it.merchant,
          description: it.description || it.merchant,
          amountCents: it.amountCents,
          type: it.type || (it.amountCents >= 0 ? "credit" : "debit"),
          status: "Cleared",
          accountName: accountName || it.account || "Conta Corrente",
          categoryId: it.suggestedCategoryId || it.categoryId || null,
          createdBy: auth.email,
        });
      }

      // 2. Link matched previously-loaded transactions to this real statement (zero duplication!)
      if (linkedTransactionIds.length > 0) {
        await db
          .update(transactions)
          .set({ statementId: stmtId })
          .where(
            and(
              eq(transactions.organizationId, auth.organizationId),
              inArray(transactions.id, linkedTransactionIds)
            )
          );

        // Clean up any Legacy Sync statements that now have 0 linked transactions left
        const legacyStmts = await db.query.statements.findMany({
          where: and(
            eq(statements.organizationId, auth.organizationId),
            eq(statements.source, "Legacy Sync")
          ),
          columns: { id: true },
        });

        for (const ls of legacyStmts) {
          const remaining = await db
            .select({ id: transactions.id })
            .from(transactions)
            .where(
              and(
                eq(transactions.organizationId, auth.organizationId),
                eq(transactions.statementId, ls.id)
              )
            );
          if (remaining.length === 0) {
            await db.delete(statements).where(eq(statements.id, ls.id));
          } else {
            await db
              .update(statements)
              .set({ importedCount: remaining.length, parsedCount: remaining.length })
              .where(eq(statements.id, ls.id));
          }
        }
      }

      return NextResponse.json({
        success: true,
        statementId: stmtId,
        importedCount: itemsToImport.length,
        linkedCount: linkedTransactionIds.length,
      });
    }

    // ACTION 3: Attach & archive an uploaded statement file directly onto an existing tracked statement (ideal for scanned/image PDFs)
    if (action === "attach_to_statement") {
      const targetStatementId = (formData.get("targetStatementId") as string) || "";
      if (!targetStatementId) {
        return NextResponse.json(
          { error: "Please select an existing tracked statement to sync this file to." },
          { status: 400 }
        );
      }

      const existingStmt = await db.query.statements.findFirst({
        where: and(
          eq(statements.id, targetStatementId),
          eq(statements.organizationId, auth.organizationId)
        ),
      });

      if (!existingStmt) {
        return NextResponse.json({ error: "Target statement not found." }, { status: 404 });
      }

      const fileName = (formData.get("fileName") as string) || file?.name || existingStmt.fileName;
      const fileSizeBytes = parseInt(
        (formData.get("fileSizeBytes") as string) || String(file?.size || 0),
        10
      );
      const fileType = ((formData.get("fileType") as string) || "PDF").toUpperCase() as any;
      const sha256 = (formData.get("sha256") as string) || existingStmt.sha256;
      const accountNameInput = (formData.get("accountName") as string) || "";
      const accountName =
        accountNameInput && accountNameInput !== "Bank Account"
          ? normalizeAccountGroup(accountNameInput)
          : existingStmt.accountName;

      const openingRaw = formData.get("openingBalanceCents") as string | null;
      const closingRaw = formData.get("closingBalanceCents") as string | null;
      const openingBalanceCents =
        openingRaw !== null && openingRaw !== "" && !isNaN(Number(openingRaw))
          ? Math.round(Number(openingRaw))
          : existingStmt.openingBalanceCents;
      const closingBalanceCents =
        closingRaw !== null && closingRaw !== "" && !isNaN(Number(closingRaw))
          ? Math.round(Number(closingRaw))
          : existingStmt.closingBalanceCents;

      let fileContentBase64: string | null = existingStmt.fileContentBase64;
      if (file && file.size > 0 && file.size <= MAX_ARCHIVE_BYTES) {
        const buf = Buffer.from(await file.arrayBuffer());
        fileContentBase64 = buf.toString("base64");
      }

      await db
        .update(statements)
        .set({
          fileName,
          fileType,
          fileSizeBytes,
          sha256,
          source: "Manual",
          status: "Synced",
          accountName,
          openingBalanceCents,
          closingBalanceCents,
          fileContentBase64,
        })
        .where(
          and(
            eq(statements.id, targetStatementId),
            eq(statements.organizationId, auth.organizationId)
          )
        );

      return NextResponse.json({
        success: true,
        statementId: targetStatementId,
        fileName,
        linkedCount: existingStmt.importedCount,
      });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (error: any) {
    console.error("Statement Upload error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to process statement" },
      { status: 500 }
    );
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
    const { id, openingBalanceCents, closingBalanceCents, accountName, fileName, dateFrom, dateTo } =
      body;

    if (!id) {
      return NextResponse.json({ error: "Statement id is required" }, { status: 400 });
    }

    const updates: Record<string, any> = {};
    if (openingBalanceCents !== undefined) {
      updates.openingBalanceCents =
        openingBalanceCents === null ? null : Math.round(Number(openingBalanceCents));
    }
    if (closingBalanceCents !== undefined) {
      updates.closingBalanceCents =
        closingBalanceCents === null ? null : Math.round(Number(closingBalanceCents));
    }
    if (accountName !== undefined) updates.accountName = accountName;
    if (fileName !== undefined) updates.fileName = fileName;
    if (dateFrom !== undefined) updates.dateFrom = dateFrom || null;
    if (dateTo !== undefined) updates.dateTo = dateTo || null;

    await db
      .update(statements)
      .set(updates)
      .where(and(eq(statements.id, id), eq(statements.organizationId, auth.organizationId)));

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("PATCH /api/statements error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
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
    const rollback = searchParams.get("rollback") !== "false";

    if (!id) {
      return NextResponse.json({ error: "Statement id is required" }, { status: 400 });
    }

    const stmt = await db.query.statements.findFirst({
      where: and(eq(statements.id, id), eq(statements.organizationId, auth.organizationId)),
    });

    if (!stmt) {
      return NextResponse.json({ error: "Statement not found" }, { status: 404 });
    }

    let deletedTxCount = 0;

    if (rollback) {
      const deleted = await db
        .delete(transactions)
        .where(
          and(
            eq(transactions.organizationId, auth.organizationId),
            eq(transactions.statementId, id)
          )
        )
        .returning({ id: transactions.id });
      deletedTxCount = deleted.length;
    } else {
      await db
        .update(transactions)
        .set({ statementId: null })
        .where(
          and(
            eq(transactions.organizationId, auth.organizationId),
            eq(transactions.statementId, id)
          )
        );
    }

    await db
      .delete(statements)
      .where(and(eq(statements.id, id), eq(statements.organizationId, auth.organizationId)));

    return NextResponse.json({
      success: true,
      rollback,
      deletedTransactions: deletedTxCount,
    });
  } catch (error: any) {
    console.error("DELETE /api/statements error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
