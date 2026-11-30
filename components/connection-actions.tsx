"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { errorMessage } from "../lib/error-message";
import { runConnectionAction } from "../lib/integration-client";
import { ConnectionActionButtons } from "./connection-action-buttons";
import { InlineMessage } from "./form-feedback";

type Action = "check" | "disconnect" | "delete";

interface ActionControls {
  isPending: () => boolean;
  setPending: (action: string) => void;
  setError: (message: string) => void;
  confirmDelete: (action: Action, kind: "github" | "repository") => boolean;
  refresh: () => void;
  runClient: typeof runConnectionAction;
}

export async function handleConnectionAction(id: number, action: Action, kind: "github" | "repository", controls: ActionControls) {
  if (controls.isPending()) return;
  if ((action === "delete" || action === "disconnect") && !controls.confirmDelete(action, kind)) return;
  controls.setPending(action);
  controls.setError("");
  try {
    const result = await controls.runClient(id, action, kind);
    controls.setError(result.error ?? "");
    controls.refresh();
  } catch (cause) {
    controls.setError(errorMessage(cause, "操作失败"));
  } finally {
    controls.setPending("");
  }
}

export function ConnectionActions({ id, status, kind = "github" }: { id: number; status: string; kind?: "github" | "repository" }) {
  const router = useRouter();
  const [pending, setPending] = useState("");
  const pendingRef = useRef(false);
  const [error, setError] = useState("");

  function updatePending(action: string) {
    pendingRef.current = Boolean(action);
    setPending(action);
  }

  async function run(action: Action) {
    await handleConnectionAction(id, action, kind, {
      isPending: () => pendingRef.current,
      setPending: updatePending,
      setError,
      confirmDelete: (action) => window.confirm(action === "disconnect"
        ? "断开后，CoDelphi 将停止使用此 GitHub 连接读取仓库。相关产品的自动分析可能暂停。确定断开吗？"
        : "删除后会清除 CoDelphi 保存的访问令牌，且不能撤销。确定删除此连接吗？"),
      refresh: router.refresh,
      runClient: runConnectionAction,
    });
  }

  return (
    <>
      <ConnectionActionButtons pending={pending} status={status} kind={kind} onRun={run} />
      <InlineMessage message={error} tone={error ? "alert" : "status"} />
    </>
  );
}
