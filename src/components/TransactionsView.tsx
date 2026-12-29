"use client";

import React, { useState, useEffect } from "react";
import {
  Plus,
  Download,
  Filter,
  Search,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Trash2,
  Tag,
  ExternalLink,
  FileText,
  StickyNote,
  X,
  ShieldAlert,
  ArrowUpDown,
  Pencil,
  Zap,
  CheckCircle2,
  Receipt,
  AlertTriangle,
  Link2
} from "lucide-react";
import { useLanguage } from "@/lib/LanguageContext";
import {
  ReceiptResolutionModal,
  type PendingReceiptReview,
  type ManualPickerTransaction,
} from "@/components/ReceiptResolutionModal";
import { withBasePath } from "@/lib/basePath";
import { FilePreviewModal, type PreviewFileTarget } from "@/components/FilePreviewModal";

interface TransactionsViewProps {
  isAccountant?: boolean;
  initialSearchQuery?: string;
  onSearchQueryChange?: (q: string) => void;
  initialCategoryFilter?: string;
  statementFilter?: { id: string; fileName: string } | null;
  onSelectStatementFilter?: (stmt: { id: string; fileName: string }) => void;
  onClearStatementFilter?: () => void;
}

export function TransactionsView({
  isAccountant = false,
  initialSearchQuery = "",
  onSearchQueryChange,
  initialCategoryFilter = "All",
  statementFilter = null,
  onSelectStatementFilter,
  onClearStatementFilter,
}: TransactionsViewProps) {
  const { t, formatMoney } = useLanguage();

  const [transactions, setTransactions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  // Filters
  const [selectedYear, setSelectedYear] = useState("All");
  const [selectedMonth, setSelectedMonth] = useState("All");
  const [typeFilter, setTypeFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");
  const [categoryFilter, setCategoryFilter] = useState(initialCategoryFilter);
  const [receiptFilter, setReceiptFilter] = useState("All");
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearchQuery);
  const [jumpPage, setJumpPage] = useState("");

  useEffect(() => {
    setCategoryFilter(initialCategoryFilter || "All");
    setPage(1);
  }, [initialCategoryFilter]);

  useEffect(() => {
    setSearchQuery(initialSearchQuery || "");
    setPage(1);
  }, [initialSearchQuery]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, 180);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const updateSearchQuery = (val: string) => {
    setSearchQuery(val);
    onSearchQueryChange?.(val);
    setPage(1);
  };

  // Modals
  const [showAddModal, setShowAddModal] = useState(false);
  const [categoriesList, setCategoriesList] = useState<any[]>([]);
  const [actionBanner, setActionBanner] = useState<string | null>(null);

  // Receipt review & linking state
  const [receiptStats, setReceiptStats] = useState({
    linkedCount: 0,
    pendingReviewCount: 0,
    catalogCount: 0,
  });
  const [pendingReviews, setPendingReviews] = useState<PendingReceiptReview[]>([]);
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [receiptModalMode, setReceiptModalMode] = useState<"queue" | "picker">("queue");
  const [focusReviewTxId, setFocusReviewTxId] = useState<string | null>(null);
  const [pickerTx, setPickerTx] = useState<ManualPickerTransaction | null>(null);
  const [previewFile, setPreviewFile] = useState<PreviewFileTarget | null>(null);

  const openDriveReceiptPreview = (tx: {
    googleDriveFileId?: string | null;
    googleDriveUrl?: string | null;
    googleDriveFileName?: string | null;
    txDate?: string;
    merchant?: string;
  }) => {
    const query = tx.googleDriveFileId
      ? `fileId=${encodeURIComponent(tx.googleDriveFileId)}`
      : `url=${encodeURIComponent(tx.googleDriveUrl || "")}`;
    setPreviewFile({
      title: tx.googleDriveFileName || "Receipt",
      subtitle: [tx.txDate, tx.merchant].filter(Boolean).join(" • "),
      sourceLabel: "Google Drive",
      previewUrl: withBasePath(`/api/drive/view?${query}`),
      downloadUrl: withBasePath(`/api/drive/view?${query}&download=1`),
    });
  };

  const openStatementPreview = (tx: {
    statementId: string;
    statementFileName: string;
    txDate?: string;
    merchant?: string;
  }) => {
    setPreviewFile({
      title: tx.statementFileName,
      subtitle: [tx.txDate, tx.merchant].filter(Boolean).join(" • "),
      sourceLabel: "Archived Statement",
      previewUrl: withBasePath(`/api/statements?viewId=${encodeURIComponent(tx.statementId)}`),
      downloadUrl: withBasePath(`/api/statements?downloadId=${encodeURIComponent(tx.statementId)}`),
    });
  };

  // Edit Transaction & Create Rule Modal state
  const [editingTx, setEditingTx] = useState<any | null>(null);
  const [editTxDate, setEditTxDate] = useState("");
  const [editMerchant, setEditMerchant] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editType, setEditType] = useState<"debit" | "credit">("debit");
  const [editCategoryId, setEditCategoryId] = useState("");
  const [editStatus, setEditStatus] = useState<"Cleared" | "Pending" | "Flagged">("Cleared");
  const [editAccountName, setEditAccountName] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [createRuleFromTx, setCreateRuleFromTx] = useState(false);
  const [ruleKeyword, setRuleKeyword] = useState("");
  const [ruleMatchField, setRuleMatchField] = useState<"all" | "merchant" | "description">("all");
  const [ruleMatchType, setRuleMatchType] = useState<"contains" | "exact" | "starts_with">("contains");
  const [ruleApplyExisting, setRuleApplyExisting] = useState(true);
  const [savingEdit, setSavingEdit] = useState(false);

  // Bulk Selection & Mass Edit Modal state
  const [selectedTxIds, setSelectedTxIds] = useState<string[]>([]);
  const [showMassEditModal, setShowMassEditModal] = useState(false);
  const [bulkCategoryId, setBulkCategoryId] = useState("__unchanged__");
  const [bulkStatus, setBulkStatus] = useState("__unchanged__");
  const [bulkType, setBulkType] = useState("__unchanged__");
  const [bulkChangeAccount, setBulkChangeAccount] = useState(false);
  const [bulkAccountName, setBulkAccountName] = useState("");
  const [bulkChangeMerchant, setBulkChangeMerchant] = useState(false);
  const [bulkMerchant, setBulkMerchant] = useState("");
  const [bulkNotesMode, setBulkNotesMode] = useState<"__unchanged__" | "replace" | "append" | "clear">("__unchanged__");
  const [bulkNotesText, setBulkNotesText] = useState("");
  const [savingBulk, setSavingBulk] = useState(false);

  // Form state for new transaction
  const [newTxDate, setNewTxDate] = useState("2026-01-01");

  useEffect(() => {
    setNewTxDate(new Date().toISOString().split("T")[0]);
  }, []);
  const [newMerchant, setNewMerchant] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newAmount, setNewAmount] = useState("");
  const [newType, setNewType] = useState<"debit" | "credit">("debit");
  const [newCategoryId, setNewCategoryId] = useState("");

  const fetchTransactions = async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams({
        page: String(page),
        pageSize: "25",
        year: selectedYear,
        month: selectedMonth,
        type: typeFilter,
        status: statusFilter,
        categoryId: categoryFilter,
        receiptStatus: receiptFilter,
        q: debouncedSearch,
      });
      if (statementFilter?.id) {
        params.set("statementId", statementFilter.id);
      }

      const res = await fetch(withBasePath(`/api/transactions?${params.toString()}`));
      if (res.ok) {
        const json = await res.json();
        setTransactions(json.data || []);
        setTotalPages(json.pagination?.totalPages || 1);
        setTotalCount(json.pagination?.totalCount || 0);
      }
    } catch (err) {
      console.error("Transactions fetch error:", err);
    } finally {
      setLoading(false);
    }
  };

  const fetchCategories = async () => {
    try {
      const res = await fetch(withBasePath("/api/categories"));
      if (res.ok) {
        const json = await res.json();
        setCategoriesList(json.categories || []);
      }
    } catch (e) {
      // ignore
    }
  };

  const fetchReceiptSummary = async () => {
    try {
      const res = await fetch(withBasePath("/api/receipts"));
      if (res.ok) {
        const json = await res.json();
        if (json.stats) setReceiptStats(json.stats);
        setPendingReviews(json.pendingReviews || []);
      }
    } catch (e) {
      // ignore
    }
  };

  useEffect(() => {
    fetchTransactions();
  }, [page, selectedYear, selectedMonth, typeFilter, statusFilter, categoryFilter, receiptFilter, debouncedSearch, statementFilter?.id]);

  useEffect(() => {
    fetchCategories();
    fetchReceiptSummary();
  }, []);

  const handleCreateTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMerchant || !newAmount) return;

    const amountFloat = parseFloat(newAmount.replace(",", "."));
    const amountCents = Math.round(amountFloat * 100);

    const res = await fetch(withBasePath("/api/transactions"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        txDate: newTxDate,
        merchant: newMerchant,
        description: newDesc || newMerchant,
        amountCents,
        type: newType,
        categoryId: newCategoryId || null,
      }),
    });

    if (res.ok) {
      setShowAddModal(false);
      setNewMerchant("");
      setNewDesc("");
      setNewAmount("");
      fetchTransactions();
    } else {
      const err = await res.json();
      alert(`Error: ${err.error}`);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Are you sure you want to delete this transaction record?")) return;
    const res = await fetch(withBasePath(`/api/transactions?id=${id}`), { method: "DELETE" });
    if (res.ok) {
      fetchTransactions();
    }
  };

  const handleQuickCategoryChange = async (txId: string, newCatId: string) => {
    try {
      const res = await fetch(withBasePath("/api/transactions"), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: txId, categoryId: newCatId || null }),
      });
      if (res.ok) {
        const matchedCat = categoriesList.find((c) => c.id === newCatId);
        setTransactions((prev) =>
          prev.map((tx) =>
            tx.id === txId
              ? {
                  ...tx,
                  categoryId: newCatId || null,
                  categoryName: matchedCat?.name || null,
                  categoryColor: matchedCat?.color || null,
                  categoryBgColor: matchedCat?.bgColor || null,
                  categoryTextColor: matchedCat?.textColor || null,
                }
              : tx
          )
        );
      } else {
        const err = await res.json();
        alert(`Error updating category: ${err.error}`);
      }
    } catch (err: any) {
      alert(`Network error: ${err.message}`);
    }
  };

  const openEditModal = (tx: any, focusRule = false) => {
    setEditingTx(tx);
    setEditTxDate(tx.txDate || "");
    setEditMerchant(tx.merchant || "");
    setEditDesc(tx.description || "");
    setEditAmount((Math.abs(Number(tx.amountCents || 0)) / 100).toFixed(2));
    setEditType(tx.type === "credit" || Number(tx.amountCents) >= 0 ? "credit" : "debit");
    setEditCategoryId(tx.categoryId || "");
    setEditStatus(tx.status || "Cleared");
    setEditAccountName(tx.accountName || "");
    setEditNotes(tx.notes || "");
    setCreateRuleFromTx(focusRule);
    setRuleKeyword(tx.merchant || tx.description || "");
    setRuleMatchField("all");
    setRuleMatchType("contains");
    setRuleApplyExisting(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTx) return;

    try {
      setSavingEdit(true);
      setActionBanner(null);

      const amountFloat = parseFloat(editAmount.replace(",", "."));
      const amountCents = !isNaN(amountFloat) ? Math.round(amountFloat * 100) : undefined;

      const patchRes = await fetch(withBasePath("/api/transactions"), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editingTx.id,
          txDate: editTxDate,
          merchant: editMerchant,
          description: editDesc,
          amountCents,
          type: editType,
          categoryId: editCategoryId || null,
          status: editStatus,
          accountName: editAccountName,
          notes: editNotes || null,
        }),
      });

      if (!patchRes.ok) {
        const err = await patchRes.json();
        alert(`Error saving transaction: ${err.error}`);
        return;
      }

      let bannerMsg = `Updated "${editMerchant}".`;

      if (createRuleFromTx && ruleKeyword.trim() && editCategoryId) {
        const ruleRes = await fetch(withBasePath("/api/categories"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "create_rule",
            keyword: ruleKeyword.trim(),
            matchField: ruleMatchField,
            matchType: ruleMatchType,
            targetCategoryId: editCategoryId,
            applyToExisting: ruleApplyExisting,
          }),
        });
        if (ruleRes.ok) {
          const ruleJson = await ruleRes.json();
          bannerMsg = ruleApplyExisting
            ? `Saved "${editMerchant}" & created rule "${ruleKeyword.trim()}" (${ruleJson.updatedCount || 0} matching transactions updated).`
            : `Saved "${editMerchant}" & created rule "${ruleKeyword.trim()}".`;
        }
      }

      setEditingTx(null);
      setActionBanner(bannerMsg);
      await fetchTransactions();
    } catch (err: any) {
      alert(`Save error: ${err.message}`);
    } finally {
      setSavingEdit(false);
    }
  };

  // Bulk Selection & Mass Edit Handlers
  const visibleTxIds = transactions.map((tx) => tx.id);
  const allVisibleSelected =
    visibleTxIds.length > 0 && visibleTxIds.every((id) => selectedTxIds.includes(id));

  const toggleTxSelection = (id: string) => {
    setSelectedTxIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllPage = () => {
    if (allVisibleSelected) {
      setSelectedTxIds((prev) => prev.filter((id) => !visibleTxIds.includes(id)));
    } else {
      setSelectedTxIds((prev) => Array.from(new Set([...prev, ...visibleTxIds])));
    }
  };

  const openMassEditModal = () => {
    setBulkCategoryId("__unchanged__");
    setBulkStatus("__unchanged__");
    setBulkType("__unchanged__");
    setBulkChangeAccount(false);
    setBulkAccountName("");
    setBulkChangeMerchant(false);
    setBulkMerchant("");
    setBulkNotesMode("__unchanged__");
    setBulkNotesText("");
    setShowMassEditModal(true);
  };

  const hasBulkChanges =
    bulkCategoryId !== "__unchanged__" ||
    bulkStatus !== "__unchanged__" ||
    bulkType !== "__unchanged__" ||
    (bulkChangeAccount && bulkAccountName.trim() !== "") ||
    (bulkChangeMerchant && bulkMerchant.trim() !== "") ||
    bulkNotesMode === "clear" ||
    ((bulkNotesMode === "replace" || bulkNotesMode === "append") && bulkNotesText.trim() !== "");

  const handleSaveMassEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedTxIds.length === 0 || !hasBulkChanges) return;

    try {
      setSavingBulk(true);
      setActionBanner(null);

      const payload: Record<string, any> = { ids: selectedTxIds };
      if (bulkCategoryId !== "__unchanged__") {
        payload.categoryId = bulkCategoryId === "__unassign__" ? null : bulkCategoryId;
      }
      if (bulkStatus !== "__unchanged__") {
        payload.status = bulkStatus;
      }
      if (bulkType !== "__unchanged__") {
        payload.type = bulkType;
      }
      if (bulkChangeAccount && bulkAccountName.trim()) {
        payload.accountName = bulkAccountName.trim();
      }
      if (bulkChangeMerchant && bulkMerchant.trim()) {
        payload.merchant = bulkMerchant.trim();
      }
      if (bulkNotesMode !== "__unchanged__") {
        payload.notesMode = bulkNotesMode;
        if (bulkNotesMode === "replace" || bulkNotesMode === "append") {
          payload.notes = bulkNotesText.trim();
        }
      }

      const res = await fetch(withBasePath("/api/transactions"), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        alert(`Mass edit error: ${json.error || "Failed to update selected transactions"}`);
        return;
      }

      setShowMassEditModal(false);
      setSelectedTxIds([]);
      setActionBanner(
        `Updated ${json.updatedCount ?? selectedTxIds.length} transaction${(json.updatedCount ?? selectedTxIds.length) === 1 ? "" : "s"} in bulk.`
      );
      await fetchTransactions();
    } catch (err: any) {
      alert(`Mass edit error: ${err.message}`);
    } finally {
      setSavingBulk(false);
    }
  };

  const handleBulkDelete = async () => {
    if (selectedTxIds.length === 0) return;
    if (
      !confirm(
        `Delete ${selectedTxIds.length} selected transaction${selectedTxIds.length === 1 ? "" : "s"}? This cannot be undone.`
      )
    ) {
      return;
    }

    try {
      setSavingBulk(true);
      const res = await fetch(withBasePath(`/api/transactions?ids=${encodeURIComponent(selectedTxIds.join(","))}`),
        { method: "DELETE" }
      );
      const json = await res.json();
      if (!res.ok) {
        alert(`Bulk delete error: ${json.error || "Failed to delete transactions"}`);
        return;
      }
      setActionBanner(
        `Deleted ${json.deleted ?? selectedTxIds.length} selected transaction${(json.deleted ?? selectedTxIds.length) === 1 ? "" : "s"}.`
      );
      setSelectedTxIds([]);
      await Promise.all([fetchTransactions(), fetchReceiptSummary()]);
    } catch (err: any) {
      alert(`Bulk delete error: ${err.message}`);
    } finally {
      setSavingBulk(false);
    }
  };

  // Pagination Window Calculator (At most 10 page buttons at once per User Guide)
  const renderPaginationButtons = () => {
    const windowSize = 10;
    const currentWindowStart = Math.floor((page - 1) / windowSize) * windowSize + 1;
    const currentWindowEnd = Math.min(totalPages, currentWindowStart + windowSize - 1);

    const buttons = [];
    for (let p = currentWindowStart; p <= currentWindowEnd; p++) {
      buttons.push(
        <button
          key={p}
          onClick={() => setPage(p)}
          className={`w-8 h-8 rounded-lg text-xs font-bold transition-all ${
            page === p
              ? "bg-[#4a7c59] text-white shadow-2xs"
              : "bg-white border border-[#bfcbbd] text-[#1a1d17] hover:bg-[#f6f8df]"
          }`}
        >
          {p}
        </button>
      );
    }
    return buttons;
  };

  return (
    <div className="space-y-4 animate-in fade-in duration-200">
      {/* Top Header & Actions */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#1a1d17]">{t.ledger.title}</h2>
          <p className="text-xs text-[#78897d]">
            {totalCount} total verified transactions in database ledger
            {receiptStats.linkedCount > 0 && (
              <>
                {" "}• <span className="font-semibold text-[#2f5c40]">{receiptStats.linkedCount} linked receipts</span>
              </>
            )}
            {receiptStats.pendingReviewCount > 0 && (
              <>
                {" "}• <span className="font-semibold text-amber-700">{receiptStats.pendingReviewCount} uncertain to review</span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {receiptStats.pendingReviewCount > 0 && (
            <button
              onClick={() => {
                setFocusReviewTxId(null);
                setPickerTx(null);
                setReceiptModalMode("queue");
                setShowReceiptModal(true);
              }}
              className="py-2 px-3 bg-amber-500 text-white rounded-xl text-xs font-bold hover:bg-amber-600 transition-colors flex items-center gap-1.5 shadow-2xs"
            >
              <AlertTriangle className="w-4 h-4" />
              <span>Resolve Uncertain Receipts ({receiptStats.pendingReviewCount})</span>
            </button>
          )}

          {!isAccountant && (
            <button
              onClick={() => setShowAddModal(true)}
              className="py-2 px-3 bg-[#4a7c59] text-white rounded-xl text-xs font-bold hover:bg-[#2f5c40] transition-colors flex items-center gap-1.5 shadow-2xs"
            >
              <Plus className="w-4 h-4" />
              <span>{t.ledger.addTransaction}</span>
            </button>
          )}

          <a
            href={withBasePath("/api/closing-pack")}
            download
            className="py-2 px-3 bg-white border border-[#bfcbbd] text-[#1a1d17] rounded-xl text-xs font-bold hover:bg-[#f6f8df] transition-colors flex items-center gap-1.5 shadow-2xs"
          >
            <Download className="w-4 h-4 text-[#4a7c59]" />
            <span>{t.ledger.exportLedger}</span>
          </a>
        </div>
      </div>

      {/* Active Statement Filter Banner */}
      {statementFilter && (
        <div className="p-3 bg-[#f0f2da] border border-[#9cb19e] rounded-2xl flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 font-semibold text-[#1a1d17]">
            <Filter className="w-4 h-4 text-[#2f5c40] shrink-0" />
            <span>
              Viewing transactions linked to statement:{" "}
              <strong className="text-[#2f5c40]">{statementFilter.fileName}</strong>
            </span>
          </div>
          {onClearStatementFilter && (
            <button
              onClick={() => {
                onClearStatementFilter();
                setPage(1);
              }}
              className="px-2.5 py-1 bg-white border border-[#9cb19e] rounded-lg font-bold text-[#2f5c40] hover:bg-[#f6f8df] flex items-center gap-1 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              <span>Clear Filter</span>
            </button>
          )}
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="bg-white p-4 rounded-2xl border border-[#bfcbbd]/60 shadow-2xs space-y-3">
        {/* Quick Period Buttons + Inline Search */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => {
                setSelectedYear("All");
                setSelectedMonth("All");
                setCategoryFilter("All");
                setTypeFilter("All");
                setStatusFilter("All");
                setReceiptFilter("All");
                updateSearchQuery("");
                onClearStatementFilter?.();
                setPage(1);
              }}
              className={`px-3 py-1.5 rounded-xl border transition-colors ${
                selectedYear === "All" &&
                selectedMonth === "All" &&
                categoryFilter === "All" &&
                receiptFilter === "All" &&
                !searchQuery
                  ? "bg-[#2f5c40] text-white border-[#2f5c40]"
                  : "bg-[#f6f8df] border-[#bfcbbd] text-[#495a4f] hover:text-[#1a1d17]"
              }`}
            >
              {t.ledger.allTime}
            </button>
            <button
              onClick={() => {
                const now = new Date();
                setSelectedYear(String(now.getFullYear()));
                setSelectedMonth(String(now.getMonth() + 1).padStart(2, "0"));
                setPage(1);
              }}
              className="px-3 py-1.5 rounded-xl border bg-[#f6f8df] border-[#bfcbbd] text-[#495a4f] hover:text-[#1a1d17]"
            >
              {t.ledger.thisMonth}
            </button>
            <button
              onClick={() => {
                const now = new Date();
                setSelectedYear(String(now.getFullYear()));
                setSelectedMonth("All");
                setPage(1);
              }}
              className="px-3 py-1.5 rounded-xl border bg-[#f6f8df] border-[#bfcbbd] text-[#495a4f] hover:text-[#1a1d17]"
            >
              {t.ledger.thisYear}
            </button>
            {receiptStats.pendingReviewCount > 0 && (
              <button
                onClick={() => {
                  setReceiptFilter(receiptFilter === "uncertain" ? "All" : "uncertain");
                  setPage(1);
                }}
                className={`px-3 py-1.5 rounded-xl border transition-colors flex items-center gap-1 ${
                  receiptFilter === "uncertain"
                    ? "bg-amber-500 text-white border-amber-500"
                    : "bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100"
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Uncertain Receipts ({receiptStats.pendingReviewCount})</span>
              </button>
            )}
          </div>

          <div className="relative w-full sm:w-72 font-normal">
            <Search className="w-3.5 h-3.5 text-[#4a7c59] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => updateSearchQuery(e.target.value)}
              placeholder="Filter by merchant, statement, receipt, amount..."
              className="w-full pl-8 pr-7 py-1.5 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] text-xs font-semibold placeholder-[#78897d] focus:border-[#2f5c40] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => updateSearchQuery("")}
                aria-label="Clear filter search"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded-full text-[#78897d] hover:text-[#1a1d17] hover:bg-[#f0f2da]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Detailed Dropdown Filters */}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2 pt-1 text-xs">
          <div>
            <label className="block text-[10px] font-bold text-[#78897d] uppercase mb-1">
              {t.common.category}
            </label>
            <select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              className="w-full px-2.5 py-1.5 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold truncate shadow-2xs focus:border-[#2f5c40] focus:outline-none"
            >
              <option value="All" className="text-[#11140e] bg-white">{t.common.all} {t.common.category}</option>
              <option value="uncategorized" className="text-[#11140e] bg-white">Sem Categoria (Unassigned)</option>
              {categoriesList.map((c) => (
                <option key={c.id} value={c.id} className="text-[#11140e] bg-white">
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-[#78897d] uppercase mb-1">Receipt</label>
            <select
              value={receiptFilter}
              onChange={(e) => {
                setReceiptFilter(e.target.value);
                setPage(1);
              }}
              className="w-full px-2.5 py-1.5 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold shadow-2xs focus:border-[#2f5c40] focus:outline-none"
            >
              <option value="All" className="text-[#11140e] bg-white">All Receipts</option>
              <option value="linked" className="text-[#11140e] bg-white">Has Receipt</option>
              <option value="missing" className="text-[#11140e] bg-white">No Receipt</option>
              <option value="uncertain" className="text-[#11140e] bg-white">Needs Review</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-[#78897d] uppercase mb-1">Type</label>
            <select
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value);
                setPage(1);
              }}
              className="w-full px-2.5 py-1.5 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold shadow-2xs focus:border-[#2f5c40] focus:outline-none"
            >
              <option value="All" className="text-[#11140e] bg-white">All Types</option>
              <option value="credit" className="text-[#11140e] bg-white">{t.ledger.creditsOnly}</option>
              <option value="debit" className="text-[#11140e] bg-white">{t.ledger.debitsOnly}</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-[#78897d] uppercase mb-1">Status</label>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="w-full px-2.5 py-1.5 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold shadow-2xs focus:border-[#2f5c40] focus:outline-none"
            >
              <option value="All" className="text-[#11140e] bg-white">All Statuses</option>
              <option value="Cleared" className="text-[#11140e] bg-white">{t.ledger.cleared}</option>
              <option value="Pending" className="text-[#11140e] bg-white">{t.ledger.pending}</option>
              <option value="Flagged" className="text-[#11140e] bg-white">{t.ledger.flagged}</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-[#78897d] uppercase mb-1">Year</label>
            <select
              value={selectedYear}
              onChange={(e) => {
                setSelectedYear(e.target.value);
                setPage(1);
              }}
              className="w-full px-2.5 py-1.5 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold shadow-2xs focus:border-[#2f5c40] focus:outline-none"
            >
              <option value="All" className="text-[#11140e] bg-white">All Years</option>
              <option value="2026" className="text-[#11140e] bg-white">2026</option>
              <option value="2025" className="text-[#11140e] bg-white">2025</option>
              <option value="2024" className="text-[#11140e] bg-white">2024</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-[#78897d] uppercase mb-1">Month</label>
            <select
              value={selectedMonth}
              onChange={(e) => {
                setSelectedMonth(e.target.value);
                setPage(1);
              }}
              className="w-full px-2.5 py-1.5 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold shadow-2xs focus:border-[#2f5c40] focus:outline-none"
            >
              <option value="All" className="text-[#11140e] bg-white">All Months</option>
              {Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0")).map((m) => (
                <option key={m} value={m} className="text-[#11140e] bg-white">
                  {m}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Action feedback banner */}
      {actionBanner && (
        <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-2xl flex items-center justify-between gap-2 text-xs font-semibold text-emerald-900">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{actionBanner}</span>
          </div>
          <button
            onClick={() => setActionBanner(null)}
            className="p-1 rounded-lg hover:bg-emerald-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Bulk Selection Action Bar */}
      {!isAccountant && selectedTxIds.length > 0 && (
        <div className="p-3 bg-[#2f5c40] text-white rounded-2xl flex flex-wrap items-center justify-between gap-3 text-xs shadow-sm">
          <div className="flex items-center gap-2.5">
            <span className="px-2.5 py-0.5 rounded-full bg-[#f8fae5] text-[#2f5c40] font-black">
              {selectedTxIds.length} selected
            </span>
            <span className="text-[#f8fae5]/90 font-medium">
              Choose an action to apply across all selected ledger entries.
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openMassEditModal}
              disabled={savingBulk}
              className="px-3 py-1.5 rounded-xl bg-[#f8fae5] hover:bg-white text-[#2f5c40] font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Mass Edit ({selectedTxIds.length})</span>
            </button>
            <button
              type="button"
              onClick={handleBulkDelete}
              disabled={savingBulk}
              className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Selected</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedTxIds([])}
              className="px-2.5 py-1.5 rounded-xl border border-white/30 hover:bg-white/10 text-white font-semibold inline-flex items-center gap-1 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          </div>
        </div>
      )}

      {/* Transactions Table */}
      <div className="bg-white rounded-2xl border border-[#bfcbbd]/60 shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-[#f0f2da] border-b border-[#bfcbbd]/60 text-[#495a4f] font-bold uppercase tracking-wider text-[10px]">
                {!isAccountant && (
                  <th className="py-3 pl-3 pr-1.5 w-8">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllPage}
                      title="Select all transactions on this page"
                      className="w-4 h-4 rounded accent-[#2f5c40] cursor-pointer"
                    />
                  </th>
                )}
                <th className="py-3 px-2.5 text-left">Actions</th>
                <th className="py-3 px-2.5">Date</th>
                <th className="py-3 px-2.5">Merchant / Favorecido</th>
                <th className="py-3 px-2.5">Description</th>
                <th className="py-3 px-2.5">Category</th>
                <th className="py-3 px-2.5">Receipt</th>
                <th className="py-3 px-2.5 text-right">Amount</th>
                <th className="py-3 px-2.5 text-center">Status</th>
                <th className="py-3 px-2.5">Account</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#bfcbbd]/30 font-medium">
              {loading ? (
                <tr>
                  <td colSpan={isAccountant ? 9 : 10} className="py-12 text-center text-[#78897d]">
                    Loading transactions...
                  </td>
                </tr>
              ) : transactions.length === 0 ? (
                <tr>
                  <td colSpan={isAccountant ? 9 : 10} className="py-12 text-center text-[#78897d]">
                    {t.ledger.noTransactions}
                  </td>
                </tr>
              ) : (
                transactions.map((tx) => {
                  const isSelected = selectedTxIds.includes(tx.id);
                  return (
                  <tr
                    key={tx.id}
                    className={`transition-colors ${
                      isSelected ? "bg-[#f0f2da]/70 hover:bg-[#f0f2da]" : "hover:bg-[#f8fae5]/50"
                    }`}
                  >
                    {!isAccountant && (
                      <td className="py-2.5 pl-3 pr-1.5 w-8">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleTxSelection(tx.id)}
                          aria-label={`Select transaction ${tx.merchant}`}
                          className="w-4 h-4 rounded accent-[#2f5c40] cursor-pointer"
                        />
                      </td>
                    )}
                    <td className="py-2.5 px-2.5 whitespace-nowrap">
                      <div className="inline-flex items-center gap-0.5">
                        {!isAccountant && (
                          <>
                            <button
                              onClick={() => openEditModal(tx, false)}
                              className="p-1 rounded-lg text-[#2f5c40] hover:bg-[#f0f2da] transition-colors"
                              title="Edit transaction & assign category"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => openEditModal(tx, true)}
                              className="p-1 rounded-lg text-amber-700 hover:bg-amber-50 transition-colors"
                              title="Create auto-category rule from this transaction"
                            >
                              <Zap className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleDelete(tx.id)}
                              className="p-1 rounded-lg text-rose-600 hover:bg-rose-50 transition-colors"
                              title="Delete transaction"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        {tx.statementId && tx.statementFileName ? (
                          tx.statementHasArchive ? (
                            <button
                              type="button"
                              onClick={() => openStatementPreview(tx)}
                              title={`Preview statement: ${tx.statementFileName}`}
                              className="p-1 rounded-lg text-sky-700 hover:bg-sky-50 transition-colors"
                            >
                              <FileText className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                onSelectStatementFilter?.({
                                  id: tx.statementId,
                                  fileName: tx.statementFileName,
                                });
                                setPage(1);
                              }}
                              title={`Linked to ${tx.statementFileName} (no PDF archived yet — click to filter by this statement)`}
                              className="p-1 rounded-lg text-[#78897d] hover:bg-[#f0f2da] transition-colors"
                            >
                              <FileText className="w-3.5 h-3.5" />
                            </button>
                          )
                        ) : isAccountant ? (
                          <span className="text-[#9cb19e]">&mdash;</span>
                        ) : null}
                      </div>
                    </td>
                    <td className="py-2.5 px-2.5 whitespace-nowrap text-[#495a4f]">{tx.txDate}</td>
                    <td className="py-2.5 px-2.5 font-bold text-[#1a1d17] max-w-[150px] truncate" title={tx.merchant}>
                      {tx.merchant}
                    </td>
                    <td className="py-2.5 px-2.5 text-[#495a4f] max-w-[180px] truncate" title={tx.description}>
                      {tx.description}
                    </td>
                    <td className="py-2.5 px-2.5 whitespace-nowrap">
                      {(() => {
                        const matchedCat = categoriesList.find((c) => c.id === tx.categoryId);
                        const hasCategory = Boolean(tx.categoryId);
                        const catBg = hasCategory
                          ? matchedCat?.bgColor || tx.categoryBgColor || "#e8ead1"
                          : "#f3f4f6";
                        const catText = hasCategory
                          ? matchedCat?.textColor || tx.categoryTextColor || "#2f5c40"
                          : "#4b5563";
                        const catAccent = hasCategory
                          ? matchedCat?.color || tx.categoryColor || "#4a7c59"
                          : "#9ca3af";

                        if (!isAccountant) {
                          return (
                            <div
                              className="inline-flex items-center gap-1.5 pl-2 pr-1 py-0.5 rounded-full border max-w-[145px] transition-colors"
                              style={{
                                backgroundColor: catBg,
                                color: catText,
                                borderColor: `${catAccent}55`,
                              }}
                            >
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: catAccent }}
                              />
                              <select
                                value={tx.categoryId || ""}
                                onChange={(e) => handleQuickCategoryChange(tx.id, e.target.value)}
                                title="Quick-assign category"
                                className="bg-transparent text-[11px] font-bold max-w-[115px] truncate focus:outline-none cursor-pointer pr-1"
                                style={{ color: catText }}
                              >
                                <option value="" style={{ backgroundColor: "#ffffff", color: "#11140e" }}>
                                  Unassigned
                                </option>
                                {categoriesList.map((c) => (
                                  <option
                                    key={c.id}
                                    value={c.id}
                                    style={{ backgroundColor: "#ffffff", color: "#11140e" }}
                                  >
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          );
                        }

                        return (
                          <span
                            className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[10px] font-bold"
                            style={{
                              backgroundColor: catBg,
                              color: catText,
                              borderColor: `${catAccent}44`,
                            }}
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: catAccent }}
                            />
                            {matchedCat?.name || tx.categoryName || "Unassigned"}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="py-2.5 px-2.5 whitespace-nowrap">
                      <div className="flex flex-col items-start gap-1">
                        {tx.googleDriveUrl && tx.googleDriveFileName ? (
                          <div className="inline-flex items-center gap-1 max-w-[135px]">
                            <button
                              type="button"
                              onClick={() => openDriveReceiptPreview(tx)}
                              title={`Preview receipt: ${tx.googleDriveFileName}`}
                              className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-800 rounded-lg text-[10px] font-bold transition-colors truncate"
                            >
                              <Receipt className="w-3 h-3 shrink-0" />
                              <span className="truncate">{tx.googleDriveFileName}</span>
                            </button>
                          </div>
                        ) : null}

                        {tx.receiptReviewStatus === "pending" ? (
                          <button
                            type="button"
                            onClick={() => {
                              setFocusReviewTxId(tx.id);
                              setPickerTx(null);
                              setReceiptModalMode("queue");
                              setShowReceiptModal(true);
                            }}
                            title={tx.receiptReviewReason || "Uncertain receipt match — click to review"}
                            className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-900 rounded-lg text-[10px] font-bold transition-colors"
                          >
                            <AlertTriangle className="w-3 h-3 shrink-0 text-amber-600" />
                            <span>
                              Review ({tx.receiptReviewCandidatesCount || 1})
                            </span>
                          </button>
                        ) : !tx.googleDriveUrl && tx.type === "debit" && !isAccountant ? (
                          <button
                            type="button"
                            onClick={() => {
                              setPickerTx({
                                id: tx.id,
                                txDate: tx.txDate,
                                merchant: tx.merchant,
                                description: tx.description,
                                amountCents: Number(tx.amountCents),
                                googleDriveUrl: tx.googleDriveUrl,
                                googleDriveFileName: tx.googleDriveFileName,
                              });
                              setReceiptModalMode("picker");
                              setShowReceiptModal(true);
                            }}
                            title="Manually link a receipt from Google Drive"
                            className="inline-flex items-center gap-1 px-2 py-0.5 border border-dashed border-[#bfcbbd] hover:border-[#2f5c40] hover:bg-[#f8fae5] text-[#78897d] hover:text-[#2f5c40] rounded-lg text-[10px] font-semibold transition-colors"
                          >
                            <Link2 className="w-2.5 h-2.5" />
                            <span>Link</span>
                          </button>
                        ) : !tx.googleDriveUrl ? (
                          <span className="text-[#9cb19e]">&mdash;</span>
                        ) : null}
                      </div>
                    </td>
                    <td
                      className={`py-2.5 px-2.5 text-right font-black whitespace-nowrap ${
                        tx.amountCents >= 0 ? "text-emerald-700" : "text-rose-700"
                      }`}
                    >
                      {formatMoney(tx.amountCents)}
                    </td>
                    <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          tx.status === "Cleared"
                            ? "bg-emerald-100 text-emerald-800"
                            : tx.status === "Pending"
                            ? "bg-amber-100 text-amber-800"
                            : "bg-rose-100 text-rose-800"
                        }`}
                      >
                        {tx.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-2.5 text-[#78897d] whitespace-nowrap max-w-[110px] truncate" title={tx.accountName}>
                      {tx.accountName}
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Enhanced 10-Page Pagination Bar per User Guide */}
        <div className="p-4 bg-[#f8fae5] border-t border-[#bfcbbd]/50 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="font-semibold text-[#495a4f]">
            {t.ledger.page} <span className="text-[#1a1d17] font-bold">{page}</span> {t.ledger.of}{" "}
            <span className="text-[#1a1d17] font-bold">{totalPages}</span> ({totalCount} items)
          </div>

          <div className="flex items-center gap-1">
            {/* Start (<<) */}
            <button
              onClick={() => setPage(1)}
              disabled={page === 1}
              className="p-1.5 rounded-lg border border-[#bfcbbd] bg-white text-[#1a1d17] disabled:opacity-30 hover:bg-[#f6f8df]"
              title="First Page"
            >
              <ChevronsLeft className="w-4 h-4" />
            </button>

            {/* -10 Jump */}
            <button
              onClick={() => setPage(Math.max(1, page - 10))}
              disabled={page <= 1}
              className="px-2 py-1 rounded-lg border border-[#bfcbbd] bg-white text-xs font-bold text-[#1a1d17] disabled:opacity-30 hover:bg-[#f6f8df]"
              title="-10 Pages"
            >
              -10
            </button>

            {/* < Previous */}
            <button
              onClick={() => setPage(Math.max(1, page - 1))}
              disabled={page <= 1}
              className="p-1.5 rounded-lg border border-[#bfcbbd] bg-white text-[#1a1d17] disabled:opacity-30 hover:bg-[#f6f8df]"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            {/* 10-Page Buttons Window */}
            <div className="hidden sm:flex items-center gap-1">{renderPaginationButtons()}</div>

            {/* > Next */}
            <button
              onClick={() => setPage(Math.min(totalPages, page + 1))}
              disabled={page >= totalPages}
              className="p-1.5 rounded-lg border border-[#bfcbbd] bg-white text-[#1a1d17] disabled:opacity-30 hover:bg-[#f6f8df]"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            {/* +10 Jump */}
            <button
              onClick={() => setPage(Math.min(totalPages, page + 10))}
              disabled={page >= totalPages}
              className="px-2 py-1 rounded-lg border border-[#bfcbbd] bg-white text-xs font-bold text-[#1a1d17] disabled:opacity-30 hover:bg-[#f6f8df]"
              title="+10 Pages"
            >
              +10
            </button>

            {/* Finish (>>) */}
            <button
              onClick={() => setPage(totalPages)}
              disabled={page >= totalPages}
              className="p-1.5 rounded-lg border border-[#bfcbbd] bg-white text-[#1a1d17] disabled:opacity-30 hover:bg-[#f6f8df]"
              title="Final Page"
            >
              <ChevronsRight className="w-4 h-4" />
            </button>

            {/* Direct Jump Input ("Go to") */}
            <div className="flex items-center gap-1 ml-2">
              <input
                type="number"
                min={1}
                max={totalPages}
                value={jumpPage}
                onChange={(e) => setJumpPage(e.target.value)}
                placeholder="#"
                className="w-12 px-2 py-1 bg-white border border-[#bfcbbd] rounded-lg text-center text-xs"
              />
              <button
                onClick={() => {
                  const p = parseInt(jumpPage, 10);
                  if (p >= 1 && p <= totalPages) {
                    setPage(p);
                    setJumpPage("");
                  }
                }}
                className="px-2.5 py-1 bg-[#4a7c59] text-white rounded-lg text-xs font-bold hover:bg-[#2f5c40]"
              >
                {t.ledger.goTo}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Add Transaction Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 border border-[#bfcbbd] shadow-xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#bfcbbd]/40">
              <h3 className="font-bold text-base text-[#1a1d17]">{t.ledger.addTransaction}</h3>
              <button onClick={() => setShowAddModal(false)} className="p-1 text-[#78897d] hover:bg-gray-100 rounded-lg">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateTransaction} className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-[#495a4f] mb-1">Date</label>
                <input
                  type="date"
                  value={newTxDate}
                  onChange={(e) => setNewTxDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#bfcbbd]"
                  required
                />
              </div>

              <div>
                <label className="block font-bold text-[#495a4f] mb-1">Merchant / Favorecido</label>
                <input
                  type="text"
                  placeholder="e.g. AWS, Claro, Stripe"
                  value={newMerchant}
                  onChange={(e) => setNewMerchant(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#bfcbbd]"
                  required
                />
              </div>

              <div>
                <label className="block font-bold text-[#495a4f] mb-1">Description / Histórico</label>
                <input
                  type="text"
                  placeholder="Optional detail"
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#bfcbbd]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-bold text-[#495a4f] mb-1">Amount (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={newAmount}
                    onChange={(e) => setNewAmount(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#bfcbbd]"
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#495a4f] mb-1">Type</label>
                  <select
                    value={newType}
                    onChange={(e) => setNewType(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold"
                  >
                    <option value="debit" className="text-[#11140e] bg-white">Expense / Débito</option>
                    <option value="credit" className="text-[#11140e] bg-white">Revenue / Crédito</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-[#495a4f] mb-1">Category</label>
                <select
                  value={newCategoryId}
                  onChange={(e) => setNewCategoryId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold"
                >
                  <option value="" className="text-[#11140e] bg-white">Unassigned</option>
                  {categoriesList.map((c) => (
                    <option key={c.id} value={c.id} className="text-[#11140e] bg-white">
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#bfcbbd]/40">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 border border-[#bfcbbd] rounded-xl font-bold text-[#495a4f]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-[#4a7c59] text-white rounded-xl font-bold hover:bg-[#2f5c40]"
                >
                  Save Entry
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Transaction & Assign Category / Create Rule Modal */}
      {editingTx && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#bfcbbd] shadow-xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-[#1a1d17] flex items-center gap-2">
                <Pencil className="w-4 h-4 text-[#2f5c40]" />
                <span>Edit Transaction &amp; Category Rule</span>
              </h3>
              <button
                onClick={() => setEditingTx(null)}
                className="p-1 rounded-lg text-[#78897d] hover:bg-[#f0f2da]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#495a4f] mb-1">Date</label>
                  <input
                    type="date"
                    value={editTxDate}
                    onChange={(e) => setEditTxDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold"
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#495a4f] mb-1">Status</label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold"
                  >
                    <option value="Cleared" className="text-[#11140e] bg-white">{t.ledger.cleared}</option>
                    <option value="Pending" className="text-[#11140e] bg-white">{t.ledger.pending}</option>
                    <option value="Flagged" className="text-[#11140e] bg-white">{t.ledger.flagged}</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-[#495a4f] mb-1">Merchant / Favorecido</label>
                <input
                  type="text"
                  value={editMerchant}
                  onChange={(e) => setEditMerchant(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold"
                  required
                />
              </div>

              <div>
                <label className="block font-bold text-[#495a4f] mb-1">Description</label>
                <input
                  type="text"
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#495a4f] mb-1">Amount (BRL)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-mono font-semibold"
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#495a4f] mb-1">Type</label>
                  <select
                    value={editType}
                    onChange={(e) => setEditType(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold"
                  >
                    <option value="debit" className="text-[#11140e] bg-white">Expense / Débito</option>
                    <option value="credit" className="text-[#11140e] bg-white">Revenue / Crédito</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-[#495a4f] mb-1">Category</label>
                <select
                  value={editCategoryId}
                  onChange={(e) => setEditCategoryId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold"
                >
                  <option value="" className="text-[#11140e] bg-white">Unassigned (Sem Categoria)</option>
                  {categoriesList.map((c) => (
                    <option key={c.id} value={c.id} className="text-[#11140e] bg-white">
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-[#495a4f] mb-1">Account</label>
                <input
                  type="text"
                  value={editAccountName}
                  onChange={(e) => setEditAccountName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold"
                />
              </div>

              <div>
                <label className="block font-bold text-[#495a4f] mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Optional audit note..."
                  className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-medium"
                />
              </div>

              {/* Linked Google Drive Receipt */}
              <div className="p-3 bg-[#f0f2da]/70 border border-[#9cb19e]/60 rounded-xl flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] font-bold uppercase text-[#495a4f] mb-0.5">
                    Linked Receipt (Google Drive)
                  </div>
                  {editingTx.googleDriveUrl && editingTx.googleDriveFileName ? (
                    <button
                      type="button"
                      onClick={() => openDriveReceiptPreview(editingTx)}
                      className="text-xs font-bold text-[#2f5c40] hover:underline inline-flex items-center gap-1 max-w-full truncate"
                    >
                      <Receipt className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{editingTx.googleDriveFileName}</span>
                    </button>
                  ) : (
                    <span className="text-xs text-[#78897d]">No receipt linked yet</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const target = editingTx;
                    setEditingTx(null);
                    setPickerTx({
                      id: target.id,
                      txDate: target.txDate,
                      merchant: target.merchant,
                      description: target.description,
                      amountCents: Number(target.amountCents),
                      googleDriveUrl: target.googleDriveUrl,
                      googleDriveFileName: target.googleDriveFileName,
                    });
                    setReceiptModalMode("picker");
                    setShowReceiptModal(true);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-white border border-[#9cb19e] text-[#2f5c40] text-[11px] font-bold hover:bg-[#f8fae5] inline-flex items-center gap-1 shrink-0"
                >
                  <Link2 className="w-3 h-3" />
                  <span>{editingTx.googleDriveUrl ? "Change / Unlink" : "Link Receipt"}</span>
                </button>
              </div>

              {/* Create Auto-Category Rule Panel */}
              <div className="p-3.5 bg-[#f8fae5] border border-[#9cb19e]/70 rounded-xl space-y-3">
                <label className="flex items-center gap-2 font-bold text-[#2f5c40] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createRuleFromTx}
                    onChange={(e) => setCreateRuleFromTx(e.target.checked)}
                    className="w-4 h-4 rounded accent-[#2f5c40]"
                  />
                  <Zap className="w-3.5 h-3.5 text-amber-600" />
                  <span>Also save an automatic category rule for similar transactions</span>
                </label>

                {createRuleFromTx && (
                  <div className="space-y-2.5 pl-6">
                    {!editCategoryId && (
                      <p className="text-[11px] font-semibold text-amber-800">
                        Select a target Category above to create this rule.
                      </p>
                    )}
                    <div>
                      <label className="block text-[10px] font-bold text-[#495a4f] uppercase mb-1">
                        Rule Keyword
                      </label>
                      <input
                        type="text"
                        value={ruleKeyword}
                        onChange={(e) => setRuleKeyword(e.target.value)}
                        placeholder="e.g. CLARO RES or PG LUZ/GAS"
                        className="w-full px-2.5 py-1.5 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold"
                        required={createRuleFromTx}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-[#495a4f] uppercase mb-1">
                          Match Field
                        </label>
                        <select
                          value={ruleMatchField}
                          onChange={(e) => setRuleMatchField(e.target.value as any)}
                          className="w-full px-2.5 py-1.5 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold"
                        >
                          <option value="all" className="text-[#11140e] bg-white">All Fields</option>
                          <option value="merchant" className="text-[#11140e] bg-white">Merchant</option>
                          <option value="description" className="text-[#11140e] bg-white">Description</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-[#495a4f] uppercase mb-1">
                          Match Type
                        </label>
                        <select
                          value={ruleMatchType}
                          onChange={(e) => setRuleMatchType(e.target.value as any)}
                          className="w-full px-2.5 py-1.5 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold"
                        >
                          <option value="contains" className="text-[#11140e] bg-white">Contains</option>
                          <option value="exact" className="text-[#11140e] bg-white">Exact</option>
                          <option value="starts_with" className="text-[#11140e] bg-white">Starts With</option>
                        </select>
                      </div>
                    </div>
                    <label className="flex items-center gap-2 text-[11px] font-semibold text-[#1a1d17] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={ruleApplyExisting}
                        onChange={(e) => setRuleApplyExisting(e.target.checked)}
                        className="w-3.5 h-3.5 rounded accent-[#2f5c40]"
                      />
                      <span>Apply this rule retroactively to all matching transactions in the ledger</span>
                    </label>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#bfcbbd]/40">
                <button
                  type="button"
                  onClick={() => setEditingTx(null)}
                  className="px-4 py-2 border border-[#bfcbbd] rounded-xl font-bold text-[#495a4f]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit || (createRuleFromTx && (!editCategoryId || !ruleKeyword.trim()))}
                  className="px-4 py-2 bg-[#2f5c40] text-white rounded-xl font-bold hover:bg-[#1f3e2b] disabled:opacity-50"
                >
                  {savingEdit
                    ? "Saving..."
                    : createRuleFromTx
                    ? "Save & Create Rule"
                    : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Receipt Resolution & Manual Drive Picker Modal */}
      {showReceiptModal && (
        <ReceiptResolutionModal
          mode={receiptModalMode}
          pendingReviews={pendingReviews}
          focusTransactionId={focusReviewTxId}
          pickerTransaction={pickerTx}
          catalogCount={receiptStats.catalogCount}
          isAccountant={isAccountant}
          onClose={() => {
            setShowReceiptModal(false);
            setFocusReviewTxId(null);
            setPickerTx(null);
          }}
          onResolved={async (msg) => {
            setActionBanner(msg);
            await Promise.all([fetchReceiptSummary(), fetchTransactions()]);
          }}
        />
      )}

      {/* Mass Edit Transactions Modal */}
      {showMassEditModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#bfcbbd] shadow-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#bfcbbd]/50">
              <div>
                <h3 className="font-bold text-base text-[#1a1d17] flex items-center gap-2">
                  <Pencil className="w-4 h-4 text-[#2f5c40]" />
                  <span>Mass Edit {selectedTxIds.length} Transactions</span>
                </h3>
                <p className="text-[11px] text-[#495a4f] mt-0.5">
                  Only fields you change below will be updated. All other fields remain untouched.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMassEditModal(false)}
                className="p-1.5 rounded-lg text-[#78897d] hover:bg-[#f0f2da]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveMassEdit} className="space-y-3.5 text-xs">
              {/* Category */}
              <div>
                <label className="block font-bold text-[#495a4f] mb-1">Category</label>
                <select
                  value={bulkCategoryId}
                  onChange={(e) => setBulkCategoryId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold focus:border-[#2f5c40] focus:outline-none"
                >
                  <option value="__unchanged__" className="text-[#11140e] bg-white">
                    — Leave unchanged —
                  </option>
                  <option value="__unassign__" className="text-[#11140e] bg-white">
                    Unassign (Sem Categoria)
                  </option>
                  {categoriesList.map((c) => (
                    <option key={c.id} value={c.id} className="text-[#11140e] bg-white">
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Status & Type */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#495a4f] mb-1">Status</label>
                  <select
                    value={bulkStatus}
                    onChange={(e) => setBulkStatus(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold focus:border-[#2f5c40] focus:outline-none"
                  >
                    <option value="__unchanged__" className="text-[#11140e] bg-white">
                      — Leave unchanged —
                    </option>
                    <option value="Cleared" className="text-[#11140e] bg-white">{t.ledger.cleared}</option>
                    <option value="Pending" className="text-[#11140e] bg-white">{t.ledger.pending}</option>
                    <option value="Flagged" className="text-[#11140e] bg-white">{t.ledger.flagged}</option>
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-[#495a4f] mb-1">Type</label>
                  <select
                    value={bulkType}
                    onChange={(e) => setBulkType(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold focus:border-[#2f5c40] focus:outline-none"
                  >
                    <option value="__unchanged__" className="text-[#11140e] bg-white">
                      — Leave unchanged —
                    </option>
                    <option value="debit" className="text-[#11140e] bg-white">Expense / Débito</option>
                    <option value="credit" className="text-[#11140e] bg-white">Revenue / Crédito</option>
                  </select>
                </div>
              </div>

              {/* Account Name (opt-in) */}
              <div className="p-3 rounded-xl bg-[#f8fae5]/70 border border-[#bfcbbd]/70 space-y-2">
                <label className="flex items-center gap-2 font-bold text-[#1a1d17] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bulkChangeAccount}
                    onChange={(e) => setBulkChangeAccount(e.target.checked)}
                    className="w-4 h-4 rounded accent-[#2f5c40]"
                  />
                  <span>Change Account Name</span>
                </label>
                {bulkChangeAccount && (
                  <input
                    type="text"
                    value={bulkAccountName}
                    onChange={(e) => setBulkAccountName(e.target.value)}
                    placeholder="e.g. Caixa PJ - Conta Corrente"
                    className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold focus:border-[#2f5c40] focus:outline-none"
                    required
                  />
                )}
              </div>

              {/* Merchant Name (opt-in) */}
              <div className="p-3 rounded-xl bg-[#f8fae5]/70 border border-[#bfcbbd]/70 space-y-2">
                <label className="flex items-center gap-2 font-bold text-[#1a1d17] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bulkChangeMerchant}
                    onChange={(e) => setBulkChangeMerchant(e.target.checked)}
                    className="w-4 h-4 rounded accent-[#2f5c40]"
                  />
                  <span>Change Merchant / Favorecido</span>
                </label>
                {bulkChangeMerchant && (
                  <input
                    type="text"
                    value={bulkMerchant}
                    onChange={(e) => setBulkMerchant(e.target.value)}
                    placeholder="e.g. Claro Telecom, APSA Condomínio"
                    className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold focus:border-[#2f5c40] focus:outline-none"
                    required
                  />
                )}
              </div>

              {/* Notes */}
              <div className="space-y-2">
                <label className="block font-bold text-[#495a4f]">Notes</label>
                <select
                  value={bulkNotesMode}
                  onChange={(e) => setBulkNotesMode(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold focus:border-[#2f5c40] focus:outline-none"
                >
                  <option value="__unchanged__" className="text-[#11140e] bg-white">
                    — Leave unchanged —
                  </option>
                  <option value="append" className="text-[#11140e] bg-white">
                    Append note to existing notes
                  </option>
                  <option value="replace" className="text-[#11140e] bg-white">
                    Replace existing notes
                  </option>
                  <option value="clear" className="text-[#11140e] bg-white">
                    Clear notes
                  </option>
                </select>
                {(bulkNotesMode === "append" || bulkNotesMode === "replace") && (
                  <textarea
                    rows={2}
                    value={bulkNotesText}
                    onChange={(e) => setBulkNotesText(e.target.value)}
                    placeholder={
                      bulkNotesMode === "append"
                        ? "Text to append to each transaction's notes..."
                        : "New note text..."
                    }
                    className="w-full px-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-medium focus:border-[#2f5c40] focus:outline-none"
                    required
                  />
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#bfcbbd]/50">
                <button
                  type="button"
                  onClick={() => setShowMassEditModal(false)}
                  className="px-4 py-2 border border-[#bfcbbd] rounded-xl font-bold text-[#495a4f] hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingBulk || !hasBulkChanges}
                  className="px-4 py-2 bg-[#2f5c40] hover:bg-[#1f3e2b] text-white rounded-xl font-bold disabled:opacity-50"
                >
                  {savingBulk
                    ? "Applying..."
                    : `Apply to ${selectedTxIds.length} Transaction${selectedTxIds.length === 1 ? "" : "s"}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* In-App File Preview Modal (Receipts & Statements — no personal Google login required) */}
      <FilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />
    </div>
  );
}
