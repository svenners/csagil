export interface StatementRecord {
  id: string;
  fileName: string;
  fileType: string;
  fileSizeBytes: number;
  sha256: string | null;
  bankName: string | null;
  accountName: string | null;
  dateFrom: string | null;
  dateTo: string | null;
  source: string;
  status: string;
  parsedCount: number;
  importedCount: number;
  duplicateCount: number;
  openingBalanceCents: number | null;
  closingBalanceCents: number | null;
  uploadedAt: string;
  hasArchive?: boolean;
  driveFileId?: string | null;
  driveUrl?: string | null;
}

export interface LedgerTxForRecon {
  id: string;
  statementId: string | null;
  txDate: string;
  amountCents: number;
  accountName: string;
}

export interface StatementReconciliation {
  statementId: string;
  fileName: string;
  accountName: string;
  dateFrom: string | null;
  dateTo: string | null;
  openingBalanceCents: number | null;
  closingBalanceCents: number | null;
  txCount: number;
  txSumCents: number;
  expectedClosingCents?: number;
  discrepancyCents?: number;
  status: "reconciled" | "discrepancy" | "partial" | "unavailable";
}

export interface ContinuityGap {
  fromStatementId: string;
  fromFileName: string;
  fromDateTo: string | null;
  fromClosingCents: number;
  toStatementId: string;
  toFileName: string;
  toDateFrom: string | null;
  toOpeningCents: number;
  gapAmountCents: number;
}

export interface AccountReconciliationSummary {
  accountName: string;
  statementCount: number;
  statementsWithBalances: number;
  earliestOpeningBalanceCents?: number;
  earliestDateFrom?: string | null;
  latestClosingBalanceCents?: number;
  latestDateTo?: string | null;
  statementDerivedCurrentBalanceCents?: number;
  calculatedCurrentBalanceCents: number;
  discrepancyCents?: number;
  discrepantStatements: StatementReconciliation[];
  continuityGaps: ContinuityGap[];
  status: "reconciled" | "discrepancy" | "partial" | "unavailable";
}

export type StatementSortField =
  | "uploadedAt"
  | "dateCoverage"
  | "fileName"
  | "account"
  | "balance"
  | "rows"
  | "status";

/**
 * Reconciles a single statement against all ledger transactions linked to it.
 * All arithmetic is performed strictly in integer centavos.
 */
export function reconcileStatement(
  stmt: StatementRecord,
  allTransactions: LedgerTxForRecon[]
): StatementReconciliation {
  const linked = allTransactions.filter((t) => t.statementId === stmt.id);
  const txSumCents = linked.reduce((acc, t) => acc + Number(t.amountCents || 0), 0);
  const accountName = stmt.accountName || "Conta Corrente";

  const hasOpening =
    typeof stmt.openingBalanceCents === "number" && Number.isFinite(stmt.openingBalanceCents);
  const hasClosing =
    typeof stmt.closingBalanceCents === "number" && Number.isFinite(stmt.closingBalanceCents);

  if (hasOpening && hasClosing) {
    const expectedClosingCents = stmt.openingBalanceCents! + txSumCents;
    const discrepancyCents = stmt.closingBalanceCents! - expectedClosingCents;
    const status = Math.abs(discrepancyCents) <= 1 ? "reconciled" : "discrepancy";
    return {
      statementId: stmt.id,
      fileName: stmt.fileName,
      accountName,
      dateFrom: stmt.dateFrom,
      dateTo: stmt.dateTo,
      openingBalanceCents: stmt.openingBalanceCents,
      closingBalanceCents: stmt.closingBalanceCents,
      txCount: linked.length,
      txSumCents,
      expectedClosingCents,
      discrepancyCents,
      status,
    };
  }

  return {
    statementId: stmt.id,
    fileName: stmt.fileName,
    accountName,
    dateFrom: stmt.dateFrom,
    dateTo: stmt.dateTo,
    openingBalanceCents: stmt.openingBalanceCents,
    closingBalanceCents: stmt.closingBalanceCents,
    txCount: linked.length,
    txSumCents,
    status: hasOpening || hasClosing ? "partial" : "unavailable",
  };
}

/**
 * Normalizes messy legacy Caixa / bank account name variants into a consistent canonical account label.
 */
