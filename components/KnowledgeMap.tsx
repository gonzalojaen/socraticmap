"use client";

import { useMemo, useState } from "react";
import { useModalA11y } from "./useModalA11y";
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import type { ConceptState, Language } from "@/lib/types";

type KnowledgeNodeData = {
  concept: ConceptState;
  compact?: boolean;
  language: Language;
};

function statusClass(status: ConceptState["status"]) {
  return `concept-node status-${status}`;
}

function statusLabel(status: ConceptState["status"], language: Language) {
  const labels = {
    unknown: language === "es" ? "Sin evidencia" : "No evidence",
    fragile: language === "es" ? "Incipiente" : "Emerging",
    developing: language === "es" ? "En desarrollo" : "Developing",
    strong: language === "es" ? "Sólido" : "Strong",
    mastered: language === "es" ? "Muy sólido" : "Very strong",
  };
  return labels[status];
}

function KnowledgeNode({ data }: NodeProps<Node<KnowledgeNodeData>>) {
  const concept = data.concept;
  return (
    <div className={statusClass(concept.status)}>
      <Handle type="target" position={Position.Top} className="node-handle" />
      <div className="concept-node__topline">
        <span className="concept-node__label">{concept.label}</span>
        <span className="concept-node__score">{Math.round(concept.mastery)}%</span>
      </div>
      <div className="concept-node__status">{statusLabel(concept.status, data.language)}</div>
      <div className="mastery-track" aria-label={`${concept.label}: ${statusLabel(concept.status, data.language)}`}>
        <div className="mastery-fill" style={{ width: `${concept.mastery}%` }} />
      </div>
      {!data.compact ? (
        <div className="concept-node__evidence">
          {concept.lastEvidence ?? (data.language === "es" ? "Todavía no hay evidencia directa." : "No direct evidence yet.")}
        </div>
      ) : null}
      <Handle type="source" position={Position.Bottom} className="node-handle" />
    </div>
  );
}

const nodeTypes = { knowledge: KnowledgeNode };

function depthOf(concept: ConceptState, byId: Map<string, ConceptState>) {
  let depth = 0;
  let cursor = concept;
  const visited = new Set<string>();
  while (cursor.parentId && byId.has(cursor.parentId) && !visited.has(cursor.parentId)) {
    visited.add(cursor.parentId);
    depth += 1;
    cursor = byId.get(cursor.parentId)!;
    if (depth > 6) break;
  }
  return depth;
}

function graphElements(concepts: ConceptState[], compact: boolean, language: Language) {
  const byId = new Map(concepts.map((c) => [c.id, c]));
  const levels = new Map<number, ConceptState[]>();
  for (const concept of concepts) {
    const depth = depthOf(concept, byId);
    levels.set(depth, [...(levels.get(depth) ?? []), concept]);
  }

  const nodes: Node<KnowledgeNodeData>[] = [];
  for (const [depth, levelConcepts] of levels.entries()) {
    const width = compact ? 170 : 245;
    const gap = compact ? 24 : 45;
    const total = levelConcepts.length * width + Math.max(0, levelConcepts.length - 1) * gap;
    levelConcepts.forEach((concept, index) => {
      nodes.push({
        id: concept.id,
        type: "knowledge",
        position: {
          x: index * (width + gap) - total / 2 + width / 2,
          y: depth * (compact ? 118 : 165),
        },
        data: { concept, compact, language },
        draggable: !compact,
      });
    });
  }

  const edges: Edge[] = concepts
    .filter((concept) => concept.parentId && byId.has(concept.parentId))
    .map((concept) => ({
      id: `${concept.parentId}-${concept.id}`,
      source: concept.parentId!,
      target: concept.id,
      animated: concept.mastery >= 65,
      style: { strokeWidth: 2, stroke: "#c8d5d1" },
    }));

  return { nodes, edges };
}

