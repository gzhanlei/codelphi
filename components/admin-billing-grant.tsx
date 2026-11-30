"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { pick, type UiLocale } from "@/lib/ui-locale";
import { BILLING_GRANT } from "@/lib/ui-strings/admin";

interface GrantReview {
  email: string;
  units: number;
  reason: string;
}

type GrantResult = { kind: "success" | "error"; text: string } | null;

/** 超管充值表单：按邮箱给任意用户发放 SAU（同 reason 幂等——重复提交不重复发放）。 */
export function AdminBillingGrant({ locale = "zh-CN" }: { locale?: UiLocale } = {}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [units, setUnits] = useState("100");
  const [reason, setReason] = useState("");
  const [review, setReview] = useState<GrantReview | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<GrantResult>(null);

  async function grant(confirmed: GrantReview) {
    setPending(true);
    setResult(null);
    try {
      const response = await fetch("/api/admin/billing/grant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(confirmed),
      });
      const data = await response.json();
      if (!response.ok) {
        setResult({
          kind: "error",
          text: pick(locale, BILLING_GRANT.requestFailed)
            .replace("{status}", String(response.status))
            .replace("{message}", data.message ?? data.error ?? pick(locale, BILLING_GRANT.unknownError)),
        });
        return;
      }
      setResult({
        kind: "success",
        text: data.granted
          ? pick(locale, BILLING_GRANT.granted)
              .replace("{units}", String(confirmed.units))
              .replace("{email}", confirmed.email)
              .replace("{remaining}", String(data.newRemaining))
          : pick(locale, BILLING_GRANT.idempotentReplay).replace("{remaining}", String(data.newRemaining)),
      });
      setReview(null);
      router.refresh();
    } catch (error) {
      setResult({
        kind: "error",
        text: error instanceof Error ? error.message : pick(locale, BILLING_GRANT.networkFailed),
      });
    } finally {
      setPending(false);
    }
  }

  const numericUnits = Number(units);
  const trimmedReason = reason.trim();
  const valid = email.includes("@") && Number.isInteger(numericUnits) && numericUnits > 0 && numericUnits <= 100_000 && trimmedReason.length >= 8;
  const missing = [
    !email.includes("@") ? pick(locale, BILLING_GRANT.missingEmail) : null,
    !(Number.isInteger(numericUnits) && numericUnits > 0 && numericUnits <= 100_000) ? pick(locale, BILLING_GRANT.missingUnits) : null,
    trimmedReason.length < 8 ? pick(locale, BILLING_GRANT.missingReason) : null,
  ].filter((item): item is string => item !== null);

  function beginReview() {
    if (!valid) return;
    setResult(null);
    setReview({ email: email.trim(), units: numericUnits, reason: trimmedReason });
  }

  return (
    <div className="panel">
      <h2>{pick(locale, BILLING_GRANT.heading)}</h2>
      <p>{pick(locale, BILLING_GRANT.body)}</p>
      <div className="invite-form" style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
        <label className="field" style={{ flex: "1 1 220px", minWidth: 220 }}>
          <span>{pick(locale, BILLING_GRANT.emailLabel)}</span>
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="user@example.com" required />
        </label>
        <label className="field" style={{ flex: "0 0 120px", width: 120, maxWidth: 120 }}>
          <span>{pick(locale, BILLING_GRANT.unitsLabel)}</span>
          <input type="number" min={1} max={100_000} step={1} value={units} onChange={(event) => setUnits(event.target.value)} required />
        </label>
        <label className="field" style={{ flex: "1 1 240px", minWidth: 240 }}>
          <span>{pick(locale, BILLING_GRANT.reasonLabel)}</span>
          <input value={reason} onChange={(event) => setReason(event.target.value)} placeholder={pick(locale, BILLING_GRANT.reasonPlaceholder)} maxLength={120} required />
        </label>
        <button className="primary-button" type="button" disabled={pending || !valid} onClick={beginReview}>
          {pick(locale, BILLING_GRANT.reviewButton)}
        </button>
        {!valid && missing.length > 0 ? <p className="overview-note" style={{ margin: 0 }}>{pick(locale, BILLING_GRANT.missingPrefix)}{missing.join(pick(locale, BILLING_GRANT.missingSeparator))}{pick(locale, BILLING_GRANT.missingSuffix)}</p> : null}
      </div>

      {review ? (
        <div className="overview-panel" role="group" aria-label={pick(locale, BILLING_GRANT.confirmHeading)}>
          <h3>{pick(locale, BILLING_GRANT.confirmHeading)}</h3>
          <p>{pick(locale, BILLING_GRANT.confirmBody)}</p>
          <dl>
            <div><dt>{pick(locale, BILLING_GRANT.emailLabel)}</dt><dd><strong>{review.email}</strong></dd></div>
            <div><dt>{pick(locale, BILLING_GRANT.unitsLabel)}</dt><dd><strong>{review.units} SAU</strong></dd></div>
            <div><dt>{pick(locale, BILLING_GRANT.reasonLabel)}</dt><dd><strong>{review.reason}</strong></dd></div>
          </dl>
          <div className="page-actions">
            <button className="primary-button" type="button" disabled={pending} onClick={() => grant(review)}>
              {pending ? pick(locale, BILLING_GRANT.granting) : pick(locale, BILLING_GRANT.confirmHeading)}
            </button>
            <button className="secondary-button" type="button" disabled={pending} onClick={() => { setReview(null); setResult(null); }}>
              {pick(locale, BILLING_GRANT.cancel)}
            </button>
          </div>
        </div>
      ) : null}

      {result ? <p role={result.kind === "error" ? "alert" : "status"} className={result.kind === "error" ? "error-text" : "success-text"}>{result.text}</p> : null}
    </div>
  );
}