export function normalizeAccountGroup(rawAccount: string | null | undefined): string {
  const raw = (rawAccount || "").trim();
  if (!raw) return "Conta Corrente";
  const upper = raw.toUpperCase();
  if (
    upper.includes("GIRO MPE") ||
    upper.includes("FIC GIRO") ||
    upper.includes("INVESTIMENTO") ||
    upper.includes("FUNDO DE INVESTIMENTO")
  ) {
    return "Caixa FIC GIRO MPE";
  }
  if (raw.includes("00001981-6")) return "Caixa Econômica Federal (00001981-6)";
  if (raw.includes("000578878585-1")) return "Caixa Econômica Federal (000578878585-1)";
  if (
    upper === "CAIXA" ||
    upper === "CAIXA BANK" ||
    upper === "CAIXA ECONÔMICA FEDERAL" ||
    upper === "CAIXA ECONOMICA FEDERAL"
  ) {
    return "Caixa Econômica Federal (000578878585-1)";
  }
  return raw;
}

/**
 * Reconciles statements grouped by account, checking internal statement balance math
 * and continuity gaps between consecutive statements.
 */
export function reconcileAccounts(
  statementsList: StatementRecord[],
  allTransactions: LedgerTxForRecon[]
): AccountReconciliationSummary[] {
  const accountSet = new Set<string>();
  for (const s of statementsList) {
    accountSet.add(normalizeAccountGroup(s.accountName));
  }

  const summaries: AccountReconciliationSummary[] = [];

  for (const acct of Array.from(accountSet).sort((a, b) => a.localeCompare(b))) {
    const acctStatements = statementsList
      .filter((s) => normalizeAccountGroup(s.accountName) === acct)
      .sort((a, b) => {
        const cmp = (a.dateFrom || "").localeCompare(b.dateFrom || "");
        return cmp === 0 ? (a.dateTo || "").localeCompare(b.dateTo || "") : cmp;
      });

    const stmtRecons = acctStatements.map((s) => reconcileStatement(s, allTransactions));
    const withBalances = acctStatements.filter(
      (s) =>
        typeof s.openingBalanceCents === "number" ||
        typeof s.closingBalanceCents === "number"
    );

    const earliestWithOpening = acctStatements.find(
      (s) => typeof s.openingBalanceCents === "number"
    );
    const latestWithClosing = [...acctStatements]
      .reverse()
      .find((s) => typeof s.closingBalanceCents === "number");

    const acctTxs = allTransactions.filter(
      (t) => normalizeAccountGroup(t.accountName) === acct
    );

    // Continuity gaps between consecutive statements
    const continuityGaps: ContinuityGap[] = [];
    for (let i = 0; i < acctStatements.length - 1; i++) {
      const prev = acctStatements[i];
      const next = acctStatements[i + 1];
      if (
        typeof prev.closingBalanceCents === "number" &&
        typeof next.openingBalanceCents === "number"
      ) {
        const gap = next.openingBalanceCents - prev.closingBalanceCents;
        if (Math.abs(gap) > 1) {
          continuityGaps.push({
            fromStatementId: prev.id,
            fromFileName: prev.fileName,
            fromDateTo: prev.dateTo,
            fromClosingCents: prev.closingBalanceCents,
            toStatementId: next.id,
            toFileName: next.fileName,
            toDateFrom: next.dateFrom,
            toOpeningCents: next.openingBalanceCents,
            gapAmountCents: gap,
          });
        }
      }
    }

    // Calculated balance from transactions
    let calculatedCurrentBalanceCents = 0;
    if (earliestWithOpening && typeof earliestWithOpening.openingBalanceCents === "number") {
      const startDate = earliestWithOpening.dateFrom || "";
      const relevantTxs = startDate ? acctTxs.filter((t) => t.txDate >= startDate) : acctTxs;
      calculatedCurrentBalanceCents =
        earliestWithOpening.openingBalanceCents +
        relevantTxs.reduce((sum, t) => sum + Number(t.amountCents || 0), 0);
    } else {
      calculatedCurrentBalanceCents = acctTxs.reduce(
        (sum, t) => sum + Number(t.amountCents || 0),
        0
      );
    }

    let statementDerivedCurrentBalanceCents: number | undefined;
    let discrepancyCents: number | undefined;
    if (latestWithClosing && typeof latestWithClosing.closingBalanceCents === "number") {
      const afterClosing = latestWithClosing.dateTo
        ? acctTxs.filter((t) => t.txDate > latestWithClosing.dateTo!)
        : [];
      statementDerivedCurrentBalanceCents =
        latestWithClosing.closingBalanceCents +
        afterClosing.reduce((sum, t) => sum + Number(t.amountCents || 0), 0);
      if (earliestWithOpening) {
        discrepancyCents = statementDerivedCurrentBalanceCents - calculatedCurrentBalanceCents;
      }
    }

    const discrepantStatements = stmtRecons.filter((r) => r.status === "discrepancy");
    let status: AccountReconciliationSummary["status"] = "unavailable";
    if (withBalances.length > 0) {
      if (
        discrepantStatements.length > 0 ||
        continuityGaps.length > 0 ||
        (typeof discrepancyCents === "number" && Math.abs(discrepancyCents) > 1)
      ) {
        status = "discrepancy";
      } else if (earliestWithOpening && latestWithClosing) {
        status = "reconciled";
      } else {
        status = "partial";
      }
    }

    summaries.push({
      accountName: acct,
      statementCount: acctStatements.length,
      statementsWithBalances: withBalances.length,
      earliestOpeningBalanceCents: earliestWithOpening?.openingBalanceCents ?? undefined,
      earliestDateFrom: earliestWithOpening?.dateFrom ?? null,
      latestClosingBalanceCents: latestWithClosing?.closingBalanceCents ?? undefined,
      latestDateTo: latestWithClosing?.dateTo ?? null,
      statementDerivedCurrentBalanceCents,
      calculatedCurrentBalanceCents,
      discrepancyCents,
      discrepantStatements,
      continuityGaps,
      status,
    });
  }

  return summaries;
}

