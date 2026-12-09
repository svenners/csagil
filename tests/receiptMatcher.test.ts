import { describe, it, expect } from "vitest";
import {
  parseReceiptFilename,
  evaluateReceiptMatching,
  matchReceiptsBatch,
  isStatementExtratoFileName,
  isInternalOrBankFeeTransaction,
  extractDriveFileIdFromUrl,
  type DriveReceiptFileItem,
  type ReceiptMatchTransactionInput,
} from "../src/lib/receiptMatcher";

describe("Receipt Filename Parser & Matcher", () => {
  it("parses Brazilian Drive receipt filenames with and without extensions", () => {
    const f1 = parseReceiptFilename({
      id: "id-1",
      name: "20261209 - APSA Dec 2026 - 2189-63.pdf",
    });
    expect(f1.docDate).toBe("2026-12-09");
    expect(f1.extractedAmountCents).toBe(218963);

    const f2 = parseReceiptFilename({
      id: "id-2",
      name: "20260921 - Light Set 2026 - 178-68",
    });
    expect(f2.docDate).toBe("2026-09-21");
    expect(f2.extractedAmountCents).toBe(17868);

    const f3 = parseReceiptFilename({
      id: "id-3",
      name: "20250302 - Madeira Madeira 2.pdf",
    });
    expect(f3.docDate).toBe("2025-03-02");
    expect(f3.extractedAmountCents).toBeNull();

    const f4 = parseReceiptFilename({
      id: "id-4",
      name: "20250128 - Pedro HENRIQUE - 1500.pdf",
    });
    expect(f4.docDate).toBe("2025-01-28");
    expect(f4.extractedAmountCents).toBe(150000);

    const f5 = parseReceiptFilename({
      id: "id-5",
      name: "20260900 - Light Set 2026 - 000-00.pdf",
    });
    expect(f5.docDate).toBe("2026-09-01");
    expect(f5.extractedAmountCents).toBe(0);
  });

  it("extracts Drive file IDs and distinguishes Extrato statements from receipts", () => {
    expect(
      extractDriveFileIdFromUrl(
        "https://drive.google.com/file/d/1kqZkIQ3XAatIEuRu27KH1nSbOKxhkCpP/view?usp=drivesdk"
      )
    ).toBe("1kqZkIQ3XAatIEuRu27KH1nSbOKxhkCpP");
    expect(isStatementExtratoFileName("202610 Oct 2026 Extrato")).toBe(true);
    expect(isStatementExtratoFileName("20261014 - Light Set 2026 - 184-53.pdf")).toBe(false);
    expect(isInternalOrBankFeeTransaction("DOC/TED INTERNET", "DOC/TED INTERNET")).toBe(true);
    expect(isInternalOrBankFeeTransaction("Boleto Payment", "PAG BOLETO")).toBe(false);
  });

  it("respects the 90-day (3-month) window and rejects receipts older than 90 days", () => {
    const files: DriveReceiptFileItem[] = [
      { id: "f-in", name: "20240705 - Naturgy Jun 2024 - 264-59.pdf" }, // 62 days prior
      { id: "f-out", name: "20240501 - Naturgy Abr 2024 - 264-59.pdf" }, // 127 days prior
    ];

    const matches = evaluateReceiptMatching(files, "2024-09-05", -26459, "Electric & Gas Utility", {
      daysWindow: 90,
    });
    expect(matches).toHaveLength(1);
    expect(matches[0].id).toBe("f-in");
    expect(matches[0].diffDays).toBe(62);
  });

  it("performs 1-to-1 disambiguation for recurring identical bills and skips credit redemptions", () => {
    const txs: ReceiptMatchTransactionInput[] = [
      {
        id: "tx-aug",
        txDate: "2026-08-03",
        merchant: "Boleto Payment",
        description: "PAG BOLETO",
        amountCents: -227159,
        type: "debit",
      },
      {
        id: "tx-sep",
        txDate: "2026-09-01",
        merchant: "Boleto Payment",
        description: "PAG BOLETO",
        amountCents: -227159,
        type: "debit",
      },
      {
        id: "tx-resgate",
        txDate: "2026-08-04",
        merchant: "CAIXA",
        description: "RESGATE AUTOMAT - CLIENTE",
        amountCents: 227159,
        type: "credit",
      },
    ];

    const files: DriveReceiptFileItem[] = [
      { id: "f-aug", name: "20260809 - APSA Ago 2026 - 2271-59.pdf" },
      { id: "f-sep", name: "20260909 - APSA Set 2026 - 2271-59.pdf" },
    ];

    const res = matchReceiptsBatch(txs, files, { daysWindow: 90 });
    expect(res.highConfidence).toHaveLength(2);
    expect(res.uncertain).toHaveLength(0);

    const byTx = new Map(res.highConfidence.map((h) => [h.transactionId, h.candidate.id]));
    expect(byTx.get("tx-aug")).toBe("f-aug");
    expect(byTx.get("tx-sep")).toBe("f-sep");
    expect(byTx.has("tx-resgate")).toBe(false);
  });

  it("flags ambiguous duplicates, >45d matches, and late-fee close amounts as uncertain", () => {
    const txs: ReceiptMatchTransactionInput[] = [
      {
        id: "tx-dup",
        txDate: "2025-01-22",
        merchant: "Pagamento de Boleto",
        description: "PAG BOLETO",
        amountCents: -209455,
        type: "debit",
      },
      {
        id: "tx-late",
        txDate: "2024-10-17",
        merchant: "Boleto Payment",
        description: "PAG BOLETO",
        amountCents: -4597927,
        type: "debit",
      },
      {
        id: "tx-far",
        txDate: "2024-09-05",
        merchant: "Electric & Gas Utility",
        description: "PG LUZ/GAS",
        amountCents: -26459,
        type: "debit",
      },
      {
        id: "tx-ted-fee",
        txDate: "2024-02-20",
        merchant: "DOC/TED INTERNET",
        description: "DOC/TED INTERNET",
        amountCents: -1100,
        type: "debit",
      },
    ];

    const files: DriveReceiptFileItem[] = [
      { id: "f-dup-1", name: "20250121 - AbraCasa - 2094-55.pdf" },
      { id: "f-dup-2", name: "20250128 - AbraCasa - 2094-55.pdf" },
      { id: "f-late", name: "20241015 - Cury - 45048-31.pdf" },
      { id: "f-far", name: "20240705 - Naturgy Jun 2024 - 264-59.pdf" },
      { id: "f-claro", name: "20240110 - Claro Dez 2023 - 143-05.pdf" },
    ];

    const res = matchReceiptsBatch(txs, files, { daysWindow: 90, maxHighConfidenceDays: 45 });
    expect(res.highConfidence).toHaveLength(0);

    const uncMap = new Map(res.uncertain.map((u) => [u.transactionId, u]));
    expect(uncMap.has("tx-dup")).toBe(true);
    expect(uncMap.get("tx-dup")?.candidates).toHaveLength(2);
    expect(uncMap.has("tx-late")).toBe(true);
    expect(uncMap.get("tx-late")?.candidates[0].id).toBe("f-late");
    expect(uncMap.has("tx-far")).toBe(true);
    expect(uncMap.get("tx-far")?.candidates[0].id).toBe("f-far");
    // DOC/TED INTERNET must NOT falsely match Claro/NET
    expect(uncMap.has("tx-ted-fee")).toBe(false);
  });
});
