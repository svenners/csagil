"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  X,
  Receipt,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
  Search,
  Link2,
  Unlink,
  Ban,
  FolderOpen,
  Calendar,
} from "lucide-react";
import { useLanguage } from "@/lib/LanguageContext";
import { withBasePath } from "@/lib/basePath";

export interface ReceiptCandidateItem {
  driveFileId: string;
  fileName: string;
  driveUrl: string;
  folderName: string;
  docDate: string | null;
  diffDays: number;
  dayOffset: number;
  extractedAmountCents: number | null;
  isExactAmountMatch: boolean;
  amountDiffPercent: number | null;
  score: number;
  matchReason: string;
}

export interface PendingReceiptReview {
  reviewId: string;
  transactionId: string;
  status: string;
  reason: string;
  candidates: ReceiptCandidateItem[];
  txDate: string;
  merchant: string;
  description: string;
  amountCents: number;
  type: "credit" | "debit";
  accountName: string;
  categoryName: string | null;
  currentReceiptUrl: string | null;
  currentReceiptFileName: string | null;
}

export interface ManualPickerTransaction {
  id: string;
  txDate: string;
  merchant: string;
  description: string;
  amountCents: number;
  googleDriveUrl?: string | null;
  googleDriveFileName?: string | null;
}

interface CatalogFileItem {
  driveFileId: string;
  fileName: string;
  driveUrl: string;
  folderName: string;
  docDate: string | null;
  extractedAmountCents: number | null;
  dayOffset: number | null;
}

interface ReceiptResolutionModalProps {
  mode: "queue" | "picker";
  pendingReviews: PendingReceiptReview[];
  focusTransactionId?: string | null;
  pickerTransaction?: ManualPickerTransaction | null;
  catalogCount: number;
  isAccountant?: boolean;
  onClose: () => void;
  onResolved: (message: string) => void;
}

