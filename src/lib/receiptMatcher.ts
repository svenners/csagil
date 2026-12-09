export interface MatchedReceiptCandidate {
  id: string;
  name: string;
  url: string;
  sourceDirectory: string;
  docDate: string; // YYYY-MM-DD
  diffDays: number;
  dayOffset: number; // Positive = receipt dated after tx, negative = receipt dated before tx
  extractedAmountCents?: number;
  isExactAmountMatch: boolean;
  amountDiffPercent?: number | null;
  score: number;
  matchReason: string;
}

export interface DriveReceiptFileItem {
  id: string;
  name: string;
  webViewLink?: string;
  modifiedTime?: string;
  mimeType?: string;
  parents?: string[];
  parentFolderName?: string;
}

export interface ParsedReceiptFile {
  id: string;
  name: string;
  baseName: string;
  url: string;
  folderName: string;
  mimeType: string | null;
  docDate: string | null; // YYYY-MM-DD
  effectiveDate: string | null; // docDate or fallback modifiedTime YYYY-MM-DD
  modifiedTime: string | null;
  extractedAmountCents: number | null;
}

export interface ReceiptMatchTransactionInput {
  id: string;
  txDate: string; // YYYY-MM-DD
  merchant: string;
  description: string;
  amountCents: number;
  type: "credit" | "debit";
  googleDriveUrl?: string | null;
  googleDriveFileName?: string | null;
  googleDriveFileId?: string | null;
}

export interface HighConfidenceReceiptMatch {
  transactionId: string;
  candidate: MatchedReceiptCandidate;
}

export interface UncertainReceiptMatch {
  transactionId: string;
  reason: string;
  candidates: MatchedReceiptCandidate[];
}

export interface BatchReceiptMatchResult {
  highConfidence: HighConfidenceReceiptMatch[];
  uncertain: UncertainReceiptMatch[];
  preservedExternalIds: string[];
  clearedExtratoIds: string[];
  unmatchedDebitIds: string[];
}

const KNOWN_EXTENSIONS_RE = /\.(pdf|png|jpg|jpeg|webp|gif|heic|tif|tiff|doc|docx|xls|xlsx|csv|txt|xml)$/i;

const MERCHANT_SYNONYM_GROUPS: string[][] = [
  ["claro", "net", "telecom"],
  ["light", "eletric", "energia", "luz"],
  ["naturgy", "ceg", "gas"],
  ["apsa", "condominio", "cond"],
  ["cury", "ccisa", "ccisa147", "ciata"],
  ["euroadmin", "europartner", "eurorio"],
  ["pis", "cofins", "coffins", "darf", "receita", "tributo", "org gov"],
  ["iptu", "darm", "prefeitura"],
  ["funesbom", "bombeiro", "incendio"],
  ["tim", "vivo", "oi"],
  ["registrobr", "registro"],
];

const GENERIC_TX_WORDS = new Set([
  "boleto",
  "payment",
  "pagamento",
  "sent",
  "transfer",
  "envio",
  "caixa",
  "banco",
  "conta",
  "utility",
  "electric",
  "agency",
  "government",
  "internet",
  "pix",
  "ted",
  "doc",
  "pag",
  "ibc",
]);

/**
 * Strips known document/image file extensions from a filename
 * without accidentally stripping numeric suffixes like "-68" in "Light Set 2026 - 178-68".
 */
export function stripExtension(name: string): string {
  return (name || "").trim().replace(KNOWN_EXTENSIONS_RE, "").trim();
}

/**
 * Extracts a Google Drive file ID from a standard Drive webViewLink URL.
 */
export function extractDriveFileIdFromUrl(url?: string | null): string | null {
  if (!url) return null;
  const match = url.match(/\/d\/([a-zA-Z0-9_-]+)/) || url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return match ? match[1] : null;
}

/**
 * Returns true if the filename refers to a bank statement (Extrato) rather than a receipt/invoice.
 */
export function isStatementExtratoFileName(fileName?: string | null): boolean {
  if (!fileName) return false;
  const low = fileName.toLowerCase();
  return low.includes("extrato") || low.includes("statement");
}

/**
 * Returns true if the transaction is an internal bank transfer, fund redemption/application,
 * or standard bank service fee that does not have an external supplier receipt/invoice.
 */
