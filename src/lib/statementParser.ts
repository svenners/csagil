import * as XLSX from "xlsx";
import { extractText } from "unpdf";

export interface ParsedTransactionRow {
  date: string; // YYYY-MM-DD
  merchant: string;
  description: string;
  amountCents: number; // positive = credit, negative = debit
  type: "credit" | "debit";
  account: string;
  rawLine?: string;
}

export function normalizeStatementLine(line: string): string {
  if (!line) return "";
  let s = line.trim();
  // Unglue date from doc number or text
  s = s.replace(/\b(\d{1,2}[\/\.-]\d{1,2}[\/\.-]\d{4})([A-Za-z0-9])/g, "$1 $2");
  // Unglue 4-8 digit doc number
  s = s.replace(/\b(\d{4,8})([A-Za-z])/g, "$1 $2");
  // Unglue amount from D/C indicator (e.g. 1.814,26D -> 1.814,26 D)
  s = s.replace(/(\d+[\.,]\d{2})([DCdc])\b/g, "$1 $2");
  s = s.replace(/\b([DCdc])(\d+[\.,]\d{2})/g, "$1 $2");
  s = s.replace(/\s*\|\s*/g, " ");
  return s;
}

export function cleanNumberCents(str: string): number {
  if (!str) return 0;
  let c = str.trim();
  const isParen = /^\(.*\)$/.test(c);
  c = c.replace(/[\$\(\)R\s€£]/g, "");
  const isTrailingMinus = c.endsWith("-");
  if (isTrailingMinus) c = c.slice(0, -1);

  if (c.includes(",") && (!c.includes(".") || c.lastIndexOf(",") > c.lastIndexOf("."))) {
    c = c.replace(/\./g, "").replace(",", ".");
  } else {
    c = c.replace(/,/g, "");
  }
  c = c.replace(/[^\d.-]/g, "");
  let num = parseFloat(c);
  if (isNaN(num)) return 0;
  if (isParen || isTrailingMinus) num = -Math.abs(num);
  return Math.round(num * 100);
}

export function cleanMerchant(desc: string): string {
  const upper = desc.toUpperCase();
  if (upper.includes("CLARO") || upper.includes("DEBITO NET") || upper.includes("NET RES")) return "Claro Telecom";
  if (upper.includes("AWS") || upper.includes("AMAZON")) return "AWS Cloud Services";
  if (upper.includes("STRIPE")) return "Stripe Payout";
  if (upper.includes("DELTA")) return "Delta Airlines";
  if (upper.includes("ADOBE")) return "Adobe Creative Cloud";
  if (upper.includes("GUSTO")) return "Gusto Payroll";
  if (upper.includes("STARBUCKS")) return "Starbucks Coffee";
  if (upper.includes("UBER")) return "Uber Technologies";
  if (upper.includes("LUZ/GAS") || upper.includes("PG LUZ") || upper.includes("ENERGIA")) return "Electric & Gas Utility";
  if (upper.includes("PAG BOLETO") || upper.includes("PG BOLETO") || upper.includes("BOLETO")) return "Boleto Payment";
  if (upper.includes("CRED PIX") || upper.includes("REC PIX")) return "Pix Payment Received";
  if (upper.includes("ENV PIX CH") || upper.includes("ENVIO PIX CH")) return "Pix Transfer Sent (Chave)";
  if (upper.includes("ENV PIX") || upper.includes("ENVIO PIX")) return "Pix Transfer Sent";
  if (upper.includes("TAR PIX") || upper.includes("TARIFA PIX")) return "Pix Fee (Caixa)";
  if (upper.includes("CRED TED") || upper.includes("TED REC")) return "TED Wire Transfer Received";
  if (upper.includes("ENV TED") || upper.includes("TED ENV")) return "TED Wire Transfer Sent";
  if (upper.includes("APLIC FUND") || upper.includes("APLICACAO")) return "Fund Investment (Aplicação)";
  if (upper.includes("RESG AUT") || upper.includes("RESGATE")) return "Fund Redemption (Resgate)";
  if (upper.includes("DB T CESTA") || upper.includes("CESTA") || upper.includes("TARIFA")) return "Caixa Service Fee (Cesta)";
  if (upper.includes("GOOGLE")) return "Google Workspace / Cloud";
  if (upper.includes("MICROSOFT")) return "Microsoft 365";
  if (upper.includes("WEWORK")) return "WeWork Office Space";
  return desc.replace(/\(Doc:?\s*\d+\)/gi, "").replace(/\b\d{6,}\b/g, "").trim() || "Bank Transaction";
}

