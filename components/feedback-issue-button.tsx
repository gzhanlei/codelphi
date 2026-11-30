"use client";

import { useState } from "react";
import { submitGithubIssue } from "../lib/feedback-client";
import { pick, type UiLocale } from "../lib/ui-locale";
import { ADMIN_FEEDBACK } from "../lib/ui-strings/admin";

export function issueActionLabel(pending: boolean, status: string, locale: UiLocale = "zh-CN") {
  if (pending) return pick(locale, ADMIN_FEEDBACK.issueCreating);
  if (status === "failed") return pick(locale, ADMIN_FEEDBACK.issueRetry);
  return pick(locale, ADMIN_FEEDBACK.issueCreate);
}

interface IssueControls {
  setPending: (pending: boolean) => void;
  setError: (message: string) => void;
  setIssueUrl: (url: string) => void;
  setStatus: (status: string) => void;
}

export async function handleGithubIssue(id: number, controls: IssueControls) {
  controls.setPending(true);
  controls.setError("");
  try {
    const url = await submitGithubIssue(id);
    controls.setIssueUrl(url);
    controls.setStatus("submitted");
  } catch (error) {
    controls.setError(error instanceof Error ? error.message : "GitHub Issue 创建失败");
    controls.setStatus("failed");
  } finally {
    controls.setPending(false);
  }
}

export function FeedbackIssueButton({ id, issueUrl: initialIssueUrl, status: initialStatus, locale = "zh-CN" }: { id: number; issueUrl: string | null; status: string; locale?: UiLocale }) {
  const [issueUrl, setIssueUrl] = useState(initialIssueUrl);
  const [status, setStatus] = useState(initialStatus);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const submit = () => handleGithubIssue(id, { setPending, setError, setIssueUrl, setStatus });

  if (issueUrl) return <a href={issueUrl} target="_blank" rel="noreferrer">{pick(locale, ADMIN_FEEDBACK.issueView)}</a>;
  return <span><button className="secondary-button" type="button" onClick={submit} disabled={pending}>{issueActionLabel(pending, status, locale)}</button>{error ? <small role="alert" className="error-text">{error}</small> : null}</span>;
}
