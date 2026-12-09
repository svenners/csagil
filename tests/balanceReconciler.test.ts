import { describe, it, expect } from "vitest";
import {
  reconcileStatement,
  reconcileAccounts,
  normalizeAccountGroup,
  StatementRecord,
  LedgerTxForRecon,
} from "../src/lib/balanceReconciler";
import { parseStatementText } from "../src/lib/statementParser";

describe("Balance Reconciliation & Statement Continuity Engine", () => {
  it("reconciles a matching statement with zero discrepancy", () => {
    const stmt: StatementRecord = {
      id: "stmt-1",
      fileName: "caixa_2026_09.pdf",
      fileType: "PDF",
      fileSizeBytes: 12000,
      sha256: "abc123",
      bankName: "Caixa Econômica Federal",
      accountName: "Caixa Econômica Federal (000578878585-1)",
      dateFrom: "2026-09-01",
      dateTo: "2026-09-30",
      source: "Manual",
      status: "Uploaded",
      parsedCount: 2,
      importedCount: 2,
      duplicateCount: 0,
      openingBalanceCents: 100000, // R$ 1.000,00
      closingBalanceCents: 125000, // R$ 1.250,00
      uploadedAt: "2026-10-01T10:00:00Z",
    };

    const txs: LedgerTxForRecon[] = [
      { id: "t1", statementId: "stmt-1", txDate: "2026-09-05", amountCents: 50000, accountName: "Caixa" },
      { id: "t2", statementId: "stmt-1", txDate: "2026-09-12", amountCents: -25000, accountName: "Caixa" },
    ];

    const recon = reconcileStatement(stmt, txs);
    expect(recon.status).toBe("reconciled");
    expect(recon.expectedClosingCents).toBe(125000);
    expect(recon.discrepancyCents).toBe(0);
  });

  it("detects internal statement discrepancy and continuity gaps between months", () => {
    const stmt1: StatementRecord = {
      id: "stmt-1",
      fileName: "caixa_2026_08.pdf",
      fileType: "PDF",
      fileSizeBytes: 10000,
      sha256: "aaa",
      bankName: "Caixa",
      accountName: "Caixa",
      dateFrom: "2026-08-01",
      dateTo: "2026-08-31",
      source: "Manual",
      status: "Uploaded",
      parsedCount: 1,
      importedCount: 1,
      duplicateCount: 0,
      openingBalanceCents: 100000,
      closingBalanceCents: 150000,
      uploadedAt: "2026-09-01T00:00:00Z",
    };

    const stmt2: StatementRecord = {
      id: "stmt-2",
      fileName: "caixa_2026_09.pdf",
      fileType: "PDF",
      fileSizeBytes: 10000,
      sha256: "bbb",
      bankName: "Caixa",
      accountName: "Caixa Bank",
      dateFrom: "2026-09-01",
      dateTo: "2026-09-30",
      source: "Manual",
      status: "Uploaded",
      parsedCount: 1,
      importedCount: 1,
      duplicateCount: 0,
      openingBalanceCents: 160000, // +100,00 continuity gap vs stmt1 closing 150000
      closingBalanceCents: 180000, // expected 160000 + 15000 = 175000 (+50,00 discrepancy)
      uploadedAt: "2026-10-01T00:00:00Z",
    };

    const txs: LedgerTxForRecon[] = [
      { id: "t1", statementId: "stmt-1", txDate: "2026-08-10", amountCents: 50000, accountName: "Caixa" },
      { id: "t2", statementId: "stmt-2", txDate: "2026-09-10", amountCents: 15000, accountName: "Caixa Bank" },
    ];

    const accounts = reconcileAccounts([stmt1, stmt2], txs);
    expect(accounts).toHaveLength(1);
    expect(accounts[0].status).toBe("discrepancy");
    expect(accounts[0].continuityGaps).toHaveLength(1);
    expect(accounts[0].continuityGaps[0].gapAmountCents).toBe(10000);
    expect(accounts[0].discrepantStatements).toHaveLength(1);
    expect(accounts[0].discrepantStatements[0].discrepancyCents).toBe(5000);
  });

  it("normalizes legacy Caixa account variants into canonical groups", () => {
    expect(normalizeAccountGroup("CAIXA")).toBe("Caixa Econômica Federal (000578878585-1)");
    expect(normalizeAccountGroup("Caixa Bank")).toBe("Caixa Econômica Federal (000578878585-1)");
    expect(
      normalizeAccountGroup("Caixa Econômica Federal - 3225 | 003 | 00001981-6 (CHARLTON SHAW)")
    ).toBe("Caixa Econômica Federal (00001981-6)");
  });

  it("extracts SALDO ANTERIOR and SALDO ATUAL balances in statementParser", () => {
    const sample = [
      "CAIXA ECONOMICA FEDERAL",
      "01/09/2026 000000 SALDO ANTERIOR 1.000,00 C",
      "05/09/2026 123456 CRED PIX CLIENTE 500,00 C 1.500,00 C",
      "12/09/2026 654321 PG LUZ/GAS 250,00 D 1.250,00 C",
      "30/09/2026 000000 SALDO ATUAL 1.250,00 C",
    ].join("\n");

    const parsed = parseStatementText(sample, "caixa_set_2026.txt");
    expect(parsed.transactions).toHaveLength(2);
    expect(parsed.openingBalanceCents).toBe(100000);
    expect(parsed.closingBalanceCents).toBe(125000);
  });

  it("extracts Caixa SALDO ANTERIOR correctly when trailing column is 0,00 C", () => {
    const sample = [
      "Extrato por período",
      "Conta: 03225 | 1292 | 000578878585-1",
      "000000 SALDO ANTERIOR 1.445,04 C 0,00 C",
      "06/04/2026 030359 CRED PIX 6.758,54 C 8.203,58 C",
      "29/04/2026 000000 SALDO DIA 0,00 C 0,00 C",
    ].join("\n");

    const parsed = parseStatementText(sample, "202604 - Abr 2026 Extrato.pdf");
    expect(parsed.bankName).toBe("Caixa Econômica Federal");
    expect(parsed.openingBalanceCents).toBe(144504);
    expect(parsed.closingBalanceCents).toBe(0);
  });
});
