import type { ScenarioRow } from "@/lib/types";
import { scenarioBeingEdited, scenarioEditorKey } from "@/lib/spec-editor-ui";
import { ScenarioForm } from "./scenario-form";
import { ScenarioTable } from "./scenario-table";
import { ScenarioCard } from "./scenario-card";

function ScenarioList({ slug, scenarios, view, onEdit, onDelete, canEdit }: { slug: string; scenarios: ScenarioRow[]; view: "list" | "table"; onEdit: (scenario: ScenarioRow) => void; onDelete: (scenario: ScenarioRow) => void; canEdit: boolean }) {
  return view === "table"
    ? <ScenarioTable scenarios={scenarios} onEdit={onEdit} onDelete={onDelete} canEdit={canEdit} />
    : <div className="scenario-list">{scenarios.map((scenario) => <ScenarioCard slug={slug} scenario={scenario} onEdit={() => onEdit(scenario)} onDelete={() => onDelete(scenario)} canEdit={canEdit} key={scenario.id} />)}</div>;
}

function ScenarioResults({ slug, scenarios, view, onEdit, onDelete, canEdit }: { slug: string; scenarios: ScenarioRow[]; view: "list" | "table"; onEdit: (scenario: ScenarioRow) => void; onDelete: (scenario: ScenarioRow) => void; canEdit: boolean }) {
  if (!scenarios.length) return <div className="empty-state">{canEdit ? "没有匹配场景，调整筛选或新建一个场景。" : "没有匹配场景，请调整筛选。"}</div>;
  return <ScenarioList slug={slug} scenarios={scenarios} view={view} onEdit={onEdit} onDelete={onDelete} canEdit={canEdit} />;
}

export function ScenarioContent({ slug, editing, scenarios, view, featureId, onClose, onSaved, onEdit, onDelete, canEdit = true }: { slug: string; editing?: ScenarioRow | "new" | null; scenarios: ScenarioRow[]; view: "list" | "table"; featureId: number; onClose: () => void; onSaved: () => void; onEdit: (scenario: ScenarioRow) => void; onDelete: (scenario: ScenarioRow) => void; canEdit?: boolean }) {
  return (
    <>
      {canEdit && editing ? <ScenarioForm key={scenarioEditorKey(editing, featureId)} featureId={featureId} scenario={scenarioBeingEdited(editing)} onClose={onClose} onSaved={onSaved} /> : null}
      <ScenarioResults slug={slug} scenarios={scenarios} view={view} onEdit={onEdit} onDelete={onDelete} canEdit={canEdit} />
    </>
  );
}
