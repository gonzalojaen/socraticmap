import { NextResponse } from "next/server";
import { sanitizeUserText, signSession, validateSessionShape, verifySessionSignature } from "@/lib/session-security";
import type { SessionState } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const session = body.session as SessionState;
    const signature = typeof body.signature === "string" ? body.signature : "";
    if (!validateSessionShape(session) || !verifySessionSignature(session, signature)) {
      return NextResponse.json({ error: "Session integrity check failed." }, { status: 409 });
    }
    const fields = body.fields ?? {};
    const updated: SessionState = {
      ...session,
      subject: sanitizeUserText(fields.subject, 100) || session.subject,
      topic: sanitizeUserText(fields.topic, 140) || session.topic,
      level: sanitizeUserText(fields.level, 100) || session.level,
      objective: sanitizeUserText(fields.objective, 600) || session.objective,
      updatedAt: new Date().toISOString(),
    };
    return NextResponse.json({ session: updated, signature: signSession(updated) });
  } catch (error) {
    console.error("Context update failed", error);
    return NextResponse.json({ error: "Could not update context." }, { status: 500 });
  }
}
