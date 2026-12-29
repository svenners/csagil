"use client";

import React, { useState, useEffect, useMemo } from "react";
import {
  UploadCloud,
  CheckCircle2,
  AlertTriangle,
  FileText,
  Check,
  Scale,
  ArrowUpDown,
  Filter,
  Download,
  Trash2,
  RefreshCw,
  Pencil,
  X,
  HardDrive,
  Link2,
  FileArchive,
  AlertCircle,
  Eye,
} from "lucide-react";
import { useLanguage } from "@/lib/LanguageContext";
import {
  StatementRecord,
  StatementReconciliation,
  AccountReconciliationSummary,
  StatementSortField,
  sortStatements,
} from "@/lib/balanceReconciler";
import { withBasePath } from "@/lib/basePath";
import { GoogleDriveBrowser } from "@/components/GoogleDriveBrowser";
import { FilePreviewModal, type PreviewFileTarget } from "@/components/FilePreviewModal";

interface StatementUploadProps {
  isAccountant?: boolean;
  onViewTransactionsForStatement?: (stmt: { id: string; fileName: string }) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function parseInputToCents(val: string): number | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  let cleaned = trimmed.replace(/[R\$\s€£]/g, "");
  if (cleaned.includes(",") && (!cleaned.includes(".") || cleaned.lastIndexOf(",") > cleaned.lastIndexOf("."))) {
    cleaned = cleaned.replace(/\./g, "").replace(",", ".");
  } else {
    cleaned = cleaned.replace(/,/g, "");
  }
  const num = parseFloat(cleaned);
  if (isNaN(num)) return null;
  return Math.round(num * 100);
}

function centsToInputValue(cents: number | null | undefined): string {
  if (typeof cents !== "number" || !Number.isFinite(cents)) return "";
  return (cents / 100).toFixed(2);
}