function formatDateToIso(dateStr: string): string {
  const parts = dateStr.split(/[\/\.-]/);
  if (parts.length === 3) {
    if (parts[0].length === 4) {
      // YYYY-MM-DD
      return `${parts[0]}-${parts[1].padStart(2, "0")}-${parts[2].padStart(2, "0")}`;
    }
    // DD/MM/YYYY
    const d = parts[0].padStart(2, "0");
    const m = parts[1].padStart(2, "0");
    const y = parts[2].length === 2 ? `20${parts[2]}` : parts[2];
    return `${y}-${m}-${d}`;
  }
  return new Date().toISOString().split("T")[0];
}

export interface ParsedStatementResult {
  bankName: string;
  account: string;
  transactions: ParsedTransactionRow[];
  openingBalanceCents?: number | null;
  closingBalanceCents?: number | null;
  isScannedPdf?: boolean;
}

function extractSignedBalanceCents(line: string): number | null {
  // Strip leading date (DD/MM/YYYY) and 4-8 digit doc numbers (e.g. 000000) so only monetary values remain
  const stripped = line
    .replace(/^\s*\d{1,2}[\/\.-]\d{1,2}[\/\.-]\d{2,4}\s+/, "")
    .replace(/\b0{4,8}\b/g, "");

  // Match all decimal monetary values with optional trailing D/C indicator
  const matches = Array.from(
    stripped.matchAll(/([\+\-\(]?\d{1,3}(?:[\.,]\d{3})*[\.,]\d{2}[\-\)]?)\s*([DCdc])?\b/g)
  );
  if (matches.length === 0) return null;

  const parsed = matches.map((m) => {
    const raw = cleanNumberCents(m[1]);
    const dc = (m[2] || "").toUpperCase();
    if (dc === "D") return -Math.abs(raw);
    if (dc === "C") return Math.abs(raw);
    return raw;
  });

  // Caixa sometimes puts real balance in col 1 and 0,00 in col 2 (e.g. "SALDO ANTERIOR 1.445,04 C 0,00 C")
  // or 0,00 in col 1 and real balance in col 2 (e.g. "SALDO ANTERIOR 0,00 1.811,22 C").
  // Prefer the last non-zero value; fall back to 0 if all values are 0.
  for (let i = parsed.length - 1; i >= 0; i--) {
    if (parsed[i] !== 0) return parsed[i];
  }
  return parsed[parsed.length - 1];
}