export function ReceiptResolutionModal({
  mode,
  pendingReviews,
  focusTransactionId = null,
  pickerTransaction = null,
  catalogCount,
  isAccountant = false,
  onClose,
  onResolved,
}: ReceiptResolutionModalProps) {
  const { formatMoney } = useLanguage();

  const [busyTxId, setBusyTxId] = useState<string | null>(null);
  const [expandedSearchTxId, setExpandedSearchTxId] = useState<string | null>(
    mode === "picker" && pickerTransaction ? pickerTransaction.id : null
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [catalogResults, setCatalogResults] = useState<CatalogFileItem[]>([]);
  const [searchingCatalog, setSearchingCatalog] = useState(false);

  const activeSearchTx =
    mode === "picker"
      ? pickerTransaction
      : pendingReviews.find((r) => r.transactionId === expandedSearchTxId)
      ? {
          id: expandedSearchTxId!,
          txDate: pendingReviews.find((r) => r.transactionId === expandedSearchTxId)!.txDate,
          amountCents: pendingReviews.find((r) => r.transactionId === expandedSearchTxId)!.amountCents,
        }
      : null;

  const fetchCatalog = useCallback(
    async (q: string, txDate?: string, amountCents?: number) => {
      try {
        setSearchingCatalog(true);
        const params = new URLSearchParams({ mode: "catalog" });
        if (q.trim()) params.set("q", q.trim());
        if (txDate) params.set("txDate", txDate);
        if (amountCents !== undefined) params.set("amountCents", String(Math.abs(amountCents)));
        const res = await fetch(withBasePath(`/api/receipts?${params.toString()}`));
        if (res.ok) {
          const json = await res.json();
          setCatalogResults(json.files || []);
        }
      } catch (err) {
        console.error("Catalog search error:", err);
      } finally {
        setSearchingCatalog(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!expandedSearchTxId || !activeSearchTx) return;
    const timer = setTimeout(() => {
      fetchCatalog(searchQuery, activeSearchTx.txDate, activeSearchTx.amountCents);
    }, 180);
    return () => clearTimeout(timer);
  }, [expandedSearchTxId, searchQuery, activeSearchTx?.txDate, activeSearchTx?.amountCents, fetchCatalog]);

  const handleAssign = async (
    transactionId: string,
    file: { driveFileId: string; fileName: string; driveUrl: string }
  ) => {
    try {
      setBusyTxId(transactionId);
      const res = await fetch(withBasePath("/api/receipts"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "assign",
          transactionId,
          driveFileId: file.driveFileId,
          fileName: file.fileName,
          driveUrl: file.driveUrl,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        alert(`Error linking receipt: ${err.error}`);
        return;
      }
      onResolved(`Linked receipt "${file.fileName}".`);
      if (mode === "picker") {
        onClose();
      }
    } finally {
      setBusyTxId(null);
    }
  };

  const handleDismiss = async (transactionId: string, merchant: string) => {
    try {
      setBusyTxId(transactionId);
      const res = await fetch(withBasePath("/api/receipts"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "dismiss",
          transactionId,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        alert(`Error dismissing review: ${err.error}`);
        return;
      }
      onResolved(`Dismissed uncertain receipt suggestion for "${merchant}".`);
    } finally {
      setBusyTxId(null);
    }
  };

  const handleUnlink = async (transactionId: string, merchant: string) => {
    try {
      setBusyTxId(transactionId);
      const res = await fetch(withBasePath("/api/receipts"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "unlink",
          transactionId,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        alert(`Error unlinking receipt: ${err.error}`);
        return;
      }
      onResolved(`Unlinked receipt from "${merchant}".`);
      if (mode === "picker") {
        onClose();
      }
    } finally {
      setBusyTxId(null);
    }
  };

  const formatDayOffset = (offset: number | null) => {
    if (offset === null || offset === undefined) return "No date";
    if (offset === 0) return "Same day";
    return offset > 0 ? `+${offset}d after tx` : `${offset}d before tx`;
  };

  // Put focused transaction at the top if specified
  const orderedReviews = focusTransactionId
    ? [
        ...pendingReviews.filter((r) => r.transactionId === focusTransactionId),
        ...pendingReviews.filter((r) => r.transactionId !== focusTransactionId),
      ]
    : pendingReviews;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-[#f8fae5] rounded-2xl border border-[#9cb19e] shadow-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-white border-b border-[#bfcbbd] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#2f5c40] text-white flex items-center justify-center shrink-0">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-base text-[#1a1d17]">
                {mode === "queue"
                  ? `Resolve Uncertain Receipt Assignments (${pendingReviews.length})`
                  : "Link Google Drive Receipt to Transaction"}
              </h3>
              <p className="text-xs text-[#495a4f]">
                {mode === "queue"
                  ? `Matched within a 3-month (90-day) window across ${catalogCount} Drive receipts. Open any PDF to verify before linking.`
                  : `Search across ${catalogCount} indexed receipts from your Google Drive folder.`}
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl text-[#495a4f] hover:bg-[#f0f2da] transition-colors"
            title="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {mode === "picker" && pickerTransaction ? (
            <div className="bg-white rounded-2xl border border-[#bfcbbd] p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#bfcbbd]/50">
                <div>
                  <div className="text-[11px] font-bold text-[#78897d] uppercase">
                    {pickerTransaction.txDate}
                  </div>
                  <div className="font-bold text-sm text-[#1a1d17]">
                    {pickerTransaction.merchant}
                  </div>
                  <div className="text-xs text-[#495a4f]">{pickerTransaction.description}</div>
                </div>
                <div className="text-right">
                  <div
                    className={`font-black text-base ${
                      pickerTransaction.amountCents >= 0 ? "text-emerald-700" : "text-rose-700"
                    }`}
                  >
                    {formatMoney(pickerTransaction.amountCents)}
                  </div>
                  {pickerTransaction.googleDriveFileName && (
                    <div className="flex items-center justify-end gap-2 mt-1">
                      <a
                        href={pickerTransaction.googleDriveUrl || "#"}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] font-bold text-[#2f5c40] hover:underline inline-flex items-center gap-1"
                      >
                        <span>Current: {pickerTransaction.googleDriveFileName}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                      {!isAccountant && (
                        <button
                          onClick={() =>
                            handleUnlink(pickerTransaction.id, pickerTransaction.merchant)
                          }
                          disabled={busyTxId === pickerTransaction.id}
                          className="px-2 py-0.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold hover:bg-rose-100 inline-flex items-center gap-1"
                        >
                          <Unlink className="w-3 h-3" />
                          <span>Unlink</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Search bar */}
              <div className="relative">
                <Search className="w-4 h-4 text-[#78897d] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by supplier, month, year, or amount (e.g. Cury, Light, 202611, 2189-63)..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] text-xs font-semibold focus:border-[#2f5c40] focus:outline-none"
                />
              </div>

              {/* Catalog list */}
              <div className="space-y-2 max-h-[45vh] overflow-y-auto pr-1">
                {searchingCatalog ? (
                  <div className="py-8 text-center text-xs text-[#78897d]">
                    Searching Google Drive receipt catalog...
                  </div>
                ) : catalogResults.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[#78897d]">
                    No receipts found matching &ldquo;{searchQuery}&rdquo;.
                  </div>
                ) : (
                  catalogResults.map((file) => {
                    const isWithin90d =
                      file.dayOffset !== null && Math.abs(file.dayOffset) <= 90;
                    const isExact =
                      file.extractedAmountCents !== null &&
                      Math.abs(file.extractedAmountCents - Math.abs(pickerTransaction.amountCents)) <= 1;
                    return (
                      <div
                        key={file.driveFileId}
                        className="p-3 rounded-xl border border-[#bfcbbd]/70 bg-[#f8fae5]/50 hover:bg-[#f0f2da]/70 flex flex-wrap items-center justify-between gap-3 transition-colors"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-xs text-[#1a1d17] truncate">
                            {file.fileName}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 mt-1 text-[10px] text-[#495a4f]">
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-[#bfcbbd]">
                              <FolderOpen className="w-2.5 h-2.5" />
                              {file.folderName}
                            </span>
                            {file.docDate && (
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-bold ${
                                  isWithin90d
                                    ? "bg-emerald-100 text-emerald-800"
                                    : "bg-gray-100 text-gray-600"
                                }`}
                              >
                                <Calendar className="w-2.5 h-2.5" />
                                {file.docDate} ({formatDayOffset(file.dayOffset)})
                              </span>
                            )}
                            {file.extractedAmountCents !== null && (
                              <span
                                className={`px-1.5 py-0.5 rounded font-bold ${
                                  isExact
                                    ? "bg-emerald-600 text-white"
                                    : "bg-white border border-[#bfcbbd] text-[#1a1d17]"
                                }`}
                              >
                                {formatMoney(file.extractedAmountCents)}
                                {isExact ? " • Exact" : ""}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <a
                            href={file.driveUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1.5 rounded-lg border border-[#9cb19e] bg-white text-[#2f5c40] text-[11px] font-bold hover:bg-[#f0f2da] inline-flex items-center gap-1"
                          >
                            <span>View PDF</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                          {!isAccountant && (
                            <button
                              onClick={() => handleAssign(pickerTransaction.id, file)}
                              disabled={busyTxId === pickerTransaction.id}
                              className="px-3 py-1.5 rounded-lg bg-[#2f5c40] text-white text-[11px] font-bold hover:bg-[#1f3e2b] disabled:opacity-50 inline-flex items-center gap-1"
                            >
                              <Link2 className="w-3 h-3" />
                              <span>Link</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          ) : orderedReviews.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[#bfcbbd] p-10 text-center space-y-2">
              <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
              <h4 className="font-bold text-sm text-[#1a1d17]">
                All Uncertain Receipt Assignments Resolved!
              </h4>
              <p className="text-xs text-[#495a4f]">
                Every pending receipt assignment has been reviewed. You can still manually link or
                change any transaction&apos;s receipt directly from the ledger.
              </p>
            </div>
          ) : (
            orderedReviews.map((review) => {
              const isFocused = focusTransactionId === review.transactionId;
              const isSearchOpen = expandedSearchTxId === review.transactionId;
              const isBusy = busyTxId === review.transactionId;

              return (
                <div
                  key={review.reviewId}
                  className={`bg-white rounded-2xl border p-4 space-y-3 shadow-2xs ${
                    isFocused ? "border-[#2f5c40] ring-2 ring-[#2f5c40]/20" : "border-[#bfcbbd]"
                  }`}
                >
                  {/* Transaction Header */}
                  <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#bfcbbd]/50">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded-md bg-[#f0f2da] text-[#2f5c40] font-bold text-[11px]">
                          {review.txDate}
                        </span>
                        <span className="font-bold text-sm text-[#1a1d17]">{review.merchant}</span>
                        {review.categoryName && (
                          <span className="px-2 py-0.5 rounded-full bg-gray-100 text-[#495a4f] text-[10px] font-semibold">
                            {review.categoryName}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[#495a4f]">{review.description}</div>
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>{review.reason}</span>
                      </div>
                    </div>

                    <div className="text-right space-y-1.5 shrink-0">
                      <div
                        className={`font-black text-base ${
                          Number(review.amountCents) >= 0 ? "text-emerald-700" : "text-rose-700"
                        }`}
                      >
                        {formatMoney(Number(review.amountCents))}
                      </div>
                      {!isAccountant && (
                        <button
                          onClick={() => handleDismiss(review.transactionId, review.merchant)}
                          disabled={isBusy}
                          className="px-2.5 py-1 rounded-lg border border-[#bfcbbd] bg-white hover:bg-gray-50 text-[#495a4f] text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                          title="Dismiss this suggestion (no receipt needed)"
                        >
                          <Ban className="w-3 h-3" />
                          <span>No Receipt / Dismiss</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Candidate Drive Receipts */}
                  <div className="space-y-2">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#78897d]">
                      Candidate Receipts Within 3 Months ({review.candidates.length})
                    </div>
                    {review.candidates.map((cand) => (
                      <div
                        key={cand.driveFileId}
                        className="p-3 rounded-xl border border-[#bfcbbd]/80 bg-[#f8fae5]/60 hover:bg-[#f0f2da]/70 flex flex-wrap items-center justify-between gap-3 transition-colors"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="font-bold text-xs text-[#1a1d17] break-all flex flex-wrap items-center gap-1.5">
                            <span>{cand.fileName}</span>
                            {review.currentReceiptFileName === cand.fileName && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[9px] font-bold uppercase">
                                Currently Linked
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span className="px-1.5 py-0.5 rounded bg-white border border-[#bfcbbd] text-[#495a4f] font-semibold">
                              {cand.folderName}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-[#f0f2da] text-[#2f5c40] font-bold">
                              {cand.docDate || "Unknown date"} • {formatDayOffset(cand.dayOffset)}
                            </span>
                            {cand.extractedAmountCents !== null && (
                              <span
                                className={`px-1.5 py-0.5 rounded font-bold ${
                                  cand.isExactAmountMatch
                                    ? "bg-emerald-100 text-emerald-800"
                                    : "bg-amber-100 text-amber-900"
                                }`}
                              >
                                Receipt: {formatMoney(cand.extractedAmountCents)}
                                {cand.isExactAmountMatch
                                  ? " (Exact)"
                                  : cand.amountDiffPercent !== null
                                  ? ` (${cand.amountDiffPercent}% diff)`
                                  : ""}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <a
                            href={cand.driveUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1.5 rounded-lg border border-[#9cb19e] bg-white text-[#2f5c40] text-[11px] font-bold hover:bg-[#f0f2da] inline-flex items-center gap-1"
                          >
                            <span>Open PDF</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                          {!isAccountant && (
                            <button
                              onClick={() =>
                                handleAssign(review.transactionId, {
                                  driveFileId: cand.driveFileId,
                                  fileName: cand.fileName,
                                  driveUrl: cand.driveUrl,
                                })
                              }
                              disabled={isBusy}
                              className="px-3 py-1.5 rounded-lg bg-[#2f5c40] text-white text-[11px] font-bold hover:bg-[#1f3e2b] disabled:opacity-50 inline-flex items-center gap-1 shadow-2xs"
                            >
                              <Link2 className="w-3 h-3" />
                              <span>{isBusy ? "Linking..." : "Link Receipt"}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Manual Search Fallback */}
                  {!isAccountant && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          if (isSearchOpen) {
                            setExpandedSearchTxId(null);
                          } else {
                            setExpandedSearchTxId(review.transactionId);
                            setSearchQuery("");
                          }
                        }}
                        className="text-[11px] font-bold text-[#2f5c40] hover:underline inline-flex items-center gap-1"
                      >
                        <Search className="w-3 h-3" />
                        <span>
                          {isSearchOpen
                            ? "Hide manual Drive receipt search"
                            : "None of these? Search all Drive receipts manually..."}
                        </span>
                      </button>

                      {isSearchOpen && (
                        <div className="mt-2 p-3 rounded-xl bg-[#f8fae5] border border-[#9cb19e]/70 space-y-2">
                          <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Filter Drive receipts by filename, date, or amount..."
                            className="w-full px-3 py-1.5 rounded-lg border border-[#9cb19e] bg-white text-[#11140e] text-xs font-semibold focus:border-[#2f5c40] focus:outline-none"
                          />
                          <div className="max-h-48 overflow-y-auto space-y-1.5">
                            {searchingCatalog ? (
                              <div className="text-[11px] text-[#78897d] py-3 text-center">
                                Searching...
                              </div>
                            ) : (
                              catalogResults.slice(0, 15).map((file) => (
                                <div
                                  key={file.driveFileId}
                                  className="px-2.5 py-1.5 rounded-lg bg-white border border-[#bfcbbd]/60 flex items-center justify-between gap-2 text-[11px]"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="font-semibold text-[#1a1d17] truncate">
                                      {file.fileName}
                                    </div>
                                    <div className="text-[10px] text-[#78897d]">
                                      {file.docDate || "No date"} •{" "}
                                      {formatDayOffset(file.dayOffset)}
                                      {file.extractedAmountCents !== null
                                        ? ` • ${formatMoney(file.extractedAmountCents)}`
                                        : ""}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <a
                                      href={file.driveUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="p-1 rounded border border-[#bfcbbd] text-[#2f5c40] hover:bg-[#f0f2da]"
                                      title="View in Drive"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                    </a>
                                    <button
                                      onClick={() => handleAssign(review.transactionId, file)}
                                      disabled={isBusy}
                                      className="px-2 py-1 rounded bg-[#2f5c40] text-white font-bold hover:bg-[#1f3e2b]"
                                    >
                                      Link
                                    </button>
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3 bg-white border-t border-[#bfcbbd] flex items-center justify-between text-xs">
          <a
            href="https://drive.google.com/drive/folders/0B_vFsPX3ceoha01lZDhOTmFaM0E?resourcekey=0-K6HUxwrthXvda7kkm5wNLQ"
            target="_blank"
            rel="noreferrer"
            className="font-bold text-[#2f5c40] hover:underline inline-flex items-center gap-1.5"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Open Receipts Folder in Google Drive</span>
            <ExternalLink className="w-3 h-3" />
          </a>

          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-[#2f5c40] text-white font-bold hover:bg-[#1f3e2b]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