export function isInternalOrBankFeeTransaction(merchant: string, description: string): boolean {
  const text = `${merchant || ""} ${description || ""}`.toLowerCase();
  const patterns = [
    "resg aut",
    "resgate",
    "aplic aut",
    "aplic fund",
    "db t cesta",
    "db cest",
    "cesta servico",
    "mensalidade cesta",
    "tar pix",
    "tar ren",
    "tarifa",
    "manut cad",
    "doc/ted internet",
    "iof",
    "juros",
    "rendimento",
    "ted rec",
    "cred ted",
    "cred pix",
    "pix recebido",
  ];
  return patterns.some((p) => text.includes(p));
}

function parseIsoDateToUtcMs(iso: string): number | null {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const y = parseInt(m[1], 10);
  const mo = parseInt(m[2], 10);
  const d = parseInt(m[3], 10);
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return Date.UTC(y, mo - 1, d);
}

function formatDateParts(y: number, m: number, d: number): string {
  const clampedDay = Math.max(1, Math.min(31, d));
  const dt = new Date(Date.UTC(y, m - 1, clampedDay));
  // Handle invalid day like Feb 30 by rolling back to valid month end
  if (dt.getUTCMonth() !== m - 1) {
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  }
  return `${y}-${String(m).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;
}

/**
 * Parses date and monetary amount (in integer centavos) from a Drive receipt filename.
 */
export function parseReceiptFilename(file: DriveReceiptFileItem): ParsedReceiptFile {
  const name = (file.name || "").trim();
  const baseName = stripExtension(name);

  let docDate: string | null = null;
  const yyyymmdd = name.match(/^(\d{4})[-_/]?(\d{2})[-_/]?(\d{2})(?!\d)/);
  if (yyyymmdd) {
    const year = parseInt(yyyymmdd[1], 10);
    const month = parseInt(yyyymmdd[2], 10);
    const day = parseInt(yyyymmdd[3], 10) || 1;
    if (year >= 2000 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      docDate = formatDateParts(year, month, day);
    }
  }

  const modDate =
    file.modifiedTime && file.modifiedTime.length >= 10 ? file.modifiedTime.slice(0, 10) : null;
  const effectiveDate = docDate || modDate;

  let extractedAmountCents: number | null = null;

  // Pattern 1: trailing decimal amount using '-', ',', or '.' (e.g. "2189-63", "1.234,56", "27-00", "184.53")
  const decimalMatch = baseName.match(
    /(?:^|[\s_\-])R?\$?\s*(\d{1,3}(?:\.\d{3})+|\d+)[-,.](\d{2})\s*$/i
  );
  if (decimalMatch) {
    const whole = parseInt(decimalMatch[1].replace(/\./g, ""), 10);
    const dec = parseInt(decimalMatch[2], 10);
    if (!Number.isNaN(whole) && !Number.isNaN(dec)) {
      extractedAmountCents = whole * 100 + dec;
    }
  } else {
    // Pattern 2: space-separated centavos at the end (e.g. "20241216 Pix Chatuba 466 26")
    const spaceCentavosMatch = baseName.match(/(?:^|[\s_\-])(\d{1,6})\s+(\d{2})\s*$/i);
    if (spaceCentavosMatch) {
      const whole = parseInt(spaceCentavosMatch[1], 10);
      const dec = parseInt(spaceCentavosMatch[2], 10);
      if (!(whole >= 2010 && whole <= 2035)) {
        extractedAmountCents = whole * 100 + dec;
      }
    } else {
      // Pattern 3: explicit separator followed by integer amount (e.g. "- 1500", "- 0"),
      // avoiding 4-digit years (2010..2035) and standalone part numbers like "Madeira Madeira 2".
      const intMatch = baseName.match(/(?:[-_]\s*)(\d{1,7})\s*$/i);
      if (intMatch) {
        const whole = parseInt(intMatch[1], 10);
        if (!(whole >= 2010 && whole <= 2035)) {
          extractedAmountCents = whole * 100;
        }
      }
    }
  }

  return {
    id: file.id,
    name,
    baseName,
    url: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
    folderName: file.parentFolderName || "Receipts - Invoices",
    mimeType: file.mimeType || null,
    docDate,
    effectiveDate,
    modifiedTime: file.modifiedTime || null,
    extractedAmountCents,
  };
}

function tokenizeWords(text: string): Set<string> {
  const words = (text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2);
  return new Set(words);
}

function computeMerchantBonus(merchant: string, description: string, fileName: string): number {
  const txText = `${merchant || ""} ${description || ""}`
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  const fileText = (fileName || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  const txTokens = tokenizeWords(txText);
  const fileTokens = tokenizeWords(fileText);

  for (const tok of txTokens) {
    if (tok.length >= 4 && !GENERIC_TX_WORDS.has(tok) && fileTokens.has(tok)) {
      return 30;
    }
  }

  for (const group of MERCHANT_SYNONYM_GROUPS) {
    const txHit = group.some((kw) => (kw.includes(" ") ? txText.includes(kw) : txTokens.has(kw)));
    const fileHit = group.some((kw) =>
      kw.includes(" ") ? fileText.includes(kw) : fileTokens.has(kw)
    );
    if (txHit && fileHit) {
      return 25;
    }
  }

  return 0;
}

/**
 * Evaluates Drive files for matching a single financial transaction within the configured
 * day horizon (default: 90 days / 3 months).
 */
export function evaluateReceiptMatching(
  files: DriveReceiptFileItem[],
  txDateStr: string,
  txAmountCents: number,
  merchantName: string = "",
  options: {
    daysWindow?: number;
    direction?: "both" | "future" | "past";
    includeFuzzy?: boolean;
    description?: string;
  } = {}
): MatchedReceiptCandidate[] {
  const daysWindow = options.daysWindow !== undefined ? options.daysWindow : 90;
  const direction = options.direction || "both";
  const includeFuzzy = options.includeFuzzy ?? false;
  const absAmountCents = Math.abs(txAmountCents);
  const targetFloat = (absAmountCents / 100).toFixed(2);
  const txMs = parseIsoDateToUtcMs(txDateStr);
  if (txMs === null || absAmountCents === 0) return [];

  const matches: MatchedReceiptCandidate[] = [];

  for (const rawFile of files) {
    const parsed = parseReceiptFilename(rawFile);
    if (!parsed.effectiveDate) continue;

    const docMs = parseIsoDateToUtcMs(parsed.effectiveDate);
    if (docMs === null) continue;

    const dayOffset = Math.round((docMs - txMs) / (1000 * 60 * 60 * 24));
    const diffDays = Math.abs(dayOffset);

    if (direction === "future" && dayOffset < 0) continue;
    if (direction === "past" && dayOffset > 0) continue;
    if (daysWindow > 0 && daysWindow < 3650 && diffDays > daysWindow) continue;

    const amtDiff =
      parsed.extractedAmountCents !== null
        ? Math.abs(parsed.extractedAmountCents - absAmountCents)
        : null;
    const isExactAmountMatch =
      parsed.extractedAmountCents !== null && parsed.extractedAmountCents > 0 && amtDiff !== null && amtDiff <= 1;

    const amountDiffPercent =
      amtDiff !== null && absAmountCents > 0
        ? Math.round((amtDiff / absAmountCents) * 1000) / 10
        : null;

    const merchantBonus = computeMerchantBonus(
      merchantName,
      options.description || "",
      parsed.name
    );

    if (isExactAmountMatch) {
      let score = 100;
      if (diffDays === 0) score += 50;
      else if (dayOffset >= 0 && dayOffset <= 25) score += Math.max(22, 42 - dayOffset);
      else if (diffDays <= 7) score += 32;
      else if (diffDays <= 15) score += 24;
      else if (diffDays <= 31) score += 15;
      else if (diffDays <= 60) score += 6;
      else score += 1;

      if (amtDiff === 0) score += 5;
      score += merchantBonus;

      const reasons: string[] = [
        amtDiff === 0
          ? `Exact amount match (R$ ${targetFloat})`
          : `Near-exact amount match (R$0.01 diff)`,
      ];
      if (diffDays === 0) reasons.push("Same day");
      else if (dayOffset > 0) reasons.push(`Receipt dated ${diffDays}d after tx`);
      else reasons.push(`Receipt dated ${diffDays}d prior`);
      if (merchantBonus > 0) reasons.push("Merchant keyword match");

      matches.push({
        id: parsed.id,
        name: parsed.name,
        url: parsed.url,
        sourceDirectory: parsed.folderName,
        docDate: parsed.effectiveDate,
        diffDays,
        dayOffset,
        extractedAmountCents: parsed.extractedAmountCents ?? undefined,
        isExactAmountMatch: true,
        amountDiffPercent: amountDiffPercent ?? 0,
        score,
        matchReason: reasons.join(" • "),
      });
    } else if (includeFuzzy) {
      const pctRatio = amtDiff !== null && absAmountCents > 0 ? amtDiff / absAmountCents : null;
      const sameCentavos =
        parsed.extractedAmountCents !== null &&
        parsed.extractedAmountCents > 0 &&
        parsed.extractedAmountCents % 100 === absAmountCents % 100 &&
        absAmountCents % 100 !== 0 &&
        amtDiff !== null &&
        amtDiff <= 150000;

      let score = 0;
      const reasons: string[] = [];

      if (pctRatio !== null && pctRatio <= 0.12 && (parsed.extractedAmountCents ?? 0) > 0) {
        score += Math.round(75 - pctRatio * 300);
        reasons.push(`Close amount (${(pctRatio * 100).toFixed(1)}% diff — possible late fee/interest)`);
      } else if (sameCentavos && diffDays <= 30) {
        score += 45;
        reasons.push("Same centavos & close date");
      }

      if (merchantBonus > 0 && diffDays <= 45) {
        score += merchantBonus + 25;
        reasons.push("Merchant/utility keyword match");
      } else if (parsed.extractedAmountCents === null && diffDays <= 35) {
        score += 35;
        reasons.push("Receipt without filename amount near date");
      }

      if (score >= 45) {
        score += Math.max(0, 25 - Math.floor(diffDays / 2));
        if (diffDays === 0) reasons.push("Same day");
        else if (dayOffset > 0) reasons.push(`+${diffDays}d`);
        else reasons.push(`-${diffDays}d`);

        matches.push({
          id: parsed.id,
          name: parsed.name,
          url: parsed.url,
          sourceDirectory: parsed.folderName,
          docDate: parsed.effectiveDate,
          diffDays,
          dayOffset,
          extractedAmountCents: parsed.extractedAmountCents ?? undefined,
          isExactAmountMatch: false,
          amountDiffPercent,
          score,
          matchReason: reasons.join(" • "),
        });
      }
    }
  }

  matches.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.diffDays - b.diffDays));
  return matches;
}

/**
 * Performs global 1-to-1 receipt matching across a batch of transactions and Drive files
 * within a 90-day (3-month) window, classifying results into:
 * - High-confidence exact 1-to-1 matches (safe to auto-link)
 * - Uncertain / ambiguous / close-amount matches (queued for user review)
 * - Preserved valid external links (receipts outside this folder that shouldn't be erased)
 * - Legacy Extrato links that should be cleared from receipt columns
 */
export function matchReceiptsBatch(
  txs: ReceiptMatchTransactionInput[],
  files: DriveReceiptFileItem[],
  options: {
    daysWindow?: number;
    maxHighConfidenceDays?: number;
  } = {}
): BatchReceiptMatchResult {
  const daysWindow = options.daysWindow ?? 90;
  const maxHighConfidenceDays = options.maxHighConfidenceDays ?? 45;

  const debitTxs = txs.filter((tx) => tx.type === "debit" || tx.amountCents < 0);

  // Build exact-amount candidate edges for all debit transactions
  interface Edge {
    tx: ReceiptMatchTransactionInput;
    candidate: MatchedReceiptCandidate;
  }

  const allEdges: Edge[] = [];
  const txExactCandidates = new Map<string, MatchedReceiptCandidate[]>();

  for (const tx of debitTxs) {
    const exactCands = evaluateReceiptMatching(
      files,
      tx.txDate,
      tx.amountCents,
      tx.merchant,
      {
        daysWindow,
        direction: "both",
        includeFuzzy: false,
        description: tx.description,
      }
    );
    txExactCandidates.set(tx.id, exactCands);
    for (const candidate of exactCands) {
      allEdges.push({ tx, candidate });
    }
  }

  // Global greedy 1-to-1 assignment (highest score, then smallest date diff)
  allEdges.sort((a, b) =>
    b.candidate.score !== a.candidate.score
      ? b.candidate.score - a.candidate.score
      : a.candidate.diffDays - b.candidate.diffDays
  );

  const assignedTx = new Map<string, MatchedReceiptCandidate>();
  const assignedFileIds = new Set<string>();

  for (const edge of allEdges) {
    if (assignedTx.has(edge.tx.id) || assignedFileIds.has(edge.candidate.id)) continue;
    assignedTx.set(edge.tx.id, edge.candidate);
    assignedFileIds.add(edge.candidate.id);
  }

  const highConfidence: HighConfidenceReceiptMatch[] = [];
  const uncertain: UncertainReceiptMatch[] = [];
  const preservedExternalIds: string[] = [];
  const clearedExtratoIds: string[] = [];
  const unmatchedDebitIds: string[] = [];

  // Phase 1: Classify assigned exact-amount matches into high-confidence vs uncertain
  for (const tx of debitTxs) {
    const chosen = assignedTx.get(tx.id);
    if (!chosen) continue;

    const allForTx = txExactCandidates.get(tx.id) || [];
    const unclaimedOthers = allForTx.filter(
      (c) => c.id !== chosen.id && !assignedFileIds.has(c.id)
    );
    const bestUnclaimedOther = unclaimedOthers[0];

    let uncertainReason: string | null = null;
    if (chosen.diffDays > maxHighConfidenceDays) {
      uncertainReason = `Exact amount match, but receipt date is ${chosen.diffDays} days from transaction (> ${maxHighConfidenceDays}d)`;
    } else if (
      chosen.extractedAmountCents !== undefined &&
      chosen.extractedAmountCents !== Math.abs(tx.amountCents)
    ) {
      uncertainReason = "Receipt amount differs by R$0.01";
    } else if (bestUnclaimedOther && chosen.score - bestUnclaimedOther.score < 12) {
      uncertainReason = `Multiple unclaimed receipts match R$ ${(Math.abs(tx.amountCents) / 100).toFixed(2)} with close dates`;
    }

    if (uncertainReason) {
      // Release this file from auto-link so the user can explicitly confirm it
      const candidates = [chosen, ...unclaimedOthers].slice(0, 5);
      uncertain.push({
        transactionId: tx.id,
        reason: uncertainReason,
        candidates,
      });
    } else {
      highConfidence.push({
        transactionId: tx.id,
        candidate: chosen,
      });
    }
  }

  // Phase 2: Evaluate unmatched debit transactions for fuzzy/close-amount/merchant candidates
  const unclaimedFiles = files.filter((f) => !assignedFileIds.has(f.id));

  for (const tx of debitTxs) {
    if (assignedTx.has(tx.id)) continue;

    const hasValidExternalReceipt = Boolean(
      tx.googleDriveUrl && !isStatementExtratoFileName(tx.googleDriveFileName)
    );
    if (hasValidExternalReceipt) {
      preservedExternalIds.push(tx.id);
      continue;
    }

    if (tx.googleDriveUrl && isStatementExtratoFileName(tx.googleDriveFileName)) {
      clearedExtratoIds.push(tx.id);
    }

    if (isInternalOrBankFeeTransaction(tx.merchant, tx.description)) {
      continue;
    }

    const fuzzyCandidates = evaluateReceiptMatching(
      unclaimedFiles,
      tx.txDate,
      tx.amountCents,
      tx.merchant,
      {
        daysWindow,
        direction: "both",
        includeFuzzy: true,
        description: tx.description,
      }
    ).slice(0, 5);

    if (fuzzyCandidates.length > 0) {
      uncertain.push({
        transactionId: tx.id,
        reason: fuzzyCandidates[0].matchReason,
        candidates: fuzzyCandidates,
      });
    } else {
      unmatchedDebitIds.push(tx.id);
    }
  }

  // Also clear legacy Extrato links on credit transactions (bank statements belong in statementId)
  for (const tx of txs) {
    if (tx.type === "credit" || tx.amountCents >= 0) {
      if (tx.googleDriveUrl && isStatementExtratoFileName(tx.googleDriveFileName)) {
        clearedExtratoIds.push(tx.id);
      }
    }
  }

  return {
    highConfidence,
    uncertain,
    preservedExternalIds,
    clearedExtratoIds,
    unmatchedDebitIds,
  };
}
