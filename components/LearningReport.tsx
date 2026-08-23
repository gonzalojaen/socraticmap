"use client";

import type { SessionState } from "@/lib/types";
import { useModalA11y } from "./useModalA11y";

function label(status: string, es: boolean) {
  const map: Record<string, [string, string]> = {
    unknown: ["Sin evidencia", "No evidence"],
    fragile: ["Incipiente", "Emerging"],
    developing: ["En desarrollo", "Developing"],
    strong: ["Sólido", "Strong"],
    mastered: ["Muy sólido", "Very strong"],
  };
  const item = map[status] ?? [status, status];
  return es ? item[0] : item[1];
}

export default function LearningReport({ session, onClose }: { session: SessionState; onClose: () => void }) {
  const es = session.language === "es";
  const improved = session.concepts
    .map((c) => ({ ...c, gain: Math.round(c.mastery - c.initialMastery) }))
    .sort((a, b) => b.gain - a.gain);
  const averageStart = Math.round(session.concepts.reduce((sum, c) => sum + c.initialMastery, 0) / session.concepts.length);
  const averageNow = Math.round(session.concepts.reduce((sum, c) => sum + c.mastery, 0) / session.concepts.length);
  const dialogRef = useModalA11y(onClose);

  function exportReport() {
    const payload = {
      product: "SocraticMap",
      note: "Session-level heuristic estimates from observed reasoning; not a psychometric assessment.",
      sessionId: session.id,
      problem: session.problem,
      subject: session.subject,
      topic: session.topic,
      startedAt: session.startedAt,
      completedAt: session.taskCompletedAt || new Date().toISOString(),
      pedagogicalSummary: session.pedagogicalSummary,
      referenceModel: session.referenceModel,
      verifiedFacts: session.plan.verifiedFacts,
      evidenceLedger: session.evidenceLedger,
      concepts: session.concepts,
      misconceptions: session.misconceptions,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `socraticmap-${session.id.slice(0, 8)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div ref={dialogRef} className="report-modal" role="dialog" aria-modal="true" aria-label={es ? "Informe de aprendizaje" : "Learning report"} tabIndex={-1} onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <div>
            <span className="eyebrow">{es ? "Trayectoria de aprendizaje" : "Learning journey"}</span>
            <h2>{es ? "Qué evidencia cambió durante la sesión" : "What evidence changed during the session"}</h2>
            <p className="muted">{es ? "Las etiquetas de dominio son orientativas y se apoyan en el razonamiento observado, la ayuda utilizada y la transferencia." : "Mastery labels are directional and based on observed reasoning, help used, and transfer."}</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label={es ? "Cerrar informe" : "Close report"}>×</button>
        </div>

        <div className="report-hero">
          <div><span>{es ? "Estimación media al inicio" : "Average estimate at start"}</span><strong>{averageStart}%</strong></div>
          <div className="report-arrow">→</div>
          <div><span>{es ? "Estimación media ahora" : "Average estimate now"}</span><strong>{averageNow}%</strong></div>
        </div>

        <div className="report-grid">
          {improved.map((concept) => (
            <div className="report-concept" key={concept.id}>
              <div className="report-concept__header">
                <div><strong>{concept.label}</strong><small className="report-status-label">{label(concept.status, es)} · {concept.evidenceCount} {es ? "evidencias" : "evidence items"}</small></div>
                <span className={concept.gain >= 0 ? "gain-positive" : "gain-negative"}>{concept.gain >= 0 ? "+" : ""}{concept.gain}</span>
              </div>
              <div className="comparison-track"><div className="comparison-start" style={{ width: `${concept.initialMastery}%` }} /><div className="comparison-now" style={{ width: `${concept.mastery}%` }} /></div>
              <div className="comparison-labels"><span>{es ? "Inicio" : "Start"} {Math.round(concept.initialMastery)}%</span><span>{es ? "Ahora" : "Now"} {Math.round(concept.mastery)}%</span></div>
              <p>{concept.lastEvidence ?? (es ? "Todavía no hay evidencia nueva para este concepto." : "No new evidence for this concept yet.")}</p>
            </div>
          ))}
        </div>

        <div className="report-callout">
          <span className="eyebrow">{es ? "Resumen pedagógico" : "Pedagogical summary"}</span>
          <p>{session.pedagogicalSummary}</p>
        </div>
        <div className="report-callout">
          <span className="eyebrow">{es ? "Límite de la estimación" : "Estimate limitation"}</span>
          <p>{es ? "SocraticMap no afirma medir conocimiento con precisión psicométrica. Estos valores sirven para visualizar evidencia dentro de la sesión y decidir la siguiente intervención." : "SocraticMap does not claim psychometric precision. These values visualize within-session evidence and help select the next intervention."}</p>
        </div>

        <div className="modal-actions">
          <button className="secondary-button" onClick={exportReport}>{es ? "Exportar evidencia" : "Export evidence"}</button>
          <button className="primary-button" onClick={onClose}>{es ? "Volver a la sesión" : "Back to session"}</button>
        </div>
      </div>
    </div>
  );
}
