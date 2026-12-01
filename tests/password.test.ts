import { describe, it, expect } from "vitest";
import {
  hashPassword,
  verifyPassword,
  generateSessionToken,
  hashSessionToken,
} from "../src/lib/password";

describe("Native PostgreSQL Password & Session Crypto", () => {
  it("hashes and verifies valid passwords using scrypt", async () => {
    const hash = await hashPassword("Contador2026!");
    expect(hash.startsWith("scrypt:")).toBe(true);
    expect(await verifyPassword("Contador2026!", hash)).toBe(true);
    expect(await verifyPassword("WrongPassword", hash)).toBe(false);
  });

  it("produces distinct salted hashes for the same password", async () => {
    const hash1 = await hashPassword("SamePassword123");
    const hash2 = await hashPassword("SamePassword123");
    expect(hash1).not.toBe(hash2);
    expect(await verifyPassword("SamePassword123", hash1)).toBe(true);
    expect(await verifyPassword("SamePassword123", hash2)).toBe(true);
  });

  it("rejects malformed stored hashes safely", async () => {
    expect(await verifyPassword("anything", "plaintext")).toBe(false);
    expect(await verifyPassword("anything", "")).toBe(false);
  });

  it("generates unique session tokens and deterministic SHA-256 hashes", () => {
    const t1 = generateSessionToken();
    const t2 = generateSessionToken();
    expect(t1.length).toBe(64);
    expect(t1).not.toBe(t2);
    expect(hashSessionToken(t1)).toBe(hashSessionToken(t1));
    expect(hashSessionToken(t1)).not.toBe(hashSessionToken(t2));
  });
});