export function StatementUploadView({
  isAccountant = false,
  onViewTransactionsForStatement,
}: StatementUploadProps) {
  const { t, formatMoney } = useLanguage();

  // Tracker state
  const [loading, setLoading] = useState(true);
  const [statements, setStatements] = useState<StatementRecord[]>([]);
  const [reconByStatement, setReconByStatement] = useState<Record<string, StatementReconciliation>>({});
  const [accountSummaries, setAccountSummaries] = useState<AccountReconciliationSummary[]>([]);
  const [totalDiscrepancies, setTotalDiscrepancies] = useState(0);
  const [ledgerStats, setLedgerStats] = useState({
    totalTransactions: 0,
    linkedTransactions: 0,
    unlinkedTransactions: 0,
  });

  // Sort state
  const [sortField, setSortField] = useState<StatementSortField>("dateCoverage");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  // Upload & Smart Sync state
  const [showUploadBox, setShowUploadBox] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [syncingLegacy, setSyncingLegacy] = useState(false);
  const [parsedData, setParsedData] = useState<any | null>(null);
  const [linkDuplicates, setLinkDuplicates] = useState(true);
  const [attachToExisting, setAttachToExisting] = useState(false);
  const [targetStatementId, setTargetStatementId] = useState("");
  const [previewAccountName, setPreviewAccountName] = useState("");
  const [previewOpeningInput, setPreviewOpeningInput] = useState("");
  const [previewClosingInput, setPreviewClosingInput] = useState("");
  const [feedbackBanner, setFeedbackBanner] = useState<{
    text: string;
    type: "success" | "error" | "info";
  } | null>(null);

  const guessTargetStatementId = (fileName: string, list: StatementRecord[]): string => {
    if (!list.length) return "";
    // Match YYYYMM (e.g. 202610) or YYYY-MM / YYYY_MM
    const ymCompact = fileName.match(/\b(20\d{2})[-_\s]?(0[1-9]|1[0-2])\b/);
    let targetYm = ymCompact ? `${ymCompact[1]}-${ymCompact[2]}` : "";

    if (!targetYm) {
      const monthNames: Record<string, string> = {
        jan: "01", feb: "02", fev: "02", mar: "03", apr: "04", abr: "04",
        may: "05", mai: "05", jun: "06", jul: "07", aug: "08", ago: "08",
        sep: "09", set: "09", oct: "10", out: "10", nov: "11", dec: "12", dez: "12",
      };
      const lower = fileName.toLowerCase();
      const yearMatch = lower.match(/\b(20\d{2})\b/);
      if (yearMatch) {
        for (const [k, mm] of Object.entries(monthNames)) {
          if (new RegExp(`\\b${k}`).test(lower)) {
            targetYm = `${yearMatch[1]}-${mm}`;
            break;
          }
        }
      }
    }

    if (targetYm) {
      // Prefer Legacy Sync statement for that exact month
      const legacyMatch = list.find(
        (s) =>
          s.source === "Legacy Sync" &&
          (s.dateFrom?.startsWith(targetYm) ||
            s.dateTo?.startsWith(targetYm) ||
            s.fileName.includes(targetYm))
      );
      if (legacyMatch) return legacyMatch.id;

      const anyMatch = list.find(
        (s) =>
          s.dateFrom?.startsWith(targetYm) ||
          s.dateTo?.startsWith(targetYm) ||
          s.fileName.includes(targetYm)
      );
      if (anyMatch) return anyMatch.id;
    }

    const firstLegacy = list.find((s) => s.source === "Legacy Sync");
    return firstLegacy?.id || list[0]?.id || "";
  };

  // Edit Balance Modal state
  const [editingStmt, setEditingStmt] = useState<StatementRecord | null>(null);
  const [editOpening, setEditOpening] = useState("");
  const [editClosing, setEditClosing] = useState("");
  const [editAccount, setEditAccount] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  // Discrepancy Inspector Modal state
  const [inspectingRecon, setInspectingRecon] = useState<{
    stmt: StatementRecord;
    recon: StatementReconciliation;
  } | null>(null);

  // Google Drive import state
  const [uploadSourceTab, setUploadSourceTab] = useState<"local" | "drive">("local");
  const [selectedDriveMeta, setSelectedDriveMeta] = useState<{
    driveFileId: string;
    driveFileUrl: string;
  } | null>(null);
  const [previewFile, setPreviewFile] = useState<PreviewFileTarget | null>(null);

  const canPreviewStatement = (stmt: StatementRecord) =>
    Boolean(stmt.hasArchive || stmt.driveFileId || stmt.driveUrl);

  const openStatementPreview = (stmt: StatementRecord) => {
    const subtitle = [
      stmt.accountName || "Conta Corrente",
      stmt.dateFrom && stmt.dateTo ? `${stmt.dateFrom} – ${stmt.dateTo}` : "",
    ]
      .filter(Boolean)
      .join(" • ");

    if (stmt.hasArchive) {
      setPreviewFile({
        title: stmt.fileName,
        subtitle,
        sourceLabel: stmt.source === "Google Drive" ? "Google Drive (Archived)" : "Archived Statement",
        previewUrl: withBasePath(`/api/statements?viewId=${encodeURIComponent(stmt.id)}`),
        downloadUrl: withBasePath(`/api/statements?downloadId=${encodeURIComponent(stmt.id)}`),
      });
      return;
    }

    if (stmt.driveFileId || stmt.driveUrl) {
      const query = stmt.driveFileId
        ? `fileId=${encodeURIComponent(stmt.driveFileId)}`
        : `url=${encodeURIComponent(stmt.driveUrl || "")}`;
      setPreviewFile({
        title: stmt.fileName,
        subtitle,
        sourceLabel: "Google Drive",
        previewUrl: withBasePath(`/api/drive/view?${query}`),
        downloadUrl: withBasePath(`/api/drive/view?${query}&download=1`),
      });
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const driveState = params.get("drive");
    if (driveState === "connected") {
      setShowUploadBox(true);
      setUploadSourceTab("drive");
      setFeedbackBanner({
        text: "Google Drive connected! Select a statement file below to import.",
        type: "success",
      });
      window.history.replaceState({}, "", window.location.pathname);
    } else if (driveState === "cancelled") {
      setShowUploadBox(true);
      setUploadSourceTab("drive");
      setFeedbackBanner({
        text: "Google Drive connection was cancelled.",
        type: "info",
      });
      window.history.replaceState({}, "", window.location.pathname);
    } else if (driveState === "error") {
      setShowUploadBox(true);
      setUploadSourceTab("drive");
      setFeedbackBanner({
        text: "Google Drive connection failed. Please try connecting again.",
        type: "error",
      });
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  const fetchTrackerData = async () => {
    try {
      setLoading(true);
      const res = await fetch(withBasePath("/api/statements"));
      if (res.ok) {
        const json = await res.json();
        setStatements(json.statements || []);
        setReconByStatement(json.reconciliation?.byStatement || {});
        setAccountSummaries(json.reconciliation?.byAccount || []);
        setTotalDiscrepancies(json.reconciliation?.totalDiscrepancies || 0);
        setLedgerStats(
          json.ledgerStats || {
            totalTransactions: 0,
            linkedTransactions: 0,
            unlinkedTransactions: 0,
          }
        );
      }
    } catch (err) {
      console.error("Failed to fetch statement tracker:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTrackerData();
  }, []);

  const reconMap = useMemo(() => {
    const m = new Map<string, StatementReconciliation>();
    for (const [k, v] of Object.entries(reconByStatement)) {
      m.set(k, v);
    }
    return m;
  }, [reconByStatement]);

  const sortedStatements = useMemo(
    () => sortStatements(statements, sortField, sortDir, reconMap),
    [statements, sortField, sortDir, reconMap]
  );

  const totalArchivedBytes = useMemo(
    () => statements.reduce((sum, s) => sum + (s.fileSizeBytes || 0), 0),
    [statements]
  );

  const totalTrackedRows = useMemo(
    () => statements.reduce((sum, s) => sum + (s.importedCount || 0), 0),
    [statements]
  );

  const handleSortClick = (field: StatementSortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir(
        field === "fileName" || field === "account" || field === "status" ? "asc" : "desc"
      );
    }
  };

  const parseStatementFile = async (
    file: File,
    driveMeta?: { driveFileId: string; driveFileUrl: string }
  ) => {
    setSelectedFile(file);
    setSelectedDriveMeta(driveMeta || null);
    setFeedbackBanner(null);

    try {
      setParsing(true);
      const formData = new FormData();
      formData.append("file", file);
      formData.append("action", "parse");

      const res = await fetch(withBasePath("/api/statements"), {
        method: "POST",
        body: formData,
      });

      if (res.ok) {
        const json = await res.json();
        setParsedData(json);
        setPreviewAccountName(json.account || json.bankName || "Conta Corrente");
        setPreviewOpeningInput(centsToInputValue(json.openingBalanceCents));
        setPreviewClosingInput(centsToInputValue(json.closingBalanceCents));
        setLinkDuplicates(json.duplicateCount > 0);
        const guessedId = guessTargetStatementId(json.fileName || file.name, statements);
        const guessedStmt = statements.find((s) => s.id === guessedId);
        const sameAccountMatch =
          guessedStmt &&
          (!json.account ||
            (guessedStmt.accountName || "").toLowerCase() === String(json.account).toLowerCase());
        setTargetStatementId(guessedId);
        setAttachToExisting(json.totalParsed === 0 && Boolean(sameAccountMatch));
      } else {
        const err = await res.json();
        setFeedbackBanner({ text: `Parse error: ${err.error}`, type: "error" });
      }
    } catch (err: any) {
      setFeedbackBanner({ text: `Upload error: ${err.message}`, type: "error" });
    } finally {
      setParsing(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await parseStatementFile(file);
    e.target.value = "";
  };

  const handleToggleSelect = (index: number) => {
    if (!parsedData) return;
    const updated = [...parsedData.items];
    updated[index].selected = !updated[index].selected;
    setParsedData({ ...parsedData, items: updated });
  };

  const handleConfirmImport = async () => {
    if (!parsedData) return;

    // Mode A: Attach & archive file directly onto an existing tracked statement (e.g. scanned/image PDF)
    if (attachToExisting && targetStatementId) {
      try {
        setImporting(true);
        setFeedbackBanner(null);
        const formData = new FormData();
        formData.append("action", "attach_to_statement");
        formData.append("targetStatementId", targetStatementId);
        if (selectedFile) {
          formData.append("file", selectedFile);
        }
        formData.append("fileName", parsedData.fileName);
        formData.append("fileSizeBytes", String(parsedData.fileSizeBytes || 0));
        formData.append("fileType", parsedData.fileType || "PDF");
        if (parsedData.sha256) formData.append("sha256", parsedData.sha256);
        if (previewAccountName) formData.append("accountName", previewAccountName);

        const openingCents = parseInputToCents(previewOpeningInput);
        const closingCents = parseInputToCents(previewClosingInput);
        if (openingCents !== null) formData.append("openingBalanceCents", String(openingCents));
        if (closingCents !== null) formData.append("closingBalanceCents", String(closingCents));

        const res = await fetch(withBasePath("/api/statements"), {
          method: "POST",
          body: formData,
        });
        const json = await res.json();
        if (res.ok) {
          setFeedbackBanner({
            text: `File "${parsedData.fileName}" archived & synced with ${json.linkedCount} existing ledger transactions!`,
            type: "success",
          });
          setParsedData(null);
          setSelectedFile(null);
          setAttachToExisting(false);
          setShowUploadBox(false);
          await fetchTrackerData();
        } else {
          setFeedbackBanner({ text: `Sync error: ${json.error}`, type: "error" });
        }
      } catch (e: any) {
        setFeedbackBanner({ text: `Sync error: ${e.message}`, type: "error" });
      } finally {
        setImporting(false);
      }
      return;
    }

    // Mode B: Import new items and/or link matched existing duplicate rows
    const selectedNewItems = parsedData.items.filter((i: any) => i.selected);
    const linkedTxIds = linkDuplicates
      ? parsedData.items
          .filter((i: any) => !i.selected && i.isDuplicate && i.matchedTransactionId)
          .map((i: any) => i.matchedTransactionId)
      : [];

    if (
      selectedNewItems.length === 0 &&
      linkedTxIds.length === 0 &&
      !selectedFile &&
      !selectedDriveMeta
    ) {
      setFeedbackBanner({
        text: "Select at least one new entry to import, link matched transactions, or archive a statement file.",
        type: "error",
      });
      return;
    }

    try {
      setImporting(true);
      setFeedbackBanner(null);
      const formData = new FormData();
      formData.append("action", "confirm_import");
      if (selectedFile) {
        formData.append("file", selectedFile);
      }
      formData.append("items", JSON.stringify(selectedNewItems));
      formData.append("linkedTransactionIds", JSON.stringify(linkedTxIds));
      formData.append("fileName", parsedData.fileName);
      formData.append("fileSizeBytes", String(parsedData.fileSizeBytes || 0));
      formData.append("fileType", parsedData.fileType || "CSV");
      formData.append("bankName", parsedData.bankName || "");
      formData.append("accountName", previewAccountName || parsedData.account || "Conta Corrente");
      if (parsedData.sha256) formData.append("sha256", parsedData.sha256);
      if (parsedData.dateFrom) formData.append("dateFrom", parsedData.dateFrom);
      if (parsedData.dateTo) formData.append("dateTo", parsedData.dateTo);
      formData.append("parsedCount", String(parsedData.totalParsed || 0));
      formData.append("duplicateCount", String(parsedData.duplicateCount || 0));

      const openingCents = parseInputToCents(previewOpeningInput);
      const closingCents = parseInputToCents(previewClosingInput);
      if (openingCents !== null) formData.append("openingBalanceCents", String(openingCents));
      if (closingCents !== null) formData.append("closingBalanceCents", String(closingCents));

      if (selectedDriveMeta) {
        formData.append("source", "Google Drive");
        formData.append("driveFileId", selectedDriveMeta.driveFileId);
        formData.append("driveUrl", selectedDriveMeta.driveFileUrl);
      }

      const res = await fetch(withBasePath("/api/statements"), {
        method: "POST",
        body: formData,
      });

      const json = await res.json();
      if (res.ok) {
        const parts = [];
        if (json.importedCount > 0) parts.push(`${json.importedCount} new transactions imported`);
        if (json.linkedCount > 0) parts.push(`${json.linkedCount} existing transactions synced & linked`);
        setFeedbackBanner({
          text:
            parts.length > 0
              ? `Statement "${parsedData.fileName}" tracked: ${parts.join(" and ")}.`
              : `Statement "${parsedData.fileName}" saved & archived for viewing.`,
          type: "success",
        });
        setParsedData(null);
        setSelectedFile(null);
        setSelectedDriveMeta(null);
        setShowUploadBox(false);
        await fetchTrackerData();
      } else {
        setFeedbackBanner({ text: `Import error: ${json.error}`, type: "error" });
      }
    } catch (e: any) {
      setFeedbackBanner({ text: `Import error: ${e.message}`, type: "error" });
    } finally {
      setImporting(false);
    }
  };

  const handleSyncLegacyData = async () => {
    try {
      setSyncingLegacy(true);
      setFeedbackBanner(null);
      const res = await fetch(withBasePath("/api/statements"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync_legacy" }),
      });
      const json = await res.json();
      if (res.ok) {
        setFeedbackBanner({
          text: json.message || "Previously loaded transactions synced!",
          type: "success",
        });
        await fetchTrackerData();
      } else {
        setFeedbackBanner({ text: `Sync error: ${json.error}`, type: "error" });
      }
    } catch (err: any) {
      setFeedbackBanner({ text: `Sync error: ${err.message}`, type: "error" });
    } finally {
      setSyncingLegacy(false);
    }
  };

  const handleRollbackOrUnlink = async (stmt: StatementRecord) => {
    const isLegacy = stmt.source === "Legacy Sync";
    const confirmed = window.confirm(
      isLegacy
        ? `Remove tracked record "${stmt.fileName}"?\n\nYour ${stmt.importedCount} historical transactions will be kept safely in the ledger (unlinked only).`
        : `Rollback "${stmt.fileName}"?\n\nThis will DELETE all ${stmt.importedCount} transactions linked to this uploaded statement.`
    );
    if (!confirmed) return;

    try {
      const res = await fetch(withBasePath(`/api/statements?id=${encodeURIComponent(stmt.id)}&rollback=${isLegacy ? "false" : "true"}`),
        { method: "DELETE" }
      );
      if (res.ok) {
        const json = await res.json();
        setFeedbackBanner({
          text: isLegacy
            ? `Unlinked "${stmt.fileName}" — transactions preserved in ledger.`
            : `Rolled back "${stmt.fileName}" and removed ${json.deletedTransactions} linked transactions.`,
          type: "info",
        });
        await fetchTrackerData();
      } else {
        const err = await res.json();
        setFeedbackBanner({ text: `Action failed: ${err.error}`, type: "error" });
      }
    } catch (err: any) {
      setFeedbackBanner({ text: `Network error: ${err.message}`, type: "error" });
    }
  };

  const openEditBalances = (stmt: StatementRecord) => {
    setEditingStmt(stmt);
    setEditOpening(centsToInputValue(stmt.openingBalanceCents));
    setEditClosing(centsToInputValue(stmt.closingBalanceCents));
    setEditAccount(stmt.accountName || "");
  };

  const handleSaveEditBalances = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStmt) return;
    try {
      setSavingEdit(true);
      const res = await fetch(withBasePath("/api/statements"), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editingStmt.id,
          openingBalanceCents: parseInputToCents(editOpening),
          closingBalanceCents: parseInputToCents(editClosing),
          accountName: editAccount || editingStmt.accountName,
        }),
      });
      if (res.ok) {
        setEditingStmt(null);
        setFeedbackBanner({
          text: "Statement balances updated and reconciled against ledger transactions.",
          type: "success",
        });
        await fetchTrackerData();
      } else {
        const err = await res.json();
        setFeedbackBanner({ text: `Save error: ${err.error}`, type: "error" });
      }
    } catch (err: any) {
      setFeedbackBanner({ text: `Save error: ${err.message}`, type: "error" });
    } finally {
      setSavingEdit(false);
    }
  };

  const selectedNewCount = parsedData
    ? parsedData.items.filter((i: any) => i.selected).length
    : 0;
  const matchedLinkableCount = parsedData
    ? parsedData.items.filter((i: any) => !i.selected && i.isDuplicate && i.matchedTransactionId)
        .length
    : 0;

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#1a1d17]">
            Uploaded Statements &amp; Balance Reconciliation
          </h2>
          <p className="text-xs text-[#78897d] mt-0.5">
            Every uploaded statement is fingerprinted (SHA-256), archived, linked to ledger transactions, and checked against calculated balances.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isAccountant && ledgerStats.unlinkedTransactions > 0 && (
            <button
              onClick={handleSyncLegacyData}
              disabled={syncingLegacy}
              className="py-2 px-3.5 bg-[#f0f2da] border border-[#9cb19e] text-[#2f5c40] rounded-xl text-xs font-bold hover:bg-[#e3e7c6] transition-colors flex items-center gap-1.5 shadow-2xs disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingLegacy ? "animate-spin" : ""}`} />
              <span>
                {syncingLegacy
                  ? "Syncing Ledger..."
                  : `Sync Previously Loaded Data (${ledgerStats.unlinkedTransactions} tx)`}
              </span>
            </button>
          )}

          <a
            href={withBasePath("/api/closing-pack")}
            download
            className="py-2 px-3 bg-white border border-[#bfcbbd] text-[#1a1d17] rounded-xl text-xs font-bold hover:bg-[#f6f8df] transition-colors flex items-center gap-1.5 shadow-2xs"
          >
            <FileArchive className="w-3.5 h-3.5 text-[#4a7c59]" />
            <span>Closing Pack</span>
          </a>

          {!isAccountant && (
            <>
              <button
                onClick={() => {
                  setShowUploadBox(true);
                  setUploadSourceTab("drive");
                }}
                className="py-2 px-3 bg-white border border-[#9cb19e] text-[#2f5c40] rounded-xl text-xs font-bold hover:bg-[#f0f2da] transition-colors flex items-center gap-1.5 shadow-2xs"
              >
                <HardDrive className="w-3.5 h-3.5" />
                <span>Google Drive</span>
              </button>
              <button
                onClick={() => {
                  setShowUploadBox((prev) => !prev);
                  setUploadSourceTab("local");
                }}
                className="py-2 px-3.5 bg-[#2f5c40] text-white rounded-xl text-xs font-bold hover:bg-[#1f3e2b] transition-colors flex items-center gap-1.5 shadow-2xs"
              >
                <UploadCloud className="w-4 h-4" />
                <span>{showUploadBox || parsedData ? "Hide Upload" : "Upload Statement"}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedbackBanner && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-semibold flex items-center justify-between gap-2 ${
            feedbackBanner.type === "success"
              ? "bg-emerald-50 border-emerald-300 text-emerald-900"
              : feedbackBanner.type === "error"
              ? "bg-rose-50 border-rose-300 text-rose-900"
              : "bg-[#f0f2da] border-[#9cb19e] text-[#1a1d17]"
          }`}
        >
          <div className="flex items-center gap-2">
            {feedbackBanner.type === "success" ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : feedbackBanner.type === "error" ? (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            ) : (
              <Link2 className="w-4 h-4 text-[#2f5c40] shrink-0" />
            )}
            <span>{feedbackBanner.text}</span>
          </div>
          <button
            onClick={() => setFeedbackBanner(null)}
            className="p-1 rounded-lg hover:bg-black/5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-2xl border border-[#bfcbbd]/60 shadow-2xs">
          <div className="flex items-center justify-between text-[11px] font-bold text-[#78897d] uppercase">
            <span>Tracked Statements</span>
            <FileText className="w-4 h-4 text-[#4a7c59]" />
          </div>
          <div className="text-2xl font-black text-[#1a1d17] mt-2">{statements.length}</div>
          <div className="text-[11px] text-[#78897d] mt-0.5">
            {formatBytes(totalArchivedBytes)} archived in PostgreSQL
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-[#bfcbbd]/60 shadow-2xs">
          <div className="flex items-center justify-between text-[11px] font-bold text-[#78897d] uppercase">
            <span>Ledger Sync Coverage</span>
            <Link2 className="w-4 h-4 text-emerald-700" />
          </div>
          <div className="text-2xl font-black text-emerald-800 mt-2">
            {ledgerStats.linkedTransactions} / {ledgerStats.totalTransactions}
          </div>
          <div className="text-[11px] text-[#78897d] mt-0.5">
            {ledgerStats.unlinkedTransactions > 0
              ? `${ledgerStats.unlinkedTransactions} previously loaded tx ready to sync`
              : "100% of ledger transactions linked"}
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-[#bfcbbd]/60 shadow-2xs">
          <div className="flex items-center justify-between text-[11px] font-bold text-[#78897d] uppercase">
            <span>Tracked Rows</span>
            <CheckCircle2 className="w-4 h-4 text-[#2f5c40]" />
          </div>
          <div className="text-2xl font-black text-[#1a1d17] mt-2">{totalTrackedRows}</div>
          <div className="text-[11px] text-[#78897d] mt-0.5">
            Traceable to source statement with 1-click rollback
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-[#bfcbbd]/60 shadow-2xs">
          <div className="flex items-center justify-between text-[11px] font-bold text-[#78897d] uppercase">
            <span>Balance Discrepancies</span>
            <Scale
              className={`w-4 h-4 ${totalDiscrepancies > 0 ? "text-rose-600" : "text-emerald-600"}`}
            />
          </div>
          <div
            className={`text-2xl font-black mt-2 ${
              totalDiscrepancies > 0 ? "text-rose-700" : "text-emerald-700"
            }`}
          >
            {totalDiscrepancies}
          </div>
          <div className="text-[11px] text-[#78897d] mt-0.5">
            {totalDiscrepancies === 0
              ? "All scanned statement balances match transactions"
              : "Statement or continuity mismatch detected"}
          </div>
        </div>
      </div>

      {/* Upload Dropzone & Google Drive Importer */}
      {!isAccountant && !parsedData && (showUploadBox || statements.length === 0) && (
        <div className="bg-white p-5 rounded-2xl border border-[#bfcbbd]/80 shadow-2xs space-y-4">
          <div className="flex items-center gap-1.5 bg-[#f6f8df] p-1 rounded-xl border border-[#bfcbbd]/60 w-fit text-xs font-bold">
            <button
              type="button"
              onClick={() => setUploadSourceTab("local")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-colors ${
                uploadSourceTab === "local"
                  ? "bg-[#2f5c40] text-white shadow-2xs"
                  : "text-[#495a4f] hover:text-[#11140e]"
              }`}
            >
              <UploadCloud className="w-3.5 h-3.5" />
              <span>Local File</span>
            </button>
            <button
              type="button"
              onClick={() => setUploadSourceTab("drive")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-colors ${
                uploadSourceTab === "drive"
                  ? "bg-[#2f5c40] text-white shadow-2xs"
                  : "text-[#495a4f] hover:text-[#11140e]"
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>Google Drive</span>
            </button>
          </div>

          {uploadSourceTab === "local" ? (
            <div className="p-6 rounded-xl border-2 border-dashed border-[#bfcbbd] hover:border-[#4a7c59] transition-colors text-center space-y-3">
              <div className="w-11 h-11 rounded-full bg-[#f0f2da] text-[#2f5c40] mx-auto flex items-center justify-center">
                <UploadCloud className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-sm text-[#1a1d17]">{t.upload.dragDrop}</h3>
                <p className="text-xs text-[#78897d] mt-1">
                  Supports PDF, XLSX, XLS, CSV, OFX &amp; Caixa Extratos. Re-uploading previously imported statements automatically links existing transactions without creating duplicates.
                </p>
              </div>
              <div>
                <label className="inline-flex items-center px-4 py-2 bg-[#4a7c59] text-white rounded-xl text-xs font-bold hover:bg-[#2f5c40] transition-colors cursor-pointer shadow-2xs">
                  <span>{parsing ? "Parsing & Fingerprinting File..." : "Select Statement File"}</span>
                  <input
                    type="file"
                    onChange={handleFileUpload}
                    accept=".csv,.xlsx,.xls,.txt,.pdf,.ofx"
                    className="hidden"
                    disabled={parsing || isAccountant}
                  />
                </label>
              </div>
            </div>
          ) : (
            <GoogleDriveBrowser
              disabled={parsing || isAccountant}
              onFileImported={(file, meta) => parseStatementFile(file, meta)}
            />
          )}
        </div>
      )}

      {/* Duplicate Audit & Smart Sync Preview Section */}
      {parsedData && (
        <div className="bg-white rounded-2xl border border-[#9cb19e] shadow-sm p-5 space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 pb-3 border-b border-[#bfcbbd]/40">
            <div>
              <h3 className="font-bold text-base text-[#1a1d17] flex items-center gap-2">
                <span>{t.upload.duplicateAudit}</span>
                {parsedData.sha256 && (
                  <span className="font-mono text-[10px] px-2 py-0.5 bg-[#f0f2da] text-[#495a4f] rounded-md">
                    SHA-256: {parsedData.sha256.slice(0, 10)}…
                  </span>
                )}
              </h3>
              <p className="text-xs text-[#78897d] mt-0.5">
                File: <strong className="text-[#1a1d17]">{parsedData.fileName}</strong> (
                {formatBytes(parsedData.fileSizeBytes)}) &bull; {parsedData.totalParsed} parsed,{" "}
                {parsedData.duplicateCount} matched existing ledger entries
                {parsedData.dateFrom && parsedData.dateTo
                  ? ` • Coverage: ${parsedData.dateFrom} – ${parsedData.dateTo}`
                  : ""}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  setParsedData(null);
                  setSelectedFile(null);
                }}
                className="px-3 py-1.5 border border-[#bfcbbd] rounded-xl text-xs font-bold text-[#495a4f] hover:bg-[#f6f8df]"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmImport}
                disabled={
                  importing ||
                  isAccountant ||
                  (attachToExisting
                    ? !targetStatementId
                    : selectedNewCount === 0 &&
                      (!linkDuplicates || matchedLinkableCount === 0) &&
                      !selectedFile &&
                      !selectedDriveMeta)
                }
                className="px-4 py-1.5 bg-[#2f5c40] text-white rounded-xl text-xs font-bold hover:bg-[#1f3e2b] shadow-2xs disabled:opacity-50"
              >
                {importing
                  ? "Saving..."
                  : attachToExisting
                  ? "Sync & Archive File to Selected Statement"
                  : selectedNewCount === 0 && linkDuplicates && matchedLinkableCount > 0
                  ? `Sync Statement & Link ${matchedLinkableCount} Existing Tx`
                  : selectedNewCount === 0
                  ? "Save & Archive Statement"
                  : linkDuplicates && matchedLinkableCount > 0
                  ? `Import ${selectedNewCount} New + Link ${matchedLinkableCount} Existing`
                  : `Import ${selectedNewCount} Transactions`}
              </button>
            </div>
          </div>

          {/* Exact SHA-256 already uploaded warning */}
          {parsedData.existingFileMatch && (
            <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-900 flex items-center gap-2 font-semibold">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Exact same file fingerprint was already uploaded as{" "}
                <strong>{parsedData.existingFileMatch.fileName}</strong> on{" "}
                {String(parsedData.existingFileMatch.uploadedAt).slice(0, 10)}.
              </span>
            </div>
          )}

          {/* Sync & Link directly onto an Existing Tracked Statement (auto-enabled for scanned/image PDFs with 0 parsed rows) */}
          {statements.length > 0 && (
            <div
              className={`p-3.5 rounded-xl border text-xs space-y-2.5 ${
                parsedData.totalParsed === 0 || attachToExisting
                  ? "bg-[#f0f2da] border-[#2f5c40]/60"
                  : "bg-[#fdfdf9] border-[#bfcbbd]/60"
              }`}
            >
              <label className="flex items-start gap-2.5 font-bold text-[#1a1d17] cursor-pointer">
                <input
                  type="checkbox"
                  checked={attachToExisting}
                  onChange={(e) => setAttachToExisting(e.target.checked)}
                  className="w-4 h-4 rounded accent-[#2f5c40] mt-0.5 shrink-0"
                />
                <div>
                  <span className="flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-[#2f5c40]" />
                    Sync &amp; Archive this file onto an existing tracked statement (no duplicate transactions)
                  </span>
                  {parsedData.totalParsed === 0 && (
                    <p className="font-normal text-[#495a4f] mt-1">
                      No digital text rows were extracted from this file (likely a scanned/image PDF). Select the matching period below to archive the original file, SHA-256 fingerprint, and optional opening/closing balances directly onto your already-loaded transactions.
                    </p>
                  )}
                </div>
              </label>

              {attachToExisting && (
                <div className="pl-6">
                  <label className="block text-[10px] font-bold text-[#495a4f] uppercase mb-1">
                    Target Statement Period to Sync With
                  </label>
                  <select
                    value={targetStatementId}
                    onChange={(e) => setTargetStatementId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold text-xs"
                  >
                    {sortedStatements.map((s) => (
                      <option key={s.id} value={s.id} className="text-[#11140e] bg-white">
                        {s.fileName} — {s.dateFrom && s.dateTo ? `${s.dateFrom} to ${s.dateTo}` : "No dates"} ({s.importedCount} tx)
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {/* Account & Opening/Closing Balance Verification Inputs */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 bg-[#fdfdf9] rounded-xl border border-[#bfcbbd]/50 text-xs">
            <div>
              <label className="block text-[10px] font-bold text-[#78897d] uppercase mb-1">
                Account Name
              </label>
              <input
                type="text"
                value={previewAccountName}
                onChange={(e) => setPreviewAccountName(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-[#78897d] uppercase mb-1">
                Opening Balance (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. 12500.00"
                value={previewOpeningInput}
                onChange={(e) => setPreviewOpeningInput(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-mono font-semibold"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-[#78897d] uppercase mb-1">
                Closing Balance (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. 15240.50"
                value={previewClosingInput}
                onChange={(e) => setPreviewClosingInput(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-mono font-semibold"
              />
            </div>
          </div>

          {/* Sync matched duplicates checkbox (when parsed rows matched existing ledger entries) */}
          {!attachToExisting && parsedData.duplicateCount > 0 && (
            <label className="flex items-center gap-2.5 p-3 bg-[#f0f2da] border border-[#9cb19e]/70 rounded-xl text-xs font-semibold text-[#1a1d17] cursor-pointer">
              <input
                type="checkbox"
                checked={linkDuplicates}
                onChange={(e) => setLinkDuplicates(e.target.checked)}
                className="w-4 h-4 rounded accent-[#2f5c40]"
              />
              <span>
                Sync &amp; link <strong>{matchedLinkableCount}</strong> already-loaded ledger
                transactions to this statement file (creates zero duplicates and enables balance reconciliation)
              </span>
            </label>
          )}

          {/* Parsed Rows Preview Table (only shown when rows were parsed and not in direct-attach mode) */}
          {!attachToExisting && parsedData.items.length > 0 && (
          <div className="overflow-x-auto max-h-80 border border-[#bfcbbd]/40 rounded-xl">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0">
                <tr className="bg-[#f0f2da] text-[#495a4f] font-bold text-[10px] uppercase">
                  <th className="py-2.5 px-3">Import New</th>
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3">Merchant</th>
                  <th className="py-2.5 px-3">Description</th>
                  <th className="py-2.5 px-3 text-right">Amount</th>
                  <th className="py-2.5 px-3">Audit / Sync</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#bfcbbd]/30 font-medium">
                {parsedData.items.map((it: any, idx: number) => (
                  <tr key={it.id} className={it.isDuplicate ? "bg-amber-50/40" : ""}>
                    <td className="py-2 px-3">
                      <input
                        type="checkbox"
                        checked={it.selected}
                        onChange={() => handleToggleSelect(idx)}
                        className="w-4 h-4 rounded accent-[#2f5c40]"
                      />
                    </td>
                    <td className="py-2 px-3 font-mono text-[#495a4f] whitespace-nowrap">
                      {it.date}
                    </td>
                    <td className="py-2 px-3 font-bold text-[#1a1d17]">{it.merchant}</td>
                    <td className="py-2 px-3 text-[#495a4f]">{it.description}</td>
                    <td
                      className={`py-2 px-3 text-right font-mono font-bold whitespace-nowrap ${
                        it.amountCents >= 0 ? "text-emerald-700" : "text-rose-700"
                      }`}
                    >
                      {formatMoney(it.amountCents)}
                    </td>
                    <td className="py-2 px-3">
                      {it.isDuplicate ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full">
                          <Link2 className="w-3 h-3 text-amber-600" />
                          <span>{linkDuplicates && !it.selected ? "Will Sync & Link" : "Matched Duplicate"}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full">
                          <Check className="w-3 h-3 text-emerald-600" />
                          <span>New Entry</span>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </div>
      )}

      {/* Account Statement Balances & Discrepancies Section */}
      {accountSummaries.length > 0 && (
        <div className="bg-white p-5 rounded-2xl border border-[#bfcbbd]/60 shadow-2xs space-y-4">
          <div>
            <h3 className="font-bold text-sm text-[#1a1d17] flex items-center gap-2">
              <Scale className="w-4 h-4 text-[#2f5c40]" />
              <span>Account Statement Balances &amp; Discrepancies</span>
            </h3>
            <p className="text-xs text-[#78897d] mt-0.5">
              Compares opening/closing balances from your statements against the sum of imported transactions, and checks for continuity gaps between consecutive statements.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {accountSummaries.map((acct) => {
              const isMismatch = acct.status === "discrepancy";
              return (
                <div
                  key={acct.accountName}
                  className={`p-4 rounded-xl border space-y-3 ${
                    isMismatch
                      ? "bg-rose-50/40 border-rose-300"
                      : "bg-[#fdfdf9] border-[#bfcbbd]/60"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-sm text-[#1a1d17]">{acct.accountName}</div>
                      <div className="text-[11px] text-[#78897d]">
                        {acct.statementsWithBalances} of {acct.statementCount} statements with balances
                      </div>
                    </div>
                    {acct.status === "reconciled" ? (
                      <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded-full text-[11px] font-bold flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> Reconciled
                      </span>
                    ) : acct.status === "discrepancy" ? (
                      <span className="px-2 py-0.5 bg-rose-100 text-rose-800 rounded-full text-[11px] font-bold flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" /> Discrepancy
                      </span>
                    ) : acct.status === "partial" ? (
                      <span className="px-2 py-0.5 bg-amber-100 text-amber-800 rounded-full text-[11px] font-bold">
                        Partial
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 bg-[#f0f2da] text-[#495a4f] rounded-full text-[11px] font-bold">
                        Balances Not Set
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div>
                      <div className="text-[10px] font-bold text-[#78897d] uppercase">
                        Latest Statement Balance
                      </div>
                      <div className="font-mono font-black text-sm text-[#1a1d17] mt-0.5">
                        {typeof acct.latestClosingBalanceCents === "number"
                          ? formatMoney(acct.latestClosingBalanceCents)
                          : "—"}
                      </div>
                      {acct.latestDateTo && (
                        <div className="text-[10px] text-[#78897d]">as of {acct.latestDateTo}</div>
                      )}
                    </div>
                    <div>
                      <div className="text-[10px] font-bold text-[#78897d] uppercase">
                        Calculated from Ledger
                      </div>
                      <div className="font-mono font-black text-sm text-[#2f5c40] mt-0.5">
                        {formatMoney(acct.calculatedCurrentBalanceCents)}
                      </div>
                      {acct.earliestDateFrom && (
                        <div className="text-[10px] text-[#78897d]">
                          since {acct.earliestDateFrom}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Continuity Gaps */}
                  {acct.continuityGaps.length > 0 && (
                    <div className="p-2.5 bg-rose-100/70 border border-rose-300 rounded-xl text-[11px] text-rose-900 space-y-1">
                      {acct.continuityGaps.map((gap) => (
                        <div key={`${gap.fromStatementId}-${gap.toStatementId}`}>
                          <strong>
                            Gap of {gap.gapAmountCents > 0 ? "+" : ""}
                            {formatMoney(gap.gapAmountCents)}:
                          </strong>{" "}
                          {gap.fromFileName} closed at{" "}
                          <span className="font-mono">{formatMoney(gap.fromClosingCents)}</span>, but{" "}
                          {gap.toFileName} opened at{" "}
                          <span className="font-mono">{formatMoney(gap.toOpeningCents)}</span>.
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Individual Discrepant Statements */}
                  {acct.discrepantStatements.length > 0 && (
                    <div className="p-2.5 bg-rose-100/70 border border-rose-300 rounded-xl text-[11px] text-rose-900 space-y-1.5">
                      {acct.discrepantStatements.map((ds) => {
                        const matchedStmt = statements.find((s) => s.id === ds.statementId);
                        return (
                          <div
                            key={ds.statementId}
                            className="flex flex-wrap items-center justify-between gap-2"
                          >
                            <div>
                              <strong>{ds.fileName}:</strong> expected closing{" "}
                              <span className="font-mono">
                                {typeof ds.expectedClosingCents === "number"
                                  ? formatMoney(ds.expectedClosingCents)
                                  : "—"}
                              </span>{" "}
                              vs statement{" "}
                              <span className="font-mono">
                                {typeof ds.closingBalanceCents === "number"
                                  ? formatMoney(ds.closingBalanceCents)
                                  : "—"}
                              </span>{" "}
                              (
                              <span className="font-mono font-bold">
                                {typeof ds.discrepancyCents === "number" && ds.discrepancyCents > 0
                                  ? "+"
                                  : ""}
                                {typeof ds.discrepancyCents === "number"
                                  ? formatMoney(ds.discrepancyCents)
                                  : ""}
                              </span>
                              )
                            </div>
                            {matchedStmt && (
                              <button
                                type="button"
                                onClick={() => setInspectingRecon({ stmt: matchedStmt, recon: ds })}
                                className="px-2 py-0.5 bg-white border border-rose-300 text-rose-800 rounded-lg font-bold text-[10px] hover:bg-rose-50 shrink-0"
                              >
                                Inspect Reason
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Tracked Statements Table */}
      <div className="bg-white rounded-2xl border border-[#bfcbbd]/60 shadow-2xs overflow-hidden">
        {loading ? (
          <div className="py-12 text-center text-xs text-[#78897d]">
            Loading statement tracker...
          </div>
        ) : statements.length === 0 ? (
          <div className="py-12 px-6 text-center space-y-3">
            <FileText className="w-8 h-8 text-[#9cb19e] mx-auto" />
            <h3 className="font-bold text-sm text-[#1a1d17]">No statements tracked yet</h3>
            <p className="text-xs text-[#78897d] max-w-md mx-auto">
              Upload a bank statement above, or click{" "}
              <strong>Sync Previously Loaded Data</strong> to automatically group and track all{" "}
              {ledgerStats.unlinkedTransactions} existing transactions in your ledger by month and account.
            </p>
            {!isAccountant && ledgerStats.unlinkedTransactions > 0 && (
              <button
                onClick={handleSyncLegacyData}
                disabled={syncingLegacy}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#2f5c40] text-white rounded-xl text-xs font-bold hover:bg-[#1f3e2b] shadow-2xs"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingLegacy ? "animate-spin" : ""}`} />
                <span>
                  {syncingLegacy
                    ? "Syncing..."
                    : `Sync ${ledgerStats.unlinkedTransactions} Previously Loaded Transactions`}
                </span>
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Sort Toolbar */}
            <div className="px-4 py-3 border-b border-[#bfcbbd]/40 flex flex-wrap items-center justify-between gap-2 bg-[#fcfdf7]">
              <div className="text-xs font-bold text-[#495a4f]">
                {sortedStatements.length} tracked statement
                {sortedStatements.length === 1 ? "" : "s"}
              </div>
              <div className="flex items-center gap-2 text-xs">
                <label className="text-[#78897d] font-bold flex items-center gap-1">
                  <ArrowUpDown className="w-3.5 h-3.5" />
                  <span>Sort by</span>
                </label>
                <select
                  value={sortField}
                  onChange={(e) => {
                    const next = e.target.value as StatementSortField;
                    setSortField(next);
                    setSortDir(
                      next === "fileName" || next === "account" || next === "status"
                        ? "asc"
                        : "desc"
                    );
                  }}
                  className="px-2.5 py-1 rounded-lg border border-[#9cb19e] bg-white text-[#11140e] font-semibold text-xs"
                >
                  <option value="dateCoverage" className="text-[#11140e] bg-white">
                    Date Coverage
                  </option>
                  <option value="uploadedAt" className="text-[#11140e] bg-white">
                    Upload Date
                  </option>
                  <option value="fileName" className="text-[#11140e] bg-white">
                    File Name
                  </option>
                  <option value="account" className="text-[#11140e] bg-white">
                    Account
                  </option>
                  <option value="balance" className="text-[#11140e] bg-white">
                    Statement Balance Check
                  </option>
                  <option value="rows" className="text-[#11140e] bg-white">
                    Imported Rows
                  </option>
                  <option value="status" className="text-[#11140e] bg-white">
                    Status
                  </option>
                </select>
                <button
                  type="button"
                  onClick={() => setSortDir((d) => (d === "asc" ? "desc" : "asc"))}
                  className="px-2.5 py-1 rounded-lg border border-[#9cb19e] bg-white text-[#11140e] font-bold text-xs hover:bg-[#f6f8df]"
                >
                  {sortDir === "desc" ? "↓ Desc" : "↑ Asc"}
                </button>
              </div>
            </div>

            {/* Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-[#f0f2da] text-[#495a4f] font-bold text-[10px] uppercase border-b border-[#bfcbbd]/50">
                    <th
                      onClick={() => handleSortClick("fileName")}
                      className="py-3 px-4 cursor-pointer hover:text-[#1a1d17]"
                    >
                      File &amp; Fingerprint {sortField === "fileName" ? (sortDir === "desc" ? "↓" : "↑") : ""}
                    </th>
                    <th
                      onClick={() => handleSortClick("account")}
                      className="py-3 px-3 cursor-pointer hover:text-[#1a1d17]"
                    >
                      Account / Format {sortField === "account" ? (sortDir === "desc" ? "↓" : "↑") : ""}
                    </th>
                    <th
                      onClick={() => handleSortClick("dateCoverage")}
                      className="py-3 px-3 cursor-pointer hover:text-[#1a1d17]"
                    >
                      Date Coverage {sortField === "dateCoverage" ? (sortDir === "desc" ? "↓" : "↑") : ""}
                    </th>
                    <th
                      onClick={() => handleSortClick("balance")}
                      className="py-3 px-3 cursor-pointer hover:text-[#1a1d17]"
                    >
                      Statement Balance Check {sortField === "balance" ? (sortDir === "desc" ? "↓" : "↑") : ""}
                    </th>
                    <th
                      onClick={() => handleSortClick("rows")}
                      className="py-3 px-3 cursor-pointer hover:text-[#1a1d17]"
                    >
                      Rows {sortField === "rows" ? (sortDir === "desc" ? "↓" : "↑") : ""}
                    </th>
                    <th
                      onClick={() => handleSortClick("status")}
                      className="py-3 px-3 cursor-pointer hover:text-[#1a1d17]"
                    >
                      Status {sortField === "status" ? (sortDir === "desc" ? "↓" : "↑") : ""}
                    </th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#bfcbbd]/30">
                  {sortedStatements.map((stmt) => {
                    const recon = reconMap.get(stmt.id);
                    return (
                      <tr key={stmt.id} className="hover:bg-[#fcfdf7] transition-colors">
                        <td className="py-3 px-4">
                          {canPreviewStatement(stmt) ? (
                            <button
                              type="button"
                              onClick={() => openStatementPreview(stmt)}
                              className="font-bold text-[#1a1d17] hover:text-[#2f5c40] hover:underline text-left inline-flex items-center gap-1.5"
                              title={`Preview statement: ${stmt.fileName}`}
                            >
                              <span>{stmt.fileName}</span>
                            </button>
                          ) : (
                            <div className="font-bold text-[#1a1d17]">{stmt.fileName}</div>
                          )}
                          <div className="font-mono text-[10px] text-[#78897d] mt-0.5">
                            {stmt.fileSizeBytes > 0 ? `${formatBytes(stmt.fileSizeBytes)} · ` : ""}
                            Tracked {stmt.uploadedAt.slice(0, 10)}
                            {stmt.sha256 ? ` · SHA-256: ${stmt.sha256.slice(0, 10)}…` : ""}
                          </div>
                        </td>

                        <td className="py-3 px-3">
                          <div className="font-semibold text-[#1a1d17]">
                            {stmt.accountName || "Conta Corrente"}
                          </div>
                          <span className="inline-block mt-0.5 px-2 py-0.5 bg-[#f0f2da] text-[#495a4f] rounded-md text-[10px] font-bold">
                            {stmt.fileType}
                            {stmt.bankName ? ` · ${stmt.bankName}` : ""}
                          </span>
                        </td>

                        <td className="py-3 px-3 font-mono text-[11px] text-[#495a4f] whitespace-nowrap">
                          {stmt.dateFrom && stmt.dateTo ? `${stmt.dateFrom} – ${stmt.dateTo}` : "—"}
                        </td>

                        <td className="py-3 px-3 font-mono text-[11px] whitespace-nowrap">
                          {recon && recon.status === "reconciled" ? (
                            <div className="space-y-1">
                              <div className="text-[#1a1d17]">
                                {formatMoney(recon.openingBalanceCents!)} &rarr;{" "}
                                <strong>{formatMoney(recon.closingBalanceCents!)}</strong>
                              </div>
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded-full text-[10px] font-sans font-bold">
                                <CheckCircle2 className="w-3 h-3" /> Reconciled
                              </span>
                            </div>
                          ) : recon && recon.status === "discrepancy" ? (
                            <div className="space-y-1">
                              <div className="text-[#1a1d17]">
                                {formatMoney(recon.openingBalanceCents!)} &rarr;{" "}
                                <strong>{formatMoney(recon.closingBalanceCents!)}</strong>
                              </div>
                              <button
                                type="button"
                                onClick={() => setInspectingRecon({ stmt, recon })}
                                className="inline-flex items-center gap-1 px-2 py-0.5 bg-rose-100 hover:bg-rose-200 text-rose-800 rounded-full text-[10px] font-sans font-bold cursor-pointer transition-colors"
                                title={`Click to inspect: Expected ${formatMoney(recon.expectedClosingCents || 0)} from ${recon.txCount} linked tx`}
                              >
                                <AlertTriangle className="w-3 h-3" /> Diff{" "}
                                {(recon.discrepancyCents || 0) > 0 ? "+" : ""}
                                {formatMoney(recon.discrepancyCents || 0)}
                              </button>
                            </div>
                          ) : typeof stmt.closingBalanceCents === "number" ? (
                            <div className="text-[#495a4f]">
                              Closing: <strong>{formatMoney(stmt.closingBalanceCents)}</strong>
                            </div>
                          ) : (
                            <span className="font-sans text-[#78897d]">Not set</span>
                          )}
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-bold text-[#1a1d17]">
                            {recon ? recon.txCount : stmt.importedCount} linked
                          </div>
                          {stmt.duplicateCount > 0 && (
                            <div className="text-[10px] text-[#78897d]">
                              {stmt.duplicateCount} matched/skipped
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap">
                          {stmt.source === "Legacy Sync" ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-50 border border-amber-300 text-amber-800 rounded-full text-[10px] font-bold">
                              <Link2 className="w-3 h-3" /> Legacy Sync
                            </span>
                          ) : stmt.status === "Synced" ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-50 border border-emerald-300 text-emerald-800 rounded-full text-[10px] font-bold">
                              <CheckCircle2 className="w-3 h-3" /> File Synced
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-50 border border-emerald-300 text-emerald-800 rounded-full text-[10px] font-bold">
                              <HardDrive className="w-3 h-3" /> Archived
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {onViewTransactionsForStatement && (
                              <button
                                onClick={() =>
                                  onViewTransactionsForStatement({
                                    id: stmt.id,
                                    fileName: stmt.fileName,
                                  })
                                }
                                className="px-2 py-1 bg-[#f6f8df] border border-[#bfcbbd] text-[#2f5c40] rounded-lg text-[11px] font-bold hover:bg-[#e8ead1] flex items-center gap-1"
                                title="Filter ledger transactions linked to this statement"
                              >
                                <Filter className="w-3 h-3" />
                                <span>View Tx</span>
                              </button>
                            )}

                            {!isAccountant && (
                              <button
                                onClick={() => openEditBalances(stmt)}
                                className="p-1.5 rounded-lg text-[#495a4f] hover:bg-[#f0f2da] hover:text-[#2f5c40]"
                                title="Edit opening/closing balances for reconciliation"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {canPreviewStatement(stmt) && (
                              <button
                                type="button"
                                onClick={() => openStatementPreview(stmt)}
                                className="px-2 py-1 bg-sky-50 border border-sky-200 text-sky-800 rounded-lg text-[11px] font-bold hover:bg-sky-100 flex items-center gap-1"
                                title="Preview statement in file viewer"
                              >
                                <Eye className="w-3 h-3" />
                                <span>View</span>
                              </button>
                            )}

                            {stmt.hasArchive && (
                              <a
                                href={withBasePath(`/api/statements?downloadId=${encodeURIComponent(stmt.id)}`)}
                                download
                                className="p-1.5 rounded-lg text-[#495a4f] hover:bg-[#f0f2da] hover:text-[#2f5c40]"
                                title="Download original archived statement file"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </a>
                            )}

                            {!isAccountant && (
                              <button
                                onClick={() => handleRollbackOrUnlink(stmt)}
                                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50"
                                title={
                                  stmt.source === "Legacy Sync"
                                    ? "Unlink statement record (keeps transactions)"
                                    : "Rollback import (deletes linked transactions)"
                                }
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Edit Opening / Closing Balances Modal */}
      {editingStmt && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#bfcbbd] shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-[#1a1d17]">
                Edit Statement Balances
              </h3>
              <button
                onClick={() => setEditingStmt(null)}
                className="p-1 rounded-lg text-[#78897d] hover:bg-[#f0f2da]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#78897d]">
              Enter the opening and closing balances shown on{" "}
              <strong className="text-[#1a1d17]">{editingStmt.fileName}</strong> to automatically verify reconciliation against its linked transactions.
            </p>

            <form onSubmit={handleSaveEditBalances} className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-[#495a4f] mb-1">Account Name</label>
                <input
                  type="text"
                  value={editAccount}
                  onChange={(e) => setEditAccount(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#495a4f] mb-1">Opening Balance</label>
                  <input
                    type="text"
                    placeholder="0.00"
                    value={editOpening}
                    onChange={(e) => setEditOpening(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-mono font-semibold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#495a4f] mb-1">Closing Balance</label>
                  <input
                    type="text"
                    placeholder="0.00"
                    value={editClosing}
                    onChange={(e) => setEditClosing(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-mono font-semibold"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#bfcbbd]/40">
                <button
                  type="button"
                  onClick={() => setEditingStmt(null)}
                  className="px-4 py-2 border border-[#bfcbbd] rounded-xl font-bold text-[#495a4f]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 bg-[#2f5c40] text-white rounded-xl font-bold hover:bg-[#1f3e2b] disabled:opacity-50"
                >
                  {savingEdit ? "Saving..." : "Save & Reconcile"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Discrepancy Inspector Modal */}
      {inspectingRecon && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-rose-300 shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-rose-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600" />
                <span>Balance Discrepancy Breakdown</span>
              </h3>
              <button
                onClick={() => setInspectingRecon(null)}
                className="p-1 rounded-lg text-[#78897d] hover:bg-[#f0f2da]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-[#495a4f]">
              <strong className="text-[#1a1d17]">{inspectingRecon.stmt.fileName}</strong>
              {inspectingRecon.stmt.dateFrom && inspectingRecon.stmt.dateTo && (
                <span>
                  {" "}
                  ({inspectingRecon.stmt.dateFrom} &ndash; {inspectingRecon.stmt.dateTo})
                </span>
              )}
            </div>

            <div className="bg-[#fdfdf9] border border-[#bfcbbd]/60 rounded-xl p-3.5 space-y-2 text-xs font-mono">
              <div className="flex justify-between">
                <span className="font-sans text-[#495a4f]">Opening Balance (Statement):</span>
                <strong className="text-[#1a1d17]">
                  {formatMoney(inspectingRecon.recon.openingBalanceCents || 0)}
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="font-sans text-[#495a4f]">
                  Net Sum of {inspectingRecon.recon.txCount} Linked Tx:
                </span>
                <strong
                  className={
                    inspectingRecon.recon.txSumCents >= 0 ? "text-emerald-700" : "text-rose-700"
                  }
                >
                  {inspectingRecon.recon.txSumCents > 0 ? "+" : ""}
                  {formatMoney(inspectingRecon.recon.txSumCents)}
                </strong>
              </div>
              <div className="border-t border-[#bfcbbd]/50 pt-2 flex justify-between">
                <span className="font-sans font-bold text-[#1a1d17]">Expected Closing Balance:</span>
                <strong className="text-[#1a1d17]">
                  {formatMoney(inspectingRecon.recon.expectedClosingCents || 0)}
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="font-sans font-bold text-[#1a1d17]">Actual Statement Closing:</span>
                <strong className="text-[#1a1d17]">
                  {formatMoney(inspectingRecon.recon.closingBalanceCents || 0)}
                </strong>
              </div>
              <div className="border-t border-rose-200 pt-2 flex justify-between text-rose-800">
                <span className="font-sans font-bold">Difference:</span>
                <strong className="font-black">
                  {(inspectingRecon.recon.discrepancyCents || 0) > 0 ? "+" : ""}
                  {formatMoney(inspectingRecon.recon.discrepancyCents || 0)}
                </strong>
              </div>
            </div>

            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 space-y-1">
              <div className="font-bold">Common causes to check:</div>
              <ul className="list-disc pl-4 space-y-0.5">
                <li>
                  <strong>Opening or Closing balance misread</strong> (e.g., bank printed{" "}
                  <code>0,00</code> in the second column of <code>SALDO ANTERIOR</code>).
                </li>
                <li>
                  <strong>Missing or extra transaction</strong> equal to{" "}
                  <span className="font-mono font-bold">
                    {formatMoney(Math.abs(inspectingRecon.recon.discrepancyCents || 0))}
                  </span>{" "}
                  (e.g., an automatic <code>RESG AUT</code> / <code>APLIC FUND</code> or fee).
                </li>
              </ul>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[#bfcbbd]/40 text-xs">
              {onViewTransactionsForStatement && (
                <button
                  type="button"
                  onClick={() => {
                    const target = inspectingRecon.stmt;
                    setInspectingRecon(null);
                    onViewTransactionsForStatement({ id: target.id, fileName: target.fileName });
                  }}
                  className="px-3 py-2 bg-[#f6f8df] border border-[#bfcbbd] text-[#2f5c40] rounded-xl font-bold hover:bg-[#e8ead1] flex items-center gap-1"
                >
                  <Filter className="w-3.5 h-3.5" />
                  <span>View {inspectingRecon.recon.txCount} Linked Tx</span>
                </button>
              )}
              {!isAccountant && (
                <button
                  type="button"
                  onClick={() => {
                    const target = inspectingRecon.stmt;
                    setInspectingRecon(null);
                    openEditBalances(target);
                  }}
                  className="px-3 py-2 bg-[#2f5c40] text-white rounded-xl font-bold hover:bg-[#1f3e2b] flex items-center gap-1"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Edit Balances</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* In-App File Preview Modal */}
      <FilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />
    </div>
  );
}
