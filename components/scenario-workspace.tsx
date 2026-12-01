"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { ScenarioRow } from "@/lib/types";
import { scenarioMatches } from "@/lib/feature-tree";
import { deleteConfirmedScenario } from "@/lib/spec-editor-client";
import { errorMessage } from "@/lib/error-message";
import { FormError } from "./form-feedback";
import { useDemoGuard } from "./demo-mode";
import { ScenarioTools } from "./scenario-tools";
import { ScenarioContent } from "./scenario-content";

export function ScenarioWorkspace({ featureId, scenarios, canEdit = true }: { featureId: number; scenarios: ScenarioRow[]; canEdit?: boolean }) {
  const router = useRouter();
  const guard = useDemoGuard();
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"list" | "table">("list");
  const [editing, setEditing] = useState<ScenarioRow | "new" | null>(null);
  const [error, setError] = useState("");
  const filtered = scenarios.filter((scenario) => scenarioMatches(scenario, query, category));

  async function remove(scenario: ScenarioRow) {
    if (!canEdit || guard()) return;
    const deleted = await deleteConfirmedScenario(scenario).catch((cause) => {
      setError(errorMessage(cause, "删除场景失败"));
      return false;
    });
    if (deleted) router.refresh();
  }

  // 只读 demo 下编辑面板不该打开：编辑入口先过 demo guard，保存时再拦一次。
  const openEditing = (target: ScenarioRow | "new") => {
    if (!canEdit || guard()) return;
    setEditing(target);
  };

  return (
    <section className="scenario-workspace">
      <ScenarioTools category={category} query={query} view={view} scenarios={scenarios} onCategory={setCategory} onQuery={setQuery} onView={setView} onNew={() => openEditing("new")} canEdit={canEdit} />
      <FormError message={error} />
      <ScenarioContent editing={editing} scenarios={filtered} view={view} featureId={featureId} canEdit={canEdit} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); router.refresh(); }} onEdit={openEditing} onDelete={remove} />
    </section>
  );
}
