import { describe, it, expect } from "vitest";
import {
  evaluateSingleCategoryRule,
  findMatchingCategoryRule,
  type CategoryRuleItem,
} from "../src/lib/categoryRulesEngine";

describe("Category Rules Engine", () => {
  const sampleRule: CategoryRuleItem = {
    id: "rule-1",
    keyword: "claro",
    matchType: "contains",
    matchField: "all",
    targetCategoryId: "cat-utilities",
  };

  it("identifies which field matched (merchant, description, or filename)", () => {
    expect(
      evaluateSingleCategoryRule(sampleRule, "Claro Telecom", "PAGAMENTO", "")
    ).toEqual({ matched: true, matchedField: "merchant" });

    expect(
      evaluateSingleCategoryRule(sampleRule, "Boleto Payment", "CLARO RES 123", "")
    ).toEqual({ matched: true, matchedField: "description" });

    expect(
      evaluateSingleCategoryRule(
        sampleRule,
        "Boleto Payment",
        "PAG BOLETO",
        "20261110 - Claro Out 2026 - 244-71.pdf"
      )
    ).toEqual({ matched: true, matchedField: "filename" });

    expect(
      evaluateSingleCategoryRule(sampleRule, "Light", "PAG LUZ/GAS", "20261113 - Light.pdf")
    ).toEqual({ matched: false, matchedField: null });
  });

  it("respects matchField and matchType (exact / starts_with)", () => {
    const exactDescRule: CategoryRuleItem = {
      id: "rule-2",
      keyword: "db t cesta",
      matchType: "exact",
      matchField: "description",
      targetCategoryId: "cat-fees",
    };

    expect(
      evaluateSingleCategoryRule(exactDescRule, "DB T CESTA", "Something else", "")
    ).toEqual({ matched: false, matchedField: null });

    expect(
      evaluateSingleCategoryRule(exactDescRule, "Caixa", "DB T CESTA", "")
    ).toEqual({ matched: true, matchedField: "description" });

    const startsWithRule: CategoryRuleItem = {
      id: "rule-3",
      keyword: "apsa",
      matchType: "starts_with",
      matchField: "merchant",
      targetCategoryId: "cat-property",
    };

    expect(
      findMatchingCategoryRule("APSA - Administrac", "PAG BOLETO", [startsWithRule])
    ).toBe("cat-property");
    expect(
      findMatchingCategoryRule("Boleto APSA", "PAG BOLETO", [startsWithRule])
    ).toBeNull();
  });
});
