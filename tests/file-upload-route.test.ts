import { describe, expect, it } from "vitest";
import { POST } from "../app/api/files/upload/route";

function uploadRequest(file: File) {
  const form = new FormData();
  form.append("file", file, file.name);
  return new Request("http://localhost/api/files/upload", { method: "POST", body: form });
}

describe("image upload validation route", () => {
  it("validates images locally without extracted text or AI vision output", async () => {
    const response = await POST(uploadRequest(new File(["fake"], "exercise.png", { type: "image/png" })));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.kind).toBe("image");
    expect(payload.mimeType).toBe("image/png");
    expect(payload.extractedText).toBeUndefined();
    expect(payload.extractionMethod).toBe("local image validation");
  });

  it("rejects unsupported documents with a clear active-flow error", async () => {
    const response = await POST(uploadRequest(new File(["x,y"], "notes.csv", { type: "text/csv" })));
    const payload = await response.json();

    expect(response.status).toBe(415);
    expect(payload.error).toMatch(/Only JPG, PNG, or WebP/);
  });
});
