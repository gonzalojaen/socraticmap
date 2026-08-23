import JSZip from "jszip";
import type { PDFParse as PDFParseType } from "pdf-parse";

const MAX_EXTRACTED_CHARS = 24_000;

function cleanExtractedText(text: string, max = MAX_EXTRACTED_CHARS) {
  return text
    .replace(/\u0000/g, "")
    .replace(/[\t ]+\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim()
    .slice(0, max);
}

function decodeXml(text: string) {
  return text
    .replace(/<w:tab\s*\/>/g, "\t")
    .replace(/<w:br[^>]*\/>/g, "\n")
    .replace(/<a:br[^>]*\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<\/a:p>/g, "\n")
    .replace(/<\/row>/g, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ");
}

function textLike(name: string, mimeType: string) {
  return /^text\//i.test(mimeType) || /\.(txt|md|csv|json|js|jsx|ts|tsx|py|java|c|cpp|h|html?|xml|ya?ml|ipynb|rtf)$/i.test(name);
}

async function extractPdf(buffer: Buffer) {
  const parser = await createPdfParser(buffer);
  try {
    const result = await parser.getText();
    return cleanExtractedText(result.text || "");
  } finally {
    await parser.destroy();
  }
}

async function ensurePdfRuntime() {
  const scope = globalThis as typeof globalThis & {
    DOMMatrix?: unknown;
    ImageData?: unknown;
    Path2D?: unknown;
  };
  if (scope.DOMMatrix && scope.ImageData && scope.Path2D) return;
  try {
    const canvas = await import("@napi-rs/canvas");
    scope.DOMMatrix ??= canvas.DOMMatrix as any;
    scope.ImageData ??= canvas.ImageData as any;
    scope.Path2D ??= canvas.Path2D as any;
  } catch (error) {
    console.warn("PDF canvas runtime was not available", error);
  }
}

async function createPdfParser(buffer: Buffer): Promise<PDFParseType> {
  await ensurePdfRuntime();
  try {
    const { PDFParse } = await import("pdf-parse");
    return new PDFParse({ data: new Uint8Array(buffer) });
  } catch (error) {
    if (/DOMMatrix|ImageData|Path2D|canvas/i.test(error instanceof Error ? error.message : String(error))) {
      throw new Error("PDF processing is temporarily unavailable in this deployment. Try uploading the page as a screenshot or image.");
    }
    throw error;
  }
}

async function extractDocx(buffer: Buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const names = Object.keys(zip.files)
    .filter((name) => /^word\/(document|header\d+|footer\d+|footnotes|endnotes)\.xml$/i.test(name))
    .sort();
  const sections: string[] = [];
  for (const name of names) {
    const xml = await zip.file(name)?.async("text");
    if (xml) sections.push(decodeXml(xml));
  }
  return cleanExtractedText(sections.join("\n\n"));
}

function naturalNumber(name: string) {
  const match = name.match(/(\d+)/);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

async function extractPptx(buffer: Buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const slideNames = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => naturalNumber(a) - naturalNumber(b));
  const sections: string[] = [];
  for (const name of slideNames) {
    const xml = await zip.file(name)?.async("text");
    if (!xml) continue;
    const slideNo = naturalNumber(name);
    sections.push(`--- Slide ${slideNo} ---\n${decodeXml(xml)}`);
  }
  return cleanExtractedText(sections.join("\n\n"));
}

function extractSharedStrings(xml: string) {
  const values: string[] = [];
  const siMatches = xml.match(/<si[\s\S]*?<\/si>/g) ?? [];
  for (const si of siMatches) {
    const pieces = [...si.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1]));
    values.push(pieces.join(""));
  }
  return values;
}

async function extractXlsx(buffer: Buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const sharedXml = await zip.file("xl/sharedStrings.xml")?.async("text");
  const shared = sharedXml ? extractSharedStrings(sharedXml) : [];
  const sheetNames = Object.keys(zip.files)
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort((a, b) => naturalNumber(a) - naturalNumber(b));

  const sections: string[] = [];
  for (const name of sheetNames) {
    const xml = await zip.file(name)?.async("text");
    if (!xml) continue;
    const rows = xml.match(/<row[\s\S]*?<\/row>/g) ?? [];
    const lines: string[] = [];
    for (const row of rows.slice(0, 400)) {
      const cells = row.match(/<c[\s\S]*?<\/c>/g) ?? [];
      const values: string[] = [];
      for (const cell of cells.slice(0, 80)) {
        const coord = cell.match(/\br="([A-Z]+\d+)"/)?.[1] ?? "";
        const isShared = /\bt="s"/.test(cell);
        const inline = cell.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1];
        const raw = cell.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        let value = inline ? decodeXml(inline) : raw ? decodeXml(raw) : "";
        if (isShared && raw && Number.isInteger(Number(raw))) value = shared[Number(raw)] ?? value;
        if (value) values.push(coord ? `${coord}: ${value}` : value);
      }
      if (values.length) lines.push(values.join(" | "));
    }
    sections.push(`--- Sheet ${naturalNumber(name)} ---\n${lines.join("\n")}`);
  }
  return cleanExtractedText(sections.join("\n\n"));
}