export function parseStatementText(
  fileContent: string,
  fileName: string = "Statement"
): ParsedStatementResult {
  const results: ParsedTransactionRow[] = [];
  let bankName = "Bank Account";
  let account = fileName.replace(/\.[^/.]+$/, "");
  let openingBalanceCents: number | null = null;
  let closingBalanceCents: number | null = null;

  const contaMatch = fileContent.match(/Conta:\s*([^\r\n]+)/i);
  if (contaMatch && contaMatch[1].trim()) {
    account = contaMatch[1].trim();
  }

  const upper = fileContent.toUpperCase();
  if (
    upper.includes("CAIXA") ||
    upper.includes("GERENCIADOR CAIXA") ||
    upper.includes("EXTRATO POR PERÍODO") ||
    upper.includes("EXTRATO POR PERIODO") ||
    account.includes("000578878585-1") ||
    account.includes("00001981-6")
  ) {
    bankName = "Caixa Econômica Federal";
  } else if (upper.includes("BRADESCO")) {
    bankName = "Banco Bradesco";
  } else if (upper.includes("ITAU") || upper.includes("ITAÚ")) {
    bankName = "Banco Itaú";
  } else if (upper.includes("BANCO DO BRASIL") || upper.includes("BB S.A.")) {
    bankName = "Banco do Brasil";
  } else if (upper.includes("SANTANDER")) {
    bankName = "Banco Santander";
  } else if (upper.includes("NUBANK")) {
    bankName = "Nubank";
  }

  // 1. OFX Parsing
  if (fileContent.includes("<STMTTRN>") || fileContent.includes("<OFX>")) {
    const balMatch = fileContent.match(/<LEDGERBAL>[\s\S]*?<BALAMT>\s*([^\r\n<]+)/i);
    if (balMatch) {
      closingBalanceCents = cleanNumberCents(balMatch[1]);
    }
    const trnRegex = /<STMTTRN>([\s\S]*?)<\/STMTTRN>/gi;
    let match;
    while ((match = trnRegex.exec(fileContent)) !== null) {
      const block = match[1];
      const dateMatch = block.match(/<DTPOSTED>\s*(\d{4})(\d{2})(\d{2})/i);
      const amtMatch = block.match(/<TRNAMT>\s*([^\r\n<]+)/i);
      const memoMatch = block.match(/<(?:MEMO|NAME)>\s*([^\r\n<]+)/i);
      const docMatch = block.match(/<(?:CHECKNUM|FITID)>\s*([^\r\n<]+)/i);

      if (amtMatch && dateMatch) {
        const cents = cleanNumberCents(amtMatch[1]);
        if (Math.abs(cents) > 0) {
          const isoDate = `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`;
          const desc = memoMatch ? memoMatch[1].trim() : "OFX Transaction";
          const docNo = docMatch ? docMatch[1].trim() : "";
          const isCredit = cents > 0;
          results.push({
            date: isoDate,
            merchant: cleanMerchant(desc),
            description: `${desc}${docNo ? ` (Doc: ${docNo})` : ""}`,
            amountCents: isCredit ? Math.abs(cents) : -Math.abs(cents),
            type: isCredit ? "credit" : "debit",
            account,
          });
        }
      }
    }
    if (results.length > 0) {
      return { bankName, account, transactions: results, openingBalanceCents, closingBalanceCents };
    }
  }

  // 2. Line-by-line bank statement parsing
  const rawLines = fileContent.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const lines = rawLines.map((l) => normalizeStatementLine(l)).filter(Boolean);

  const extratoLineRegex =
    /^(\d{1,2}[\/\.-]\d{1,2}[\/\.-]\d{2,4})\s+(?:(\d{4,8})\s+)?(.+?)\s+([R\$\s]*[\+\-\(]?[\d\.,]+[\-\)]?)\s*([DCdc])?(?:\s+([R\$\s]*[\d\.,]+)\s*([DCdc])?)?$/;
  const standardDateRegex =
    /^(\d{1,4}[-\/\.]\d{1,2}[-\/\.]\d{1,4})\s+(.+?)\s+([\+\-\(]?[\$R€£\s]*[\d\.,]+[\-\)]?)\s*([DCdc])?$/;

  let lastRunningBalanceCents: number | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const uLine = line.toUpperCase();

    // Capture opening / closing balances from statement summary lines before skipping them
    if (
      uLine.includes("SALDO ANTERIOR") ||
      uLine.includes("SALDO INICIAL") ||
      uLine.includes("OPENING BALANCE") ||
      uLine.includes("STARTING BALANCE")
    ) {
      const bal = extractSignedBalanceCents(line);
      if (bal !== null && openingBalanceCents === null) openingBalanceCents = bal;
      continue;
    }

    if (
      uLine.includes("SALDO FINAL") ||
      uLine.includes("SALDO ATUAL") ||
      uLine.includes("CLOSING BALANCE") ||
      uLine.includes("ENDING BALANCE")
    ) {
      const bal = extractSignedBalanceCents(line);
      if (bal !== null) closingBalanceCents = bal;
      continue;
    }

    if (uLine.includes("SALDO DIA")) {
      const bal = extractSignedBalanceCents(line);
      if (bal !== null) lastRunningBalanceCents = bal;
      continue;
    }

    if (
      uLine.includes("TOTAL DE DEBITOS") ||
      uLine.includes("TOTAL DE CREDITOS") ||
      uLine.includes("NR. DOC.") ||
      uLine.includes("DATA MOV.") ||
      uLine.includes("HISTÓRICO") ||
      uLine.includes("HISTORICO")
    ) {
      continue;
    }

    // Extrato line match
    const exMatch = line.match(extratoLineRegex);
    if (exMatch) {
      const [, dateStr, docNo, descRaw, amountStr, dcType, runBalStr, runBalDc] = exMatch;
      const desc = descRaw.trim();
      const cents = cleanNumberCents(amountStr);
      if (Math.abs(cents) > 0) {
        const dcUpper = (dcType || "").toUpperCase();
        let isCredit = false;
        if (dcUpper === "C") isCredit = true;
        else if (dcUpper === "D") isCredit = false;
        else if (desc.toUpperCase().includes("CRED") || desc.toUpperCase().includes("REC PIX")) isCredit = true;

        const finalCents = isCredit ? Math.abs(cents) : -Math.abs(cents);
        if (runBalStr) {
          const rb = cleanNumberCents(runBalStr);
          const signedRb = (runBalDc || "").toUpperCase() === "D" ? -Math.abs(rb) : Math.abs(rb);
          lastRunningBalanceCents = signedRb;
        }
        results.push({
          date: formatDateToIso(dateStr),
          merchant: cleanMerchant(desc),
          description: `${desc}${docNo ? ` (Doc: ${docNo})` : ""}`,
          amountCents: finalCents,
          type: isCredit ? "credit" : "debit",
          account,
        });
        continue;
      }
    }

    // Standard CSV / Date format
    if (line.includes(",") || line.includes(";") || line.includes("\t")) {
      const sep = line.includes("\t") ? "\t" : line.includes(";") && !line.includes(",") ? ";" : ",";
      const cols = line.split(sep).map((c) => c.trim().replace(/^["']|["']$/g, ""));
      if (cols.length >= 3) {
        const [cDate, cDesc, cAmt] = cols;
        const parsedCents = cleanNumberCents(cAmt);
        if (cDate.match(/\d{1,4}[-\/\.]\d{1,2}[-\/\.]\d{1,4}/) && Math.abs(parsedCents) > 0) {
          const isCredit = parsedCents > 0;
          results.push({
            date: formatDateToIso(cDate),
            merchant: cleanMerchant(cDesc),
            description: cDesc,
            amountCents: isCredit ? Math.abs(parsedCents) : -Math.abs(parsedCents),
            type: isCredit ? "credit" : "debit",
            account,
          });
          continue;
        }
      }
    }

    // General date regex
    const stdMatch = line.match(standardDateRegex);
    if (stdMatch) {
      const [, dateStr, descRaw, amountStr, dcType] = stdMatch;
      const desc = descRaw.trim();
      const cents = cleanNumberCents(amountStr);
      if (Math.abs(cents) > 0 && desc.length > 2) {
        const isCredit = (dcType || "").toUpperCase() === "C" || cents > 0;
        results.push({
          date: formatDateToIso(dateStr),
          merchant: cleanMerchant(desc),
          description: desc,
          amountCents: isCredit ? Math.abs(cents) : -Math.abs(cents),
          type: isCredit ? "credit" : "debit",
          account,
        });
      }
    }
  }

  if (closingBalanceCents === null && lastRunningBalanceCents !== null) {
    closingBalanceCents = lastRunningBalanceCents;
  }

  return { bankName, account, transactions: results, openingBalanceCents, closingBalanceCents };
}

function parseBrlSignedCents(raw: string): number | null {
  const m = raw.trim().match(/^([+-]?)([\d.,]+)\s*([CD])?$/i);
  if (!m) return null;
  const signPrefix = m[1];
  const numStr = m[2];
  const dc = (m[3] || "").toUpperCase();
  let normalized = numStr;
  if (numStr.includes(",") && numStr.includes(".")) {
    normalized = numStr.replace(/\./g, "").replace(",", ".");
  } else if (numStr.includes(",")) {
    normalized = numStr.replace(",", ".");
  }
  const val = parseFloat(normalized);
  if (isNaN(val)) return null;
  let cents = Math.round(Math.abs(val) * 100);
  if (dc === "D" || signPrefix === "-") cents = -cents;
  return cents;
}

/**
 * Parses Brazilian CAIXA Investment Fund statements (Extrato Fundo de Investimento, e.g. CAIXA FIC GIRO MPE)
 * including Rendimento Bruto no Mês, Resgates, Aplicações, IRRF, IOF, and Taxa de Saída
 * so openingBalance + sum(transactions) === closingBalance (0 discrepancy).
 */
export function parseCaixaInvestmentText(
  text: string,
  fileName: string
): ParsedStatementResult | null {
  const upper = text.toUpperCase();
  const isInvestment =
    upper.includes("EXTRATO FUNDO DE INVESTIMENTO") ||
    upper.includes("FIC GIRO MPE") ||
    (upper.includes("RESUMO DA MOVIMENTA") && upper.includes("RENDIMENTO BRUTO"));

  if (!isInvestment) return null;

  const account = "Caixa FIC GIRO MPE";
  const bankName = "Caixa Econômica Federal";

  // Extract Mês/Ano (e.g. 01/2026) and closing Cota date (e.g. 30/01/2026)
  let year = new Date().getFullYear();
  let month = new Date().getMonth() + 1;

  const mesAnoMatch =
    text.match(/M[êe]s\/Ano[^\d]*(\d{2})\/(\d{4})/i) ||
    text.match(/\b(0[1-9]|1[0-2])\/(20\d{2})\b/);
  if (mesAnoMatch) {
    month = parseInt(mesAnoMatch[1], 10);
    year = parseInt(mesAnoMatch[2], 10);
  } else {
    const fnMatch = fileName.match(/(20\d{2})(0[1-9]|1[0-2])/);
    if (fnMatch) {
      year = parseInt(fnMatch[1], 10);
      month = parseInt(fnMatch[2], 10);
    }
  }

  const lastDay = new Date(year, month, 0).getDate();
  let closingDateIso = `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  const cotaDates = Array.from(text.matchAll(/(\d{2})\/(\d{2})\/(20\d{2})/g));
  for (const m of cotaDates) {
    const d = parseInt(m[1], 10);
    const mo = parseInt(m[2], 10);
    const yr = parseInt(m[3], 10);
    if (yr === year && mo === month) {
      closingDateIso = `${yr}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }

  const extractSummaryCents = (labelRegex: RegExp): number | null => {
    const m = text.match(labelRegex);
    if (!m?.[1]) return null;
    return parseBrlSignedCents(m[1]);
  };

  const openingBalanceCents = extractSummaryCents(/Saldo Anterior[^\d+-]*([+-]?[\d.,]+\s*[CD]?)/i);
  const closingBalanceCents = extractSummaryCents(/Saldo Bruto\*?[^\d+-]*([+-]?[\d.,]+\s*[CD]?)/i);
  const rendimentoCents = extractSummaryCents(/Rendimento Bruto no M[êe]s[^\d+-]*([+-]?[\d.,]+\s*[CD]?)/i);
  const summaryAplicacoesCents = extractSummaryCents(/Aplica[çc][õo]es[^\d+-]*([+-]?[\d.,]+\s*[CD]?)/i);
  const summaryResgatesCents = extractSummaryCents(/Resgates[^\d+-]*([+-]?[\d.,]+\s*[CD]?)/i);
  const summaryIrrfCents = extractSummaryCents(/IRRF[^\d+-]*([+-]?[\d.,]+\s*[CD]?)/i);
  const summaryIofCents = extractSummaryCents(/IOF[^\d+-]*([+-]?[\d.,]+\s*[CD]?)/i);
  const summaryTaxaCents = extractSummaryCents(/Taxa de Sa[íi]da[^\d+-]*([+-]?[\d.,]+\s*[CD]?)/i);

  const txs: ParsedTransactionRow[] = [];

  const detailSplit = text.split(/Movimenta[çc][ãa]o Detalhada/i);
  let foundDetailedMovements = false;

  if (detailSplit.length > 1) {
    const detailText = detailSplit[1].split(/Dados de Tributa[çc][ãa]o|Informa[çc][õo]es ao Cotista/i)[0] || "";
    const detailLines = detailText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    let currentDateIso = closingDateIso;

    for (const line of detailLines) {
      if (/^Data\b/i.test(line) || /^Hist[óo]rico\b/i.test(line)) continue;

      const datePrefix = line.match(/^(\d{2})\s*\/\s*(\d{2})(?:\/(\d{4}))?\s+(.+)$/);
      let rest = line;
      if (datePrefix) {
        const dd = datePrefix[1];
        const mm = datePrefix[2];
        const yyyy = datePrefix[3] || String(year);
        currentDateIso = `${yyyy}-${mm}-${dd}`;
        rest = datePrefix[4].trim();
      }

      const rowMatch = rest.match(
        /^(RESGATE|APLICA[ÇC][ÃA]O|IRRF|IOF|TAXA DE SA[ÍI]DA|RENDIMENTO[^\d]*)\s+([+-]?[\d.,]+\s*[CD]?)/i
      );
      if (!rowMatch) continue;

      const rawLabel = rowMatch[1].trim().toUpperCase();
      let cents = parseBrlSignedCents(rowMatch[2]);
      if (cents === null || cents === 0) continue;

      if (
        (rawLabel.startsWith("RESGATE") ||
          rawLabel === "IRRF" ||
          rawLabel === "IOF" ||
          rawLabel.startsWith("TAXA")) &&
        cents > 0
      ) {
        cents = -cents;
      }

      foundDetailedMovements = true;
      txs.push({
        date: currentDateIso,
        merchant: `${rawLabel} — ${account}`,
        description: `${rawLabel} (${account})`,
        amountCents: cents,
        type: cents >= 0 ? "credit" : "debit",
        account,
      });
    }
  }

  if (!foundDetailedMovements) {
    if (summaryAplicacoesCents && summaryAplicacoesCents !== 0) {
      const c = Math.abs(summaryAplicacoesCents);
      txs.push({
        date: closingDateIso,
        merchant: `APLICAÇÃO — ${account}`,
        description: `Aplicações no mês (${account})`,
        amountCents: c,
        type: "credit",
        account,
      });
    }
    if (summaryResgatesCents && summaryResgatesCents !== 0) {
      const c = -Math.abs(summaryResgatesCents);
      txs.push({
        date: closingDateIso,
        merchant: `RESGATE — ${account}`,
        description: `Resgates no mês (${account})`,
        amountCents: c,
        type: "debit",
        account,
      });
    }
    if (summaryIrrfCents && summaryIrrfCents !== 0) {
      const c = -Math.abs(summaryIrrfCents);
      txs.push({
        date: closingDateIso,
        merchant: `IRRF — ${account}`,
        description: `IRRF Retido (${account})`,
        amountCents: c,
        type: "debit",
        account,
      });
    }
    if (summaryIofCents && summaryIofCents !== 0) {
      const c = -Math.abs(summaryIofCents);
      txs.push({
        date: closingDateIso,
        merchant: `IOF — ${account}`,
        description: `IOF Retido (${account})`,
        amountCents: c,
        type: "debit",
        account,
      });
    }
    if (summaryTaxaCents && summaryTaxaCents !== 0) {
      const c = -Math.abs(summaryTaxaCents);
      txs.push({
        date: closingDateIso,
        merchant: `TAXA DE SAÍDA — ${account}`,
        description: `Taxa de Saída (${account})`,
        amountCents: c,
        type: "debit",
        account,
      });
    }
  }

  if (rendimentoCents && rendimentoCents !== 0) {
    txs.push({
      date: closingDateIso,
      merchant: `Rendimento Bruto — ${account}`,
      description: `Rendimento Bruto no Mês (${String(month).padStart(2, "0")}/${year})`,
      amountCents: rendimentoCents,
      type: rendimentoCents >= 0 ? "credit" : "debit",
      account,
    });
  }

  return {
    bankName,
    account,
    transactions: txs,
    openingBalanceCents,
    closingBalanceCents,
  };
}

async function tryParsePdfWithGemini(
  buffer: Buffer | Uint8Array,
  fileName: string
): Promise<ParsedStatementResult | null> {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) return null;

  try {
    const { GoogleGenAI } = await import("@google/genai");
    const ai = new GoogleGenAI({ apiKey });
    const base64Pdf = Buffer.from(buffer).toString("base64");

    const prompt = `Extract all transactions and statement balances from this Brazilian bank or investment fund statement PDF.
Return ONLY valid JSON with this exact shape:
{
  "bankName": "string",
  "account": "string",
  "openingBalance": number or null (in major currency units, e.g. 46053.28, negative if debit),
  "closingBalance": number or null (in major currency units, e.g. 45663.38, negative if debit),
  "transactions": [
    {
      "date": "YYYY-MM-DD",
      "description": "string",
      "amount": number (positive for credit/inflow, negative for debit/outflow)
    }
  ]
}

Important rules:
1. Do NOT include SALDO ANTERIOR, SALDO DIA, SALDO ATUAL, or SALDO BRUTO lines as transactions.
2. If this is a Brazilian Investment Fund statement ("Extrato Fundo de Investimento", e.g. "CAIXA FIC GIRO MPE"):
   - Set "account" to "Caixa FIC GIRO MPE" (if it is CAIXA FIC GIRO MPE) or the fund's short name.
   - Set "openingBalance" to "Saldo Anterior" and "closingBalance" to "Saldo Bruto*".
   - Include ALL non-zero movements from "Movimentação Detalhada" (APLICAÇÃO positive, RESGATE negative, IRRF negative, IOF negative, Taxa de Saída negative), inferring the year from "Mês/Ano".
   - ALSO include "Rendimento Bruto no Mês" (from "Resumo da Movimentação", positive if C / negative if D) dated to the closing "Cota em" date (or last day of Mês/Ano) with description "Rendimento Bruto no Mês".
   - Do NOT duplicate RESGATE/IRRF/IOF from "Resumo da Movimentação" if already extracted from "Movimentação Detalhada".
   - Verify that openingBalance + sum(transactions.amount) equals closingBalance.`;

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [
        {
          role: "user",
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType: "application/pdf",
                data: base64Pdf,
              },
            },
          ],
        },
      ],
      config: {
        responseMimeType: "application/json",
      },
    });

    const rawText = response.text || "";
    const parsed = JSON.parse(rawText);
    if (!parsed || !Array.isArray(parsed.transactions)) return null;

    const lowerFile = fileName.toLowerCase();
    const isInvestmentName =
      lowerFile.includes("investimento") ||
      lowerFile.includes("giro") ||
      String(parsed.account || "").toUpperCase().includes("GIRO MPE") ||
      String(parsed.account || "").toUpperCase().includes("INVESTIMENTO");

    const account = isInvestmentName
      ? "Caixa FIC GIRO MPE"
      : parsed.account || fileName.replace(/\.[^/.]+$/, "");
    const txs: ParsedTransactionRow[] = parsed.transactions
      .filter((t: any) => t && t.date && typeof t.amount === "number" && t.amount !== 0)
      .map((t: any) => {
        const cents = Math.round(t.amount * 100);
        const desc = String(t.description || "Bank Transaction").trim();
        return {
          date: formatDateToIso(String(t.date)),
          merchant: cleanMerchant(desc),
          description: desc,
          amountCents: cents,
          type: cents >= 0 ? "credit" : "debit",
          account,
        };
      });

    return {
      bankName: parsed.bankName || "Caixa Econômica Federal",
      account,
      transactions: txs,
      openingBalanceCents:
        typeof parsed.openingBalance === "number" ? Math.round(parsed.openingBalance * 100) : null,
      closingBalanceCents:
        typeof parsed.closingBalance === "number" ? Math.round(parsed.closingBalance * 100) : null,
    };
  } catch (err) {
    console.warn("Gemini PDF fallback warning:", err);
    return null;
  }
}

