"use client";

import { useState } from "react";
import type { SessionState } from "@/lib/types";
import { useModalA11y } from "./useModalA11y";

export default function ContextModal({
  session,
  busy,
  onSave,
  onClose,
}: {
  session: SessionState;
  busy: boolean;
  onSave: (fields: Pick<SessionState, "subject" | "topic" | "level" | "objective">) => Promise<void>;
  onClose: () => void;
}) {
  const [subject, setSubject] = useState(session.subject);
  const [topic, setTopic] = useState(session.topic);
  const [level, setLevel] = useState(session.level);
  const [objective, setObjective] = useState(session.objective);
  const dialogRef = useModalA11y(onClose);
  const es = session.language === "es";
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div ref={dialogRef} className="context-modal" role="dialog" aria-modal="true" aria-label={es ? "Editar contexto" : "Edit context"} tabIndex={-1} onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <div><span className="eyebrow">{es ? "Contexto detectado por IA" : "AI-detected context"}</span><h2>{es ? "Revisa los chips de la sesión" : "Review the session context"}</h2></div>
          <button className="icon-button" onClick={onClose} aria-label={es ? "Cerrar" : "Close"}>×</button>
        </div>
        <div className="context-form">
          <label><span>{es ? "Asignatura" : "Subject"}</span><input value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
          <label><span>{es ? "Tema" : "Topic"}</span><input value={topic} onChange={(e) => setTopic(e.target.value)} /></label>
          <label><span>{es ? "Nivel" : "Level"}</span><input value={level} onChange={(e) => setLevel(e.target.value)} /></label>
          <label className="context-span"><span>{es ? "Objetivo" : "Objective"}</span><textarea rows={4} value={objective} onChange={(e) => setObjective(e.target.value)} /></label>
        </div>
        <p className="tiny-note">{es ? "Editar el contexto no cambia automáticamente el mapa conceptual ya creado. Si el tema cambia por completo, conviene iniciar un chat nuevo." : "Editing context does not automatically rebuild the existing concept map. If the topic changes completely, start a new chat."}</p>
        <div className="modal-actions">
          <button className="secondary-button" onClick={onClose}>{es ? "Cancelar" : "Cancel"}</button>
          <button className="primary-button" disabled={busy} onClick={() => void onSave({ subject, topic, level, objective })}>{busy ? (es ? "Guardando…" : "Saving…") : (es ? "Guardar" : "Save")}</button>
        </div>
      </div>
    </div>
  );
}