function extractRtf(text: string) {
  return cleanExtractedText(
    text
      .replace(/\\par[d]?/g, "\n")
      .replace(/\\'[0-9a-fA-F]{2}/g, " ")
      .replace(/\\[a-zA-Z]+-?\d* ?/g, "")
      .replace(/[{}]/g, ""),
  );
}

export async function extractDocumentText(file: File) {
  const buffer = Buffer.from(await file.arrayBuffer());
  const name = file.name.toLowerCase();
  const mime = file.type || "application/octet-stream";

  if (name.endsWith(".pdf") || mime === "application/pdf") {
    const text = await extractPdf(buffer);
    return { text, parser: "pdf-parse" };
  }
  if (name.endsWith(".docx") || /wordprocessingml/i.test(mime)) {
    return { text: await extractDocx(buffer), parser: "docx-xml" };
  }
  if (name.endsWith(".pptx") || /presentationml|powerpoint/i.test(mime)) {
    return { text: await extractPptx(buffer), parser: "pptx-xml" };
  }
  if (name.endsWith(".xlsx") || /spreadsheetml|excel/i.test(mime)) {
    return { text: await extractXlsx(buffer), parser: "xlsx-xml" };
  }
  if (textLike(name, mime)) {
    const decoded = buffer.toString("utf8");
    return { text: name.endsWith(".rtf") ? extractRtf(decoded) : cleanExtractedText(decoded), parser: "utf8" };
  }
  throw new Error("This document format is not supported yet. Try PDF, DOCX, PPTX, XLSX, CSV, text, Markdown, code, PNG, or JPEG.");
}

export function buildRelevantSourceContext(attachments: Array<{ name: string; extractedText?: string }>, query: string, maxChars = 14_000) {
  const usable = attachments.filter((a) => a.extractedText?.trim());
  if (!usable.length) return "No extracted source material.";

  const queryTokens = [...new Set(query.toLowerCase().match(/[a-z0-9][a-z0-9_-]*/g) ?? [])]
    .filter((token) => token.length >= 2 || /^\d+$/.test(token))
    .slice(0, 18);

  const candidates: Array<{ name: string; text: string; score: number; order: number }> = [];
  let order = 0;
  for (const attachment of usable) {
    const chunks = attachment.extractedText!
      .split(/\n\s*\n|(?<=\.)\s+(?=[A-Z0-9])/)
      .map((chunk) => chunk.trim())
      .filter(Boolean);
    for (const chunk of chunks) {
      const lower = chunk.toLowerCase();
      let score = 0;
      for (const token of queryTokens) {
        if (lower.includes(token)) score += token.length >= 5 ? 3 : 1;
      }
      candidates.push({ name: attachment.name, text: chunk.slice(0, 2200), score, order: order++ });
    }
  }

  const selected = candidates
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, queryTokens.length ? 18 : 10)
    .sort((a, b) => a.order - b.order);

  let out = "";
  for (const item of selected) {
    const block = `\n[Source: ${item.name}]\n${item.text}\n`;
    if (out.length + block.length > maxChars) break;
    out += block;
  }
  if (!out) {
    for (const attachment of usable) {
      const block = `\n[Source: ${attachment.name}]\n${attachment.extractedText!.slice(0, Math.max(1200, Math.floor(maxChars / usable.length)))}\n`;
      if (out.length + block.length > maxChars) break;
      out += block;
    }
  }
  return out.trim().slice(0, maxChars);
}

export async function renderPdfPagesAsDataUrls(file: File, maxPages = 3) {
  const buffer = Buffer.from(await file.arrayBuffer());
  const parser = await createPdfParser(buffer);
  try {
    const result = await parser.getScreenshot({ first: Math.max(1, Math.min(5, maxPages)), desiredWidth: 1400, imageDataUrl: true, imageBuffer: true } as any);
    return (result.pages ?? []).slice(0, maxPages).map((page: any) => {
      if (typeof page.dataUrl === "string" && page.dataUrl.startsWith("data:image/")) return page.dataUrl;
      if (page.data) return `data:image/png;base64,${Buffer.from(page.data).toString("base64")}`;
      return "";
    }).filter(Boolean);
  } finally {
    await parser.destroy();
  }
}