function balanceRank(stmt: StatementRecord, recon?: StatementReconciliation): number {
  if (recon?.status === "discrepancy") return 3;
  if (recon?.status === "reconciled") return 2;
  return typeof stmt.closingBalanceCents === "number" ? 1 : 0;
}

export function sortStatements(
  statementsList: StatementRecord[],
  sortField: StatementSortField,
  sortDir: "asc" | "desc",
  reconMap: Map<string, StatementReconciliation>
): StatementRecord[] {
  const factor = sortDir === "asc" ? 1 : -1;
  const cmpStr = (a: string, b: string) =>
    a.localeCompare(b, "pt-BR", { numeric: true, sensitivity: "base" });

  return [...statementsList].sort((a, b) => {
    let diff = 0;
    switch (sortField) {
      case "uploadedAt":
        diff = (a.uploadedAt || "").localeCompare(b.uploadedAt || "");
        break;
      case "fileName":
        diff = cmpStr(a.fileName || "", b.fileName || "");
        break;
      case "account":
        diff = cmpStr(a.accountName || "", b.accountName || "");
        if (diff === 0) diff = cmpStr(a.bankName || "", b.bankName || "");
        break;
      case "dateCoverage": {
        const aEnd = a.dateTo || a.dateFrom || "";
        const bEnd = b.dateTo || b.dateFrom || "";
        diff = aEnd.localeCompare(bEnd);
        if (diff === 0) diff = (a.dateFrom || "").localeCompare(b.dateFrom || "");
        break;
      }
      case "balance": {
        const ra = reconMap.get(a.id);
        const rb = reconMap.get(b.id);
        diff = balanceRank(a, ra) - balanceRank(b, rb);
        if (diff === 0 && ra?.status === "discrepancy" && rb?.status === "discrepancy") {
          diff = Math.abs(ra.discrepancyCents || 0) - Math.abs(rb.discrepancyCents || 0);
        }
        break;
      }
      case "rows":
        diff = (a.importedCount || 0) - (b.importedCount || 0);
        if (diff === 0) diff = (a.duplicateCount || 0) - (b.duplicateCount || 0);
        break;
      case "status":
        diff = cmpStr(a.status || "", b.status || "");
        break;
    }

    if (diff !== 0) return diff * factor;
    const fallback = (b.dateTo || b.dateFrom || "").localeCompare(a.dateTo || a.dateFrom || "");
    return fallback === 0 ? cmpStr(a.fileName || "", b.fileName || "") : fallback;
  });
}
