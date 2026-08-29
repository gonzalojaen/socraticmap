"use client";

import { useState } from "react";
import type { LearnerProfile } from "@/lib/types";
import { useModalA11y } from "./useModalA11y";

export default function ProfileModal({
  profile,
  learnedSummary,
  onSave,
  onClose,
}: {
  profile: LearnerProfile;
  learnedSummary: { sessions: number; concepts: number; evidence: number };
  onSave: (profile: LearnerProfile) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<LearnerProfile>({ ...profile, language: "en" });
  const dialogRef = useModalA11y(onClose);

  function update<K extends keyof LearnerProfile>(key: K, value: LearnerProfile[K]) {
    setDraft((current) => ({ ...current, [key]: value, language: "en" }));
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        className="profile-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Learner profile"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <span className="eyebrow">Declared profile</span>
            <h2>Personalize how the tutor supports you</h2>
            <p className="muted">You control these preferences. Your learned knowledge model is built separately from observed reasoning.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close profile">×</button>
        </div>

        <div className="profile-layout">
          <div className="profile-form-grid">
            <label>
              <span>Optional name</span>
              <input value={draft.displayName} onChange={(e) => update("displayName", e.target.value)} placeholder="How should I address you?" />
            </label>
            <label>
              <span>Course / programme <em>optional</em></span>
              <input value={draft.courseProgramme || ""} onChange={(e) => update("courseProgramme", e.target.value)} placeholder="Year 12 Science, Computer Science degree…" />
            </label>
            <label>
              <span>Academic level <em>optional</em></span>
              <input value={draft.academicStage} onChange={(e) => update("academicStage", e.target.value)} placeholder="High school, A-level, first-year university…" />
            </label>
            <label>
              <span>Country / curriculum</span>
              <input value={draft.curriculum} onChange={(e) => update("curriculum", e.target.value)} placeholder="US · AP, IB, A-levels…" />
            </label>
            <label>
              <span>Optional age range</span>
              <input value={draft.ageRange} onChange={(e) => update("ageRange", e.target.value)} placeholder="16–18" />
            </label>
            <label>
              <span>Level of detail</span>
              <select value={draft.detailPreference} onChange={(e) => update("detailPreference", e.target.value as LearnerProfile["detailPreference"])}>
                <option value="concise">Concise</option>
                <option value="balanced">Balanced</option>
                <option value="detailed">Detailed</option>
              </select>
            </label>
            <label>
              <span>Pace</span>
              <select value={draft.pacePreference} onChange={(e) => update("pacePreference", e.target.value as LearnerProfile["pacePreference"])}>
                <option value="slow">Step by step</option>
                <option value="balanced">Balanced</option>
                <option value="fast">Fast</option>
              </select>
            </label>
            <label className="profile-span-2">
              <span>Goals</span>
              <textarea rows={3} value={draft.goals} onChange={(e) => update("goals", e.target.value)} placeholder="Pass calculus, prepare an exam, understand physics…" />
            </label>
            <label className="profile-span-2">
              <span>Interests for examples</span>
              <input value={draft.interests} onChange={(e) => update("interests", e.target.value)} placeholder="Sports, music, games, economics…" />
            </label>
            <label className="profile-span-2">
              <span>Accessibility preferences</span>
              <input value={draft.accessibility} onChange={(e) => update("accessibility", e.target.value)} placeholder="Short sentences, dyslexia-friendly wording, keyboard navigation…" />
            </label>
          </div>

          <aside className="learned-profile-card">
            <span className="eyebrow">Learned model</span>
            <h3>Not manually editable</h3>
            <p>It is built only from evidence observed in your sessions, keeping declared preferences separate from demonstrated knowledge.</p>
            <div className="learned-stats">
              <div><strong>{learnedSummary.sessions}</strong><span>sessions</span></div>
              <div><strong>{learnedSummary.concepts}</strong><span>concepts</span></div>
              <div><strong>{learnedSummary.evidence}</strong><span>evidence</span></div>
            </div>
            <p className="tiny-note">Estimates are directional and based on this learning experience; they are not a validated psychometric measure.</p>
          </aside>
        </div>

        <div className="modal-actions">
          <button className="secondary-button" onClick={onClose}>Cancel</button>
          <button className="primary-button" onClick={() => { onSave({ ...draft, language: "en" }); onClose(); }}>Save profile</button>
        </div>
      </div>
    </div>
  );
}