export default function KnowledgeMap({
  concepts,
  compact = false,
  language = "en",
  onSelectConcept,
}: {
  concepts: ConceptState[];
  compact?: boolean;
  language?: Language;
  onSelectConcept?: (concept: ConceptState) => void;
}) {
  const { nodes, edges } = useMemo(() => graphElements(concepts, compact, language), [concepts, compact, language]);

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      fitView
      fitViewOptions={{ padding: compact ? 0.2 : 0.3 }}
      minZoom={0.42}
      maxZoom={1.6}
      nodesConnectable={false}
      nodesDraggable={!compact}
      panOnDrag={!compact}
      zoomOnScroll={!compact}
      zoomOnPinch={!compact}
      preventScrolling={compact}
      onNodeClick={(_, node) => onSelectConcept?.((node.data as KnowledgeNodeData).concept)}
      proOptions={{ hideAttribution: true }}
    >
      <Background gap={24} size={1} color="#e5ebe8" />
      {!compact ? <Controls showInteractive={false} /> : null}
    </ReactFlow>
  );
}

export function KnowledgeMapModal({
  concepts,
  language = "en",
  onClose,
}: {
  concepts: ConceptState[];
  language?: Language;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState<ConceptState | null>(concepts[0] ?? null);
  const es = language === "es";
  const dialogRef = useModalA11y(onClose);
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div ref={dialogRef} className="map-modal" role="dialog" aria-modal="true" aria-label={es ? "Mapa de conocimiento ampliado" : "Expanded knowledge map"} tabIndex={-1} onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <div>
            <span className="eyebrow">{es ? "Modelo aprendido" : "Learned model"}</span>
            <h2>{es ? "Mapa de conocimiento" : "Knowledge map"}</h2>
            <p className="muted">{es ? "Estimaciones orientativas basadas en la evidencia observada durante esta sesión." : "Directional estimates based on evidence observed during this session."}</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label={es ? "Cerrar mapa" : "Close map"}>×</button>
        </div>
        <div className="map-modal__body">
          <div className="map-modal__canvas">
            <KnowledgeMap concepts={concepts} language={language} onSelectConcept={setSelected} />
          </div>
          <aside className="evidence-panel">
            <span className="eyebrow">{es ? "Libro de evidencias" : "Evidence ledger"}</span>
            {selected ? (
              <>
                <h3>{selected.label}</h3>
                <div className="status-hero">{statusLabel(selected.status, language)}</div>
                <div className="evidence-meta-grid">
                  <div><span>{es ? "Estimación" : "Estimate"}</span><strong>{Math.round(selected.mastery)}%</strong></div>
                  <div><span>{es ? "Confianza" : "Confidence"}</span><strong>{Math.round(selected.confidence * 100)}%</strong></div>
                  <div><span>{es ? "Evidencias" : "Evidence"}</span><strong>{selected.evidenceCount}</strong></div>
                </div>
                <div className="before-after-mini">
                  <span>{es ? "Inicio" : "Started"} {Math.round(selected.initialMastery)}%</span>
                  <span>{es ? "Ahora" : "Now"} {Math.round(selected.mastery)}%</span>
                </div>
                <h4>{es ? "Evidencia observada" : "Observed evidence"}</h4>
                {selected.evidence.length ? (
                  <ul className="evidence-list">
                    {selected.evidence.map((evidence, index) => <li key={`${evidence}-${index}`}>{evidence}</li>)}
                  </ul>
                ) : (
                  <p className="muted">{es ? "Aún no hay evidencia directa. Sin evidencia no significa incorrecto." : "No direct evidence yet. No evidence is different from incorrect."}</p>
                )}
                <p className="tiny-note">{es ? "Esta estimación no es una prueba psicométrica ni una calificación académica." : "This estimate is not a psychometric test or an academic grade."}</p>
              </>
            ) : null}
          </aside>
        </div>
      </div>
    </div>
  );
}
