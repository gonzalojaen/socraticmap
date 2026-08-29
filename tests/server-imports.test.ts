import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

describe("server import boundaries", () => {
  it("keeps the health route out of provider and PDF import graphs", () => {
    const source = fs.readFileSync(path.resolve("app/api/health/route.ts"), "utf8");

    expect(source).not.toContain("@/lib/ai-provider");
    expect(source).not.toContain("document-extract");
    expect(source).not.toContain("pdf-parse");
  });

  it("keeps image upload validation out of AI and document import graphs", () => {
    const source = fs.readFileSync(path.resolve("app/api/files/upload/route.ts"), "utf8");

    expect(source).not.toContain("@/lib/ai-provider");
    expect(source).not.toContain("inspectStudyImage");
    expect(source).not.toContain("document-extract");
    expect(source).not.toContain("pdf-parse");
  });

  it("executes the health route without browser PDF globals", async () => {
    const previousDomMatrix = (globalThis as any).DOMMatrix;
    const previousImageData = (globalThis as any).ImageData;
    const previousPath2D = (globalThis as any).Path2D;
    delete (globalThis as any).DOMMatrix;
    delete (globalThis as any).ImageData;
    delete (globalThis as any).Path2D;
    vi.stubEnv("GEMINI_API_KEY", "test-gemini-key");

    try {
      const { GET } = await import("../app/api/health/route");
      const response = await GET();
      const payload = await response.json();

      expect(response.status).toBe(200);
      expect(payload.aiEnabled).toBe(true);
      expect(payload.provider).toBe("Gemini");
    } finally {
      (globalThis as any).DOMMatrix = previousDomMatrix;
      (globalThis as any).ImageData = previousImageData;
      (globalThis as any).Path2D = previousPath2D;
      vi.unstubAllEnvs();
    }
  });
});
