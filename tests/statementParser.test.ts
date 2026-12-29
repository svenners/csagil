import { describe, it, expect } from "vitest";
import { parseStatementText, parseCaixaInvestmentText } from "../src/lib/statementParser";
import { normalizeAccountGroup } from "../src/lib/balanceReconciler";

describe("statementParser Engine", () => {
  it("parses Brazilian Caixa Econômica extrato format with D/C and Saldo columns", () => {
    const sampleCaixa = `08/02/2025, 12:57 Gerenciador___CAIXa
Extrato por período
Cliente: CHARLTON SHAW
Conta: 3225 | 1292 | 000578878585-1

Data Mov. Nr. Doc. Histórico Valor Saldo
000000 SALDO ANTERIOR 0,00 73.402,33 C
02/01/2025 021034 PAG BOLETO 1.918,22 D 71.484,11 C
03/01/2025 031500 CRED PIX 7.550,24 C 79.034,35 C
10/01/2025 364299 DEBITO NET 161,95 D 78.872,40 C
10/01/2025 202412 DB T CESTA 75,00 D 78.797,40 C
`;

    const result = parseStatementText(sampleCaixa, "Caixa_Janeiro_2025.txt");
    expect(result.bankName).toBe("Caixa Econômica Federal");
    expect(result.transactions).toHaveLength(4);

    // PAG BOLETO: -1918.22 -> -191822 cents
    expect(result.transactions[0].merchant).toBe("Boleto Payment");
    expect(result.transactions[0].amountCents).toBe(-191822);
    expect(result.transactions[0].type).toBe("debit");
    expect(result.transactions[0].date).toBe("2025-01-02");

    // CRED PIX: +7550.24 -> 755024 cents
    expect(result.transactions[1].merchant).toBe("Pix Payment Received");
    expect(result.transactions[1].amountCents).toBe(755024);
    expect(result.transactions[1].type).toBe("credit");
    expect(result.transactions[1].date).toBe("2025-01-03");

    // DEBITO NET: -161.95 -> -16195 cents
    expect(result.transactions[2].merchant).toBe("Claro Telecom");
    expect(result.transactions[2].amountCents).toBe(-16195);
  });

  it("parses standard CSV bank statements with debit and credit numbers", () => {
    const csvContent = `Date,Description,Amount
2025-02-15,AWS Cloud Hosting,-840.50
2025-02-16,Client Payment Wire,4500.00
`;

    const result = parseStatementText(csvContent, "Statement.csv");
    expect(result.transactions).toHaveLength(2);
    expect(result.transactions[0].merchant).toBe("AWS Cloud Services");
    expect(result.transactions[0].amountCents).toBe(-84050);
    expect(result.transactions[1].amountCents).toBe(450000);
  });

  it("parses CAIXA FIC GIRO MPE Extrato Fundo de Investimento with 0-centavo balance reconciliation", () => {
    const sampleInvest = `CAIXA
Extrato Fundo de Investimento
Para simples verificação
Fundo: CAIXA FIC GIRO MPE RF REF DI LP
Cota em: 31/12/2025  Cota em: 30/01/2026
Cliente: CHARLTON SHAW  Conta Corrente: 1292.000578878585-1  Mês/Ano: 01/2026

Resumo da Movimentação
Histórico Valor em R$ Qtde de Cotas
Saldo Anterior 46.053,28C 17.158,250942
Aplicações 0,00 0,000000
Resgates 871,94D 322,525083
Rendimento Bruto no Mês 484,87C
IRRF 2,83D
IOF 0,00
Taxa de Saída 0,00
Saldo Bruto* 45.663,38C 16.835,725859

Movimentação Detalhada
Data Histórico Valor R$ Qtde de Cotas
30 / 01 RESGATE 871,94D 322,525083
IRRF 2,83D
IOF 0,00
`;

    const result = parseCaixaInvestmentText(sampleInvest, "202601_-_Jan_2026_Investimento.pdf");
    expect(result).not.toBeNull();
    expect(result!.account).toBe("Caixa FIC GIRO MPE");
    expect(normalizeAccountGroup(result!.account)).toBe("Caixa FIC GIRO MPE");
    expect(result!.openingBalanceCents).toBe(4605328);
    expect(result!.closingBalanceCents).toBe(4566338);
    expect(result!.transactions).toHaveLength(3);

    const txSum = result!.transactions.reduce((acc, t) => acc + t.amountCents, 0);
    expect(result!.openingBalanceCents! + txSum).toBe(result!.closingBalanceCents);
  });
});