/**
 * Parses binary buffers (PDF or XLSX/XLS) or plain text into transactions
 */
export async function parseStatementFileBuffer(
  buffer: Buffer | Uint8Array,
  fileName: string,
  mimeType?: string
): Promise<ParsedStatementResult> {
  const lowerName = fileName.toLowerCase();

  // 1. Excel (XLSX / XLS)
  if (lowerName.endsWith(".xlsx") || lowerName.endsWith(".xls")) {
    const workbook = XLSX.read(buffer, { type: "buffer" });
    const firstSheet = workbook.SheetNames[0];
    const csv = XLSX.utils.sheet_to_csv(workbook.Sheets[firstSheet]);
    return parseStatementText(csv, fileName);
  }

  // 2. PDF (Digital text extracted using unpdf - 100% pure JS, Vercel serverless compatible)
  if (lowerName.endsWith(".pdf") || mimeType === "application/pdf") {
    let fullText = "";
    try {
      const pdfText = await extractText(new Uint8Array(buffer));
      fullText = Array.isArray(pdfText.text) ? pdfText.text.join("\n") : String(pdfText.text || "");
    } catch (pdfErr) {
      console.warn("unpdf text extraction note:", pdfErr);
    }

    if (fullText.trim().length > 20) {
      const invResult = parseCaixaInvestmentText(fullText, fileName);
      if (invResult) return invResult;

      const localResult = parseStatementText(fullText, fileName);
      if (localResult.transactions.length > 0) {
        return localResult;
      }
    }

    // Fallback for scanned/image PDFs: use Gemini Flash if GEMINI_API_KEY is configured
    const aiResult = await tryParsePdfWithGemini(buffer, fileName);
    if (
      aiResult &&
      (aiResult.transactions.length > 0 ||
        aiResult.openingBalanceCents !== null ||
        aiResult.closingBalanceCents !== null)
    ) {
      return aiResult;
    }

    const isInvestmentFilename =
      lowerName.includes("investimento") || lowerName.includes("giro");
    const defaultAccount = isInvestmentFilename
      ? "Caixa FIC GIRO MPE"
      : fileName.replace(/\.[^/.]+$/, "");

    return {
      bankName: isInvestmentFilename ? "Caixa Econômica Federal" : "Bank Account",
      account: defaultAccount,
      transactions: [],
      openingBalanceCents: null,
      closingBalanceCents: null,
      isScannedPdf: true,
    };
  }

  // 3. Plain text / CSV / OFX fallback
  const text = Buffer.from(buffer).toString("utf-8");
  const invTextResult = parseCaixaInvestmentText(text, fileName);
  if (invTextResult) return invTextResult;
  return parseStatementText(text, fileName);
}
