export interface CategoryRuleItem {
  id: string;
  keyword: string;
  matchType: "contains" | "exact" | "starts_with";
  matchField?: "all" | "merchant" | "description" | "filename";
  targetCategoryId: string;
}

export type MatchedRuleField = "merchant" | "description" | "filename";

export function cleanString(val: string): string {
  return (val || "").toLowerCase().trim();
}

export function cleanFileNameForMatching(fileName: string = ""): string {
  if (!fileName) return "";
  const withoutExt = fileName.replace(/\.[a-zA-Z0-9]{2,5}$/i, "");
  return withoutExt.replace(/[_\-\.]+/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Evaluates a single category rule against a transaction and returns which field matched (if any).
 */
export function evaluateSingleCategoryRule(
  rule: CategoryRuleItem,
  merchant: string = "",
  description: string = "",
  fileName: string = ""
): { matched: boolean; matchedField: MatchedRuleField | null } {
  if (!rule || !rule.keyword || !rule.targetCategoryId) {
    return { matched: false, matchedField: null };
  }

  const cleanMerchant = cleanString(merchant);
  const cleanDesc = cleanString(description);
  const rawFileName = cleanString(fileName);
  const cleanFile = cleanString(cleanFileNameForMatching(fileName));
  const cleanKw = cleanString(rule.keyword);
  if (!cleanKw) return { matched: false, matchedField: null };

  const matchField = rule.matchField || "all";
  const checkMerchant = matchField === "all" || matchField === "merchant";
  const checkDesc = matchField === "all" || matchField === "description";
  const checkFile = matchField === "all" || matchField === "filename";

  if (rule.matchType === "exact") {
    if (checkMerchant && cleanMerchant === cleanKw) return { matched: true, matchedField: "merchant" };
    if (checkDesc && cleanDesc === cleanKw) return { matched: true, matchedField: "description" };
    if (checkFile && (rawFileName === cleanKw || cleanFile === cleanKw)) {
      return { matched: true, matchedField: "filename" };
    }
  } else if (rule.matchType === "starts_with") {
    if (checkMerchant && cleanMerchant.startsWith(cleanKw)) return { matched: true, matchedField: "merchant" };
    if (checkDesc && cleanDesc.startsWith(cleanKw)) return { matched: true, matchedField: "description" };
    if (checkFile && (rawFileName.startsWith(cleanKw) || cleanFile.startsWith(cleanKw))) {
      return { matched: true, matchedField: "filename" };
    }
  } else {
    // Default: 'contains'
    if (checkMerchant && cleanMerchant.includes(cleanKw)) return { matched: true, matchedField: "merchant" };
    if (checkDesc && cleanDesc.includes(cleanKw)) return { matched: true, matchedField: "description" };
    if (checkFile && (rawFileName.includes(cleanKw) || cleanFile.includes(cleanKw))) {
      return { matched: true, matchedField: "filename" };
    }
  }

  return { matched: false, matchedField: null };
}

/**
 * Finds matching category rule for a transaction based on merchant, description, and filename
 */
export function findMatchingCategoryRule(
  merchant: string = "",
  description: string = "",
  rules: CategoryRuleItem[] = [],
  fileName: string = ""
): string | null {
  if (!rules || rules.length === 0) return null;

  for (const rule of rules) {
    const res = evaluateSingleCategoryRule(rule, merchant, description, fileName);
    if (res.matched) return rule.targetCategoryId;
  }

  return null;
}
