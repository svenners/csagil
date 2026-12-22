import { describe, it, expect, vi, afterEach } from "vitest";

describe("basePath helper", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("prefixes relative paths when NEXT_PUBLIC_BASE_PATH is /brasil", async () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_PATH", "/brasil");
    const { BASE_PATH, COOKIE_PATH, withBasePath } = await import("@/lib/basePath");

    expect(BASE_PATH).toBe("/brasil");
    expect(COOKIE_PATH).toBe("/brasil");
    expect(withBasePath("/api/auth/me")).toBe("/brasil/api/auth/me");
    expect(withBasePath("/login")).toBe("/brasil/login");
    expect(withBasePath("/brasil/api/health")).toBe("/brasil/api/health");
    expect(withBasePath("https://example.com/test")).toBe("https://example.com/test");
  });

  it("keeps root paths unchanged when NEXT_PUBLIC_BASE_PATH is empty", async () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_PATH", "");
    const { BASE_PATH, COOKIE_PATH, withBasePath } = await import("@/lib/basePath");

    expect(BASE_PATH).toBe("");
    expect(COOKIE_PATH).toBe("/");
    expect(withBasePath("/api/auth/me")).toBe("/api/auth/me");
    expect(withBasePath("/login")).toBe("/login");
  });
});
