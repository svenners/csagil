"use client";

import React, { useState, useEffect } from "react";
import { Tag, Zap, Plus, Trash2, CheckCircle2, Play, AlertCircle, RefreshCw, Pencil, ArrowRight, X, AlertTriangle } from "lucide-react";
import { useLanguage } from "@/lib/LanguageContext";
import { withBasePath } from "@/lib/basePath";

interface Category {
  id: string;
  name: string;
  icon?: string;
  color?: string;
  bgColor?: string;
  textColor?: string;
  monthlyBudgetCents?: number;
  description?: string;
  transactionCount?: number;
}

interface CategoryRule {
  id: string;
  keyword: string;
  matchType: string;
  matchField: string;
  targetCategoryId: string;
  priority?: number;
}

interface RulePreviewTransaction {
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
}

interface RulePreviewData {
  rule: {
    id: string;
    keyword: string;
    matchType: string;
    matchField: string;
    targetCategoryId: string;
    targetCategoryName: string;
  };
  totalMatched: number;
  alreadyAssignedCount: number;
  toChangeCount: number;
  toChange: RulePreviewTransaction[];
  overlappingRulesSummary: Array<{
    id: string;
    keyword: string;
    targetCategoryName: string;
    count: number;
  }>;
}

interface CategoriesViewProps {
  isAccountant?: boolean;
  defaultSubTab?: "categories" | "rules";
  onViewTransactionsForCategory?: (categoryId: string) => void;
}

const PRESET_COLORS = [
  { color: "#4a7c59", bgColor: "#e8ead1", textColor: "#2f5c40", label: "Sage Forest" },
  { color: "#2563eb", bgColor: "#dbeafe", textColor: "#1e40af", label: "Blue" },
  { color: "#7c3aed", bgColor: "#ede9fe", textColor: "#5b21b6", label: "Purple" },
  { color: "#ea580c", bgColor: "#ffedd5", textColor: "#9a3412", label: "Orange" },
  { color: "#059669", bgColor: "#d1fae5", textColor: "#065f46", label: "Emerald" },
  { color: "#dc2626", bgColor: "#fee2e2", textColor: "#991b1b", label: "Ruby" },
  { color: "#d97706", bgColor: "#fef3c7", textColor: "#92400e", label: "Amber" },
  { color: "#475569", bgColor: "#f1f5f9", textColor: "#334155", label: "Slate" },
];

