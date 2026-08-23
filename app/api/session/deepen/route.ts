import { NextResponse } from "next/server";
import { signSession, validateSessionShape, verifySessionSignature } from "@/lib/session-security";
import type { ChatMessage, SessionState } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const session = body.session as SessionState;
    const signature = typeof body.signature === "string" ? body.signature : "";

    if (!validateSessionShape(session) || !verifySessionSignature(session, signature)) {
      return NextResponse.json({ error: "Session integrity check failed." }, { status: 409 });
    }
    if (session.phase !== "task_complete" || !session.completed) {
      return NextResponse.json({ error: "The original task must be complete before optional deepening starts." }, { status: 400 });
    }

    const tutorMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: "tutor",
      content: "The original task is complete. From here, anything we do is optional and only meant to deepen your understanding. Which part of your solution would you like to understand more deeply?",
      createdAt: new Date().toISOString(),
      why: "The solving task is already finished. This optional phase is separated so deeper questions do not make the learner feel the original exercise is still incomplete.",
      targetConceptId: session.concepts.slice().sort((a, b) => a.mastery - b.mastery)[0]?.id,
      interventionLevel: 4,
    };

    const updated: SessionState = {
      ...session,
      completed: false,
      phase: "deepening",
      currentObjective: "Optional deeper understanding of the completed task",
      messages: [...session.messages, tutorMessage].slice(-80),
      updatedAt: new Date().toISOString(),
    };

    return NextResponse.json({ session: updated, signature: signSession(updated) });
  } catch (error) {
    console.error("Optional deepening failed", error);
    return NextResponse.json({ error: "Could not start optional deepening." }, { status: 500 });
  }
}
