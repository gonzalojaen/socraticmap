import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp"]);

function isImage(file: File) {
  return IMAGE_TYPES.has(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name);
}

function mimeType(file: File) {
  if (file.type) return file.type === "image/jpg" ? "image/jpeg" : file.type;
  if (/\.png$/i.test(file.name)) return "image/png";
  if (/\.webp$/i.test(file.name)) return "image/webp";
  return "image/jpeg";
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

    if (!isImage(file)) {
      return NextResponse.json({ error: "Only JPG, PNG, or WebP images are supported right now." }, { status: 415 });
    }
    if (file.size > MAX_IMAGE_BYTES) {
      return NextResponse.json({ error: "Images are limited to 10 MB." }, { status: 413 });
    }

    return NextResponse.json({
      kind: "image",
      name: file.name,
      size: file.size,
      mimeType: mimeType(file),
      extractionMethod: "local image validation",
    });
  } catch (error) {
    console.error("File validation failed", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "File validation failed." },
      { status: 500 },
    );
  }
}