export function CategoriesView({
  isAccountant = false,
  defaultSubTab = "categories",
  onViewTransactionsForCategory,
}: CategoriesViewProps) {
  const { t, formatMoney } = useLanguage();
  const [subTab, setSubTab] = useState<"categories" | "rules">(defaultSubTab);
  const [categoriesList, setCategoriesList] = useState<Category[]>([]);
  const [rulesList, setRulesList] = useState<CategoryRule[]>([]);
  const [uncategorizedCount, setUncategorizedCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  // Modal states
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [showRuleModal, setShowRuleModal] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);

  // Rule preview & individual run modal state
  const [previewData, setPreviewData] = useState<RulePreviewData | null>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);
  const [selectedPreviewTxIds, setSelectedPreviewTxIds] = useState<string[]>([]);

  // Category form (create & edit)
  const [catName, setCatName] = useState("");
  const [catBudget, setCatBudget] = useState("");
  const [selectedColorIndex, setSelectedColorIndex] = useState(0);

  // Rule form (create & edit)
  const [ruleKeyword, setRuleKeyword] = useState("");
  const [ruleField, setRuleField] = useState("all");
  const [ruleType, setRuleType] = useState("contains");
  const [ruleTargetCat, setRuleTargetCat] = useState("");
  const [ruleApplyExisting, setRuleApplyExisting] = useState(true);

  // Busy state
  const [submitting, setSubmitting] = useState(false);

  const openNewCategoryModal = () => {
    setEditingCategoryId(null);
    setCatName("");
    setCatBudget("");
    setSelectedColorIndex(0);
    setErrorMsg("");
    setShowCategoryModal(true);
  };

  const openEditCategoryModal = (cat: Category) => {
    setEditingCategoryId(cat.id);
    setCatName(cat.name);
    setCatBudget(
      cat.monthlyBudgetCents && cat.monthlyBudgetCents > 0
        ? (cat.monthlyBudgetCents / 100).toFixed(2)
        : ""
    );
    const matchedColorIdx = PRESET_COLORS.findIndex(
      (p) => p.color.toLowerCase() === (cat.color || "").toLowerCase()
    );
    setSelectedColorIndex(matchedColorIdx >= 0 ? matchedColorIdx : 0);
    setErrorMsg("");
    setShowCategoryModal(true);
  };

  const duplicateCategoryMatch = catName.trim()
    ? categoriesList.find(
        (c) =>
          c.name.trim().toLowerCase() === catName.trim().toLowerCase() &&
          c.id !== editingCategoryId
      )
    : undefined;

  const fetchCategoriesAndRules = async () => {
    try {
      setLoading(true);
      setErrorMsg("");
      const res = await fetch(withBasePath("/api/categories"));
      const data = await res.json();
      if (data.success) {
        setCategoriesList(data.categories || []);
        setRulesList(data.rules || []);
        setUncategorizedCount(Number(data.uncategorizedCount || 0));
        if (data.categories?.length > 0 && !ruleTargetCat) {
          setRuleTargetCat(data.categories[0].id);
        }
      } else {
        setErrorMsg(data.error || "Failed to load categories and rules");
      }
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to fetch data");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCategoriesAndRules();
  }, []);

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName.trim() || duplicateCategoryMatch) return;

    try {
      setSubmitting(true);
      setErrorMsg("");
      const preset = PRESET_COLORS[selectedColorIndex];
      const budgetCents = catBudget ? Math.round(parseFloat(catBudget.replace(",", ".")) * 100) : 0;

      const res = await fetch(withBasePath("/api/categories"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: editingCategoryId ? "update_category" : "create_category",
          id: editingCategoryId || undefined,
          name: catName.trim(),
          color: preset.color,
          bgColor: preset.bgColor,
          textColor: preset.textColor,
          monthlyBudgetCents: Number.isNaN(budgetCents) ? 0 : budgetCents,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to save category");
      }

      setCatName("");
      setCatBudget("");
      setEditingCategoryId(null);
      setShowCategoryModal(false);
      setSuccessMsg(
        editingCategoryId
          ? `Updated category "${catName.trim()}".`
          : `Created category "${catName.trim()}".`
      );
      setTimeout(() => setSuccessMsg(""), 3500);
      fetchCategoriesAndRules();
    } catch (err: any) {
      setErrorMsg(err.message || "Error saving category");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteCategory = async (id: string) => {
    if (isAccountant) return;
    if (!window.confirm(t.categories.deleteConfirm)) return;

    try {
      const res = await fetch(withBasePath(`/api/categories?categoryId=${encodeURIComponent(id)}`), {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to delete category");
      }
      setSuccessMsg(t.common.success);
      setTimeout(() => setSuccessMsg(""), 3000);
      fetchCategoriesAndRules();
    } catch (err: any) {
      setErrorMsg(err.message || "Error deleting category");
    }
  };

  const openNewRuleModal = () => {
    setEditingRuleId(null);
    setRuleKeyword("");
    setRuleField("all");
    setRuleType("contains");
    setRuleTargetCat(categoriesList[0]?.id || "");
    setRuleApplyExisting(true);
    setErrorMsg("");
    setShowRuleModal(true);
  };

  const openEditRuleModal = (rule: CategoryRule) => {
    setEditingRuleId(rule.id);
    setRuleKeyword(rule.keyword);
    setRuleField(rule.matchField || "all");
    setRuleType(
      rule.matchType === "exact" || rule.matchType === "starts_with" ? rule.matchType : "contains"
    );
    setRuleTargetCat(rule.targetCategoryId || categoriesList[0]?.id || "");
    setRuleApplyExisting(false);
    setErrorMsg("");
    setShowRuleModal(true);
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleKeyword.trim() || !ruleTargetCat) return;

    try {
      setSubmitting(true);
      setErrorMsg("");

      const res = await fetch(withBasePath("/api/categories"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: editingRuleId ? "update_rule" : "create_rule",
          id: editingRuleId || undefined,
          keyword: ruleKeyword.trim(),
          matchField: ruleField,
          matchType: ruleType,
          targetCategoryId: ruleTargetCat,
          applyToExisting: ruleApplyExisting,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to save rule");
      }

      setRuleKeyword("");
      setEditingRuleId(null);
      setShowRuleModal(false);
      setSuccessMsg(
        data.updatedCount > 0
          ? `${editingRuleId ? "Rule updated" : "Rule created"} (${data.updatedCount} transactions categorized).`
          : editingRuleId
          ? "Category rule updated."
          : t.common.success
      );
      setTimeout(() => setSuccessMsg(""), 4000);
      fetchCategoriesAndRules();
    } catch (err: any) {
      setErrorMsg(err.message || "Error saving rule");
    } finally {
      setSubmitting(false);
    }
  };

  const handlePreviewRule = async (ruleId: string) => {
    try {
      setPreviewLoadingId(ruleId);
      setErrorMsg("");
      const res = await fetch(withBasePath("/api/categories"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "preview_rule", ruleId }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to preview rule");
      }
      setPreviewData(data);
      setSelectedPreviewTxIds((data.toChange || []).map((tx: RulePreviewTransaction) => tx.id));
    } catch (err: any) {
      setErrorMsg(err.message || "Error previewing rule");
    } finally {
      setPreviewLoadingId(null);
    }
  };

  const handleApplySingleRule = async () => {
    if (!previewData || isAccountant) return;
    if (selectedPreviewTxIds.length === 0) return;

    try {
      setSubmitting(true);
      setErrorMsg("");
      const res = await fetch(withBasePath("/api/categories"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "apply_single_rule",
          ruleId: previewData.rule.id,
          transactionIds: selectedPreviewTxIds,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to apply rule");
      }
      const appliedRuleKw = previewData.rule.keyword;
      setPreviewData(null);
      setSelectedPreviewTxIds([]);
      setSuccessMsg(
        `Applied rule "${appliedRuleKw}" to ${data.updatedCount || 0} transaction${data.updatedCount === 1 ? "" : "s"}.`
      );
      setTimeout(() => setSuccessMsg(""), 5000);
      fetchCategoriesAndRules();
    } catch (err: any) {
      setErrorMsg(err.message || "Error applying rule");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteRule = async (id: string) => {
    if (isAccountant) return;
    if (!window.confirm("Delete this automated categorization rule?")) return;

    try {
      const res = await fetch(withBasePath(`/api/categories?ruleId=${encodeURIComponent(id)}`), {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to delete rule");
      }
      setSuccessMsg(t.common.success);
      setTimeout(() => setSuccessMsg(""), 3000);
      fetchCategoriesAndRules();
    } catch (err: any) {
      setErrorMsg(err.message || "Error deleting rule");
    }
  };

  const handleApplyAllRules = async () => {
    if (isAccountant) return;
    try {
      setSubmitting(true);
      setErrorMsg("");
      const res = await fetch(withBasePath("/api/categories"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "apply_rules_to_ledger" }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to run rules");
      }
      setSuccessMsg(`All rules applied! ${data.updatedCount || 0} transactions updated.`);
      setTimeout(() => setSuccessMsg(""), 5000);
    } catch (err: any) {
      setErrorMsg(err.message || "Error running rules");
    } finally {
      setSubmitting(false);
    }
  };

  const getCategoryById = (id: string) => categoriesList.find((c) => c.id === id);

  return (
    <div className="p-6 md:p-8 space-y-6">
      {/* Header & Sub-Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-black tracking-tight text-[#1e2d24]">
              {subTab === "categories" ? t.categories.title : t.rules.title}
            </h1>
          </div>
          <p className="text-sm text-[#4a5e51] mt-1">
            {subTab === "categories" ? t.categories.subtitle : t.rules.subtitle}
          </p>
        </div>

        {/* Sub-tab Switcher */}
        <div className="flex items-center gap-2 bg-[#f0f4eb] p-1.5 rounded-xl border border-[#d6dfd0] self-start sm:self-auto">
          <button
            onClick={() => setSubTab("categories")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              subTab === "categories"
                ? "bg-white text-[#2f5c40] shadow-xs"
                : "text-[#4a5e51] hover:text-[#1e2d24]"
            }`}
          >
            <Tag className="w-3.5 h-3.5" />
            {t.nav.categories}
          </button>
          <button
            onClick={() => setSubTab("rules")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              subTab === "rules"
                ? "bg-white text-[#2f5c40] shadow-xs"
                : "text-[#4a5e51] hover:text-[#1e2d24]"
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            {t.nav.rules}
          </button>
        </div>
      </div>

      {/* Notifications */}
      {successMsg && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center gap-3 text-emerald-800 text-sm font-semibold">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-center gap-3 text-rose-800 text-sm font-semibold">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* TAB 1: CATEGORIES LIST */}
      {subTab === "categories" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-[#4a5e51] uppercase tracking-wider">
                {categoriesList.length} Categories Defined
              </span>
              {uncategorizedCount > 0 && (
                onViewTransactionsForCategory ? (
                  <button
                    type="button"
                    onClick={() => onViewTransactionsForCategory("uncategorized")}
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-[11px] font-bold transition-colors"
                    title="View uncategorized transactions in ledger"
                  >
                    <span>{uncategorizedCount} uncategorized</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-bold">
                    {uncategorizedCount} uncategorized
                  </span>
                )
              )}
            </div>
            {!isAccountant && (
              <button
                onClick={openNewCategoryModal}
                className="flex items-center gap-2 px-4 py-2 bg-[#2f5c40] hover:bg-[#234530] text-white text-xs font-bold rounded-xl shadow-xs transition-colors"
              >
                <Plus className="w-4 h-4" />
                {t.categories.newCategory}
              </button>
            )}
          </div>

          {loading ? (
            <div className="p-12 text-center text-sm text-[#4a5e51]">{t.common.loading}</div>
          ) : categoriesList.length === 0 ? (
            <div className="p-12 text-center bg-[#f8fae5]/40 border border-dashed border-[#ccd9c4] rounded-2xl text-sm text-[#4a5e51]">
              {t.categories.noCategories}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              {categoriesList.map((cat) => {
                const linkedRulesCount = rulesList.filter((r) => r.targetCategoryId === cat.id).length;
                const txCount = cat.transactionCount ?? 0;
                return (
                  <div
                    key={cat.id}
                    className="p-5 bg-white border border-[#e2e8dc] rounded-2xl shadow-xs flex flex-col justify-between transition-all hover:border-[#ccd9c4]"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className="px-2.5 py-1 rounded-full text-xs font-extrabold tracking-wide inline-flex items-center gap-1.5"
                          style={{
                            backgroundColor: cat.bgColor || "#e8ead1",
                            color: cat.textColor || "#2f5c40",
                          }}
                        >
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: cat.color || "#4a7c59" }}
                          />
                          {cat.name}
                        </span>
                        {!isAccountant && (
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => openEditCategoryModal(cat)}
                              className="p-1 text-zinc-400 hover:text-[#2f5c40] transition-colors"
                              title="Edit category"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleDeleteCategory(cat.id)}
                              className="p-1 text-zinc-400 hover:text-rose-600 transition-colors"
                              title={t.common.delete}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        {onViewTransactionsForCategory && txCount > 0 ? (
                          <button
                            type="button"
                            onClick={() => onViewTransactionsForCategory(cat.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#f0f2da] hover:bg-[#e1e6c3] border border-[#9cb19e]/60 text-[#2f5c40] text-xs font-bold transition-colors"
                            title={`View ${txCount} linked transaction${txCount === 1 ? "" : "s"} in ledger`}
                          >
                            <span>
                              {txCount} {txCount === 1 ? "transaction" : "transactions"}
                            </span>
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        ) : (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-zinc-50 border border-zinc-200 text-[#4a5e51] text-xs font-semibold">
                            {txCount} {txCount === 1 ? "transaction" : "transactions"}
                          </span>
                        )}

                        {cat.monthlyBudgetCents && cat.monthlyBudgetCents > 0 ? (
                          <span className="text-xs text-[#4a5e51]">
                            <span className="font-medium">{t.categories.monthlyBudget}: </span>
                            <span className="font-bold text-[#1e2d24]">
                              {formatMoney(cat.monthlyBudgetCents)}
                            </span>
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-[#f0f4eb] flex items-center justify-between text-[11px] text-[#718576]">
                      <span>{linkedRulesCount} active {linkedRulesCount === 1 ? "rule" : "rules"}</span>
                      <span className="font-mono text-[10px] text-zinc-400">ID: {cat.id}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: RULES LIST */}
      {subTab === "rules" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-bold text-[#4a5e51] uppercase tracking-wider">
              {rulesList.length} Automated Rules
            </span>

            <div className="flex items-center gap-2">
              {!isAccountant && (
                <>
                  <button
                    onClick={handleApplyAllRules}
                    disabled={submitting || rulesList.length === 0}
                    className="flex items-center gap-2 px-3 py-2 bg-[#f0f4eb] hover:bg-[#e2ead8] text-[#2f5c40] text-xs font-bold rounded-xl border border-[#d6dfd0] transition-colors disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {t.rules.applyAll}
                  </button>
                  <button
                    onClick={openNewRuleModal}
                    className="flex items-center gap-2 px-4 py-2 bg-[#2f5c40] hover:bg-[#234530] text-white text-xs font-bold rounded-xl shadow-xs transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    {t.rules.newRule}
                  </button>
                </>
              )}
            </div>
          </div>

          {loading ? (
            <div className="p-12 text-center text-sm text-[#4a5e51]">{t.common.loading}</div>
          ) : rulesList.length === 0 ? (
            <div className="p-12 text-center bg-[#f8fae5]/40 border border-dashed border-[#ccd9c4] rounded-2xl text-sm text-[#4a5e51]">
              {t.rules.noRules}
            </div>
          ) : (
            <div className="bg-white border border-[#e2e8dc] rounded-2xl shadow-xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#f8fae5]/70 text-[#4a5e51] font-bold border-b border-[#e2e8dc]">
                    <tr>
                      <th className="p-3.5">{t.rules.keyword}</th>
                      <th className="p-3.5">{t.rules.matchField}</th>
                      <th className="p-3.5">{t.rules.matchType}</th>
                      <th className="p-3.5">{t.rules.targetCategory}</th>
                      <th className="p-3.5 text-right">{t.common.actions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f0f4eb]">
                    {rulesList.map((rule) => {
                      const targetCat = getCategoryById(rule.targetCategoryId);
                      const isPreviewing = previewLoadingId === rule.id;
                      return (
                        <tr key={rule.id} className="hover:bg-[#fbfcf7] transition-colors">
                          <td className="p-3.5 font-mono font-bold text-[#1e2d24]">
                            &ldquo;{rule.keyword}&rdquo;
                          </td>
                          <td className="p-3.5 capitalize text-[#4a5e51]">
                            {t.rules.fields[rule.matchField as keyof typeof t.rules.fields] || rule.matchField}
                          </td>
                          <td className="p-3.5 text-[#4a5e51]">
                            <span className="px-2 py-0.5 bg-zinc-100 rounded-md text-[11px] font-medium text-zinc-700">
                              {t.rules.types[rule.matchType as keyof typeof t.rules.types] || rule.matchType}
                            </span>
                          </td>
                          <td className="p-3.5">
                            {targetCat ? (
                              <span
                                className="px-2.5 py-1 rounded-full text-[11px] font-bold inline-flex items-center gap-1.5"
                                style={{
                                  backgroundColor: targetCat.bgColor || "#e8ead1",
                                  color: targetCat.textColor || "#2f5c40",
                                }}
                              >
                                <span
                                  className="w-1.5 h-1.5 rounded-full"
                                  style={{ backgroundColor: targetCat.color || "#4a7c59" }}
                                />
                                {targetCat.name}
                              </span>
                            ) : (
                              <span className="text-zinc-400 italic">Orphan ({rule.targetCategoryId})</span>
                            )}
                          </td>
                          <td className="p-3.5 text-right whitespace-nowrap">
                            {!isAccountant && (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  onClick={() => handlePreviewRule(rule.id)}
                                  disabled={isPreviewing || submitting}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#f0f4eb] hover:bg-[#e2ead8] border border-[#9cb19e]/70 text-[#2f5c40] text-[11px] font-bold transition-colors disabled:opacity-50"
                                  title="Preview matching transactions and run this rule"
                                >
                                  <Play className="w-3 h-3" />
                                  <span>{isPreviewing ? "Scanning..." : "Run Rule"}</span>
                                </button>
                                <button
                                  onClick={() => openEditRuleModal(rule)}
                                  className="p-1.5 text-zinc-400 hover:text-[#2f5c40] transition-colors"
                                  title="Edit rule"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={() => handleDeleteRule(rule.id)}
                                  className="p-1.5 text-zinc-400 hover:text-rose-600 transition-colors"
                                  title={t.common.delete}
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* MODAL: CREATE / EDIT CATEGORY */}
      {showCategoryModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl max-w-md w-full p-6 space-y-5 border border-[#e2e8dc]">
            <h2 className="text-lg font-black text-[#1e2d24]">
              {editingCategoryId ? "Edit Category" : t.categories.newCategory}
            </h2>
            <form onSubmit={handleSaveCategory} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-[#4a5e51] mb-1">
                  {t.categories.name} *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Fornecedores TI / Consultoria"
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-[#9cb19e] text-[#11140e] rounded-xl text-xs font-semibold focus:outline-hidden focus:border-[#2f5c40]"
                />
                {duplicateCategoryMatch && (
                  <div className="mt-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-900 flex items-center justify-between gap-2">
                    <span>
                      &ldquo;{duplicateCategoryMatch.name}&rdquo; already exists.
                    </span>
                    <button
                      type="button"
                      onClick={() => openEditCategoryModal(duplicateCategoryMatch)}
                      className="px-2 py-1 rounded-lg bg-amber-600 text-white text-[10px] font-bold hover:bg-amber-700 shrink-0"
                    >
                      Edit Existing
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-[#4a5e51] mb-1">
                  {t.categories.monthlyBudget} (R$)
                </label>
                <input
                  type="number"
                  step="0.01"
                  placeholder="0.00"
                  value={catBudget}
                  onChange={(e) => setCatBudget(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-[#9cb19e] text-[#11140e] rounded-xl text-xs font-semibold focus:outline-hidden focus:border-[#2f5c40]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#4a5e51] mb-2">
                  {t.categories.color}
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {PRESET_COLORS.map((preset, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setSelectedColorIndex(idx)}
                      className={`p-2 rounded-xl flex items-center justify-center border-2 transition-all ${
                        selectedColorIndex === idx
                          ? "border-[#2f5c40] scale-105 shadow-xs"
                          : "border-transparent opacity-80 hover:opacity-100"
                      }`}
                      style={{ backgroundColor: preset.bgColor }}
                    >
                      <span
                        className="w-4 h-4 rounded-full"
                        style={{ backgroundColor: preset.color }}
                      />
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowCategoryModal(false);
                    setEditingCategoryId(null);
                  }}
                  className="px-4 py-2 text-xs font-bold text-[#4a5e51] hover:text-[#1e2d24]"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={submitting || Boolean(duplicateCategoryMatch)}
                  className="px-5 py-2 bg-[#2f5c40] hover:bg-[#234530] text-white text-xs font-bold rounded-xl shadow-xs transition-colors disabled:opacity-50"
                >
                  {submitting ? t.common.loading : t.common.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: CREATE / EDIT RULE */}
      {showRuleModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl max-w-md w-full p-6 space-y-5 border border-[#e2e8dc]">
            <h2 className="text-lg font-black text-[#1e2d24]">
              {editingRuleId ? "Edit Category Rule" : t.rules.newRule}
            </h2>
            <form onSubmit={handleSaveRule} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-[#4a5e51] mb-1">
                  {t.rules.keyword} *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. AWS, POSTO, UBER, GOOGLE"
                  value={ruleKeyword}
                  onChange={(e) => setRuleKeyword(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-[#9cb19e] text-[#11140e] rounded-xl text-xs font-mono font-semibold focus:outline-hidden focus:border-[#2f5c40]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#4a5e51] mb-1">
                    {t.rules.matchField}
                  </label>
                  <select
                    value={ruleField}
                    onChange={(e) => setRuleField(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-[#9cb19e] text-[#11140e] rounded-xl text-xs font-semibold focus:outline-hidden focus:border-[#2f5c40]"
                  >
                    <option value="all" className="text-[#11140e] bg-white">{t.rules.fields.all}</option>
                    <option value="merchant" className="text-[#11140e] bg-white">{t.rules.fields.merchant}</option>
                    <option value="description" className="text-[#11140e] bg-white">{t.rules.fields.description}</option>
                    <option value="filename" className="text-[#11140e] bg-white">{t.rules.fields.filename}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#4a5e51] mb-1">
                    {t.rules.matchType}
                  </label>
                  <select
                    value={ruleType}
                    onChange={(e) => setRuleType(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-[#9cb19e] text-[#11140e] rounded-xl text-xs font-semibold focus:outline-hidden focus:border-[#2f5c40]"
                  >
                    <option value="contains" className="text-[#11140e] bg-white">{t.rules.types.contains}</option>
                    <option value="exact" className="text-[#11140e] bg-white">{t.rules.types.exact}</option>
                    <option value="starts_with" className="text-[#11140e] bg-white">{t.rules.types.starts_with}</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#4a5e51] mb-1">
                  {t.rules.targetCategory} *
                </label>
                <select
                  required
                  value={ruleTargetCat}
                  onChange={(e) => setRuleTargetCat(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-[#9cb19e] text-[#11140e] rounded-xl text-xs font-semibold focus:outline-hidden focus:border-[#2f5c40]"
                >
                  {categoriesList.map((cat) => (
                    <option key={cat.id} value={cat.id} className="text-[#11140e] bg-white">
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="applyExisting"
                  checked={ruleApplyExisting}
                  onChange={(e) => setRuleApplyExisting(e.target.checked)}
                  className="rounded border-[#d6dfd0] text-[#2f5c40] focus:ring-[#2f5c40]"
                />
                <label htmlFor="applyExisting" className="text-xs text-[#4a5e51] cursor-pointer">
                  {t.rules.applyToExisting}
                </label>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowRuleModal(false);
                    setEditingRuleId(null);
                  }}
                  className="px-4 py-2 text-xs font-bold text-[#4a5e51] hover:text-[#1e2d24]"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 bg-[#2f5c40] hover:bg-[#234530] text-white text-xs font-bold rounded-xl shadow-xs transition-colors disabled:opacity-50"
                >
                  {submitting ? t.common.loading : t.common.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: PREVIEW & RUN INDIVIDUAL RULE */}
      {previewData && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#f8fae5] rounded-2xl border border-[#9cb19e] shadow-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            {/* Header */}
            <div className="px-6 py-4 bg-white border-b border-[#bfcbbd] flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-black text-[#1e2d24] flex items-center gap-2">
                  <Play className="w-4 h-4 text-[#2f5c40]" />
                  <span>
                    Run Rule &ldquo;{previewData.rule.keyword}&rdquo;
                  </span>
                </h2>
                <p className="text-xs text-[#4a5e51] mt-0.5">
                  Match <span className="font-bold">{previewData.rule.matchType}</span> in{" "}
                  <span className="font-bold">{previewData.rule.matchField}</span> &rarr;{" "}
                  <span className="font-bold text-[#2f5c40]">
                    {previewData.rule.targetCategoryName}
                  </span>
                </p>
              </div>
              <button
                onClick={() => setPreviewData(null)}
                className="p-2 rounded-xl text-[#4a5e51] hover:bg-[#f0f2da]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {/* Summary stats */}
              <div className="grid grid-cols-3 gap-3 text-xs">
                <div className="bg-white rounded-xl border border-[#bfcbbd] p-3">
                  <div className="text-[10px] font-bold uppercase text-[#78897d]">
                    Total Matched
                  </div>
                  <div className="text-lg font-black text-[#1a1d17]">
                    {previewData.totalMatched}
                  </div>
                </div>
                <div className="bg-white rounded-xl border border-amber-300 p-3">
                  <div className="text-[10px] font-bold uppercase text-amber-800">
                    Will Be Changed
                  </div>
                  <div className="text-lg font-black text-amber-700">
                    {previewData.toChangeCount}
                  </div>
                </div>
                <div className="bg-white rounded-xl border border-emerald-200 p-3">
                  <div className="text-[10px] font-bold uppercase text-emerald-700">
                    Already Assigned
                  </div>
                  <div className="text-lg font-black text-emerald-700">
                    {previewData.alreadyAssignedCount}
                  </div>
                </div>
              </div>

              {/* Overlapping rules warning (helps identify rules that may conflict or need editing) */}
              {previewData.overlappingRulesSummary.length > 0 && (
                <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl space-y-2 text-xs">
                  <div className="flex items-center gap-2 font-bold text-amber-900">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      Other rules also match some of these transactions (review if any rule should be edited):
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {previewData.overlappingRulesSummary.map((ov) => {
                      const matchingRuleObj = rulesList.find((r) => r.id === ov.id);
                      return (
                        <div
                          key={ov.id}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-amber-200 text-[11px] font-semibold text-amber-950"
                        >
                          <span className="font-mono font-bold">&ldquo;{ov.keyword}&rdquo;</span>
                          <span className="text-[#4a5e51]">&rarr; {ov.targetCategoryName}</span>
                          <span className="text-amber-700">({ov.count})</span>
                          {matchingRuleObj && !isAccountant && (
                            <button
                              type="button"
                              onClick={() => {
                                setPreviewData(null);
                                openEditRuleModal(matchingRuleObj);
                              }}
                              className="ml-1 px-1.5 py-0.5 rounded bg-amber-100 hover:bg-amber-200 text-amber-900 text-[10px] font-bold"
                            >
                              Edit
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Transactions to change table */}
              {previewData.toChange.length === 0 ? (
                <div className="bg-white rounded-2xl border border-[#bfcbbd] p-8 text-center space-y-1">
                  <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
                  <div className="font-bold text-sm text-[#1a1d17]">
                    No transactions need changing
                  </div>
                  <p className="text-xs text-[#4a5e51]">
                    {previewData.totalMatched === 0
                      ? "No transactions in the database currently match this rule."
                      : `All ${previewData.alreadyAssignedCount} matching transactions are already assigned to "${previewData.rule.targetCategoryName}".`}
                  </p>
                </div>
              ) : (
                <div className="bg-white rounded-2xl border border-[#bfcbbd] overflow-hidden">
                  <div className="px-4 py-2.5 bg-[#f0f2da] border-b border-[#bfcbbd] flex items-center justify-between text-xs">
                    <label className="flex items-center gap-2 font-bold text-[#1e2d24] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedPreviewTxIds.length === previewData.toChange.length}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedPreviewTxIds(previewData.toChange.map((tx) => tx.id));
                          } else {
                            setSelectedPreviewTxIds([]);
                          }
                        }}
                        className="w-4 h-4 rounded accent-[#2f5c40]"
                      />
                      <span>
                        Select transactions to update ({selectedPreviewTxIds.length} of{" "}
                        {previewData.toChange.length} selected)
                      </span>
                    </label>
                  </div>

                  <div className="overflow-x-auto max-h-[42vh]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#f8fae5] text-[#495a4f] font-bold uppercase text-[10px] border-b border-[#bfcbbd]/60 sticky top-0">
                        <tr>
                          <th className="py-2.5 px-3 w-8"></th>
                          <th className="py-2.5 px-3">Date</th>
                          <th className="py-2.5 px-3">Merchant / Description</th>
                          <th className="py-2.5 px-3">Matched In</th>
                          <th className="py-2.5 px-3 text-right">Amount</th>
                          <th className="py-2.5 px-3">Category Change</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#f0f4eb]">
                        {previewData.toChange.map((tx) => {
                          const checked = selectedPreviewTxIds.includes(tx.id);
                          return (
                            <tr
                              key={tx.id}
                              className={`hover:bg-[#f8fae5]/50 ${checked ? "" : "opacity-55"}`}
                            >
                              <td className="py-2.5 px-3">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setSelectedPreviewTxIds((prev) => [...prev, tx.id]);
                                    } else {
                                      setSelectedPreviewTxIds((prev) =>
                                        prev.filter((id) => id !== tx.id)
                                      );
                                    }
                                  }}
                                  className="w-3.5 h-3.5 rounded accent-[#2f5c40]"
                                />
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap text-[#4a5e51]">
                                {tx.txDate}
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="font-bold text-[#1a1d17]">{tx.merchant}</div>
                                <div className="text-[11px] text-[#4a5e51] truncate max-w-xs">
                                  {tx.description}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <span className="px-2 py-0.5 rounded bg-zinc-100 text-zinc-700 text-[10px] font-bold uppercase">
                                  {tx.matchedField || "all"}
                                </span>
                              </td>
                              <td
                                className={`py-2.5 px-3 text-right font-bold whitespace-nowrap ${
                                  tx.amountCents >= 0 ? "text-emerald-700" : "text-rose-700"
                                }`}
                              >
                                {formatMoney(tx.amountCents)}
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5 text-[11px]">
                                  <span className="px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-700 font-semibold">
                                    {tx.currentCategoryName}
                                  </span>
                                  <ArrowRight className="w-3 h-3 text-[#2f5c40]" />
                                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 font-bold">
                                    {tx.targetCategoryName}
                                  </span>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-6 py-3.5 bg-white border-t border-[#bfcbbd] flex items-center justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setPreviewData(null)}
                className="px-4 py-2 rounded-xl border border-[#bfcbbd] font-bold text-[#4a5e51] hover:bg-gray-50"
              >
                Cancel
              </button>
              {previewData.toChange.length > 0 && !isAccountant && (
                <button
                  type="button"
                  onClick={handleApplySingleRule}
                  disabled={submitting || selectedPreviewTxIds.length === 0}
                  className="px-4 py-2 rounded-xl bg-[#2f5c40] hover:bg-[#1f3e2b] text-white font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>
                    {submitting
                      ? "Applying..."
                      : `Apply to ${selectedPreviewTxIds.length} Transaction${selectedPreviewTxIds.length === 1 ? "" : "s"}`}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
