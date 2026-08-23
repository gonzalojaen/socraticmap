import { NextResponse } from "next/server";
import { hasVisionProvider, inspectStudyImage } from "@/lib/ai-provider";
import { extractDocumentText, renderPdfPagesAsDataUrls } from "@/lib/document-extract";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp"]);
const ALLOWED_EXTENSIONS = /\.(pdf|txt|md|csv|json|js|jsx|ts|tsx|py|java|c|cpp|h|html|htm|xml|yaml|yml|docx|xlsx|pptx|ipynb|rtf|png|jpe?g|webp)$/i;

function isImage(file: File) {
  return IMAGE_TYPES.has(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name);
}

function dataUrl(file: File, bytes: Buffer) {
  const mime = file.type || (/\.png$/i.test(file.name) ? "image/png" : /\.webp$/i.test(file.name) ? "image/webp" : "image/jpeg");
  return `data:${mime};base64,${bytes.toString("base64")}`;
}

export async function POST(request: Request) {
  try {
    const allowed = rateLimit(request, "file-upload", 80, 15 * 60 * 1000);
    if (!allowed.ok) {
      return NextResponse.json({ error: "Too many uploads from this connection. Please wait a few minutes and try again." }, { status: 429 });
    }

    const incoming = await request.formData();
    const file = incoming.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "No file received." }, { status: 400 });

    const image = isImage(file);
    const maxBytes = image ? MAX_IMAGE_BYTES : MAX_DOCUMENT_BYTES;
    if (file.size > maxBytes) {
      return NextResponse.json(
        { error: image ? "Images are limited to 10 MB." : "Documents are limited to 25 MB." },
        { status: 413 },
      );
    }
    if (!ALLOWED_EXTENSIONS.test(file.name) && !image) {
      return NextResponse.json(
        { error: "Unsupported file. Try PDF, Word, PowerPoint, Excel, text/code, PNG, JPEG, or WebP." },
        { status: 415 },
      );
    }

    if (image) {
      if (!hasVisionProvider()) {
        return NextResponse.json({ error: "Image understanding is not available for this deployment yet. Try text or a document, or try again later." }, { status: 503 });
      }
      const bytes = Buffer.from(await file.arrayBuffer());
      let visionText = "";
      try {
        visionText = await inspectStudyImage(dataUrl(file, bytes), file.name);
      } catch (visionError) {
        console.warn("Image understanding failed", visionError);
        return NextResponse.json({ error: "Image understanding is temporarily unavailable. Try again later, or paste the visible text from the image." }, { status: 503 });
      }
      return NextResponse.json({
        kind: "image",
        name: file.name,
        size: file.size,
        mimeType: file.type || "image/jpeg",
        extractedText: visionText,
        extractionMethod: "AI vision extraction",
      });
    }

    let extracted = await extractDocumentText(file);
    let extractionMethod = extracted.parser;
    let extractedText = extracted.text;

    // Scanned/image-only PDFs often contain almost no extractable text. In that case,
    // render the first pages and let the vision model transcribe/describe them.
    if (/\.pdf$/i.test(file.name) && extractedText.replace(/\s/g, "").length < 80 && hasVisionProvider()) {
      try {
        const pageImages = await renderPdfPagesAsDataUrls(file, 3);
        const pageDescriptions: string[] = [];
        for (let index = 0; index < pageImages.length; index += 1) {
          pageDescriptions.push(`--- PDF page ${index + 1} ---\n${await inspectStudyImage(pageImages[index], `${file.name} · page ${index + 1}`)}`);
        }
        if (pageDescriptions.length) {
          extractedText = pageDescriptions.join("\n\n").slice(0, 24_000);
          extractionMethod = "PDF vision fallback";
        }
      } catch (visionError) {
        console.warn("Scanned PDF vision fallback failed", visionError);
      }
    }

    if (!extractedText.trim()) {
      return NextResponse.json(
        { error: "I could not extract readable content from this file. If it is scanned, try exporting the relevant page as an image or screenshot." },
        { status: 422 },
      );
    }

    return NextResponse.json({
      kind: "document",
      name: file.name,
      size: file.size,
      mimeType: file.type || "application/octet-stream",
      extractedText,
      extractionMethod,
    });
  } catch (error) {
    console.error("File processing failed", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "File processing failed." },
      { status: 500 },
    );
  }
}
