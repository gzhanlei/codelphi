import Link from "next/link";
import { pick, type UiLocale } from "@/lib/ui-locale";
import { FormError, ProductSubmitButton } from "./form-feedback";

const COPY = {
  immediate: { "zh-CN": "添加后立即分析", en: "Analyze immediately after adding" },
  firstRun: {
    "zh-CN": "首次分析预留 1 SAU，成功后结算，失败释放；工作区自有模型的费用另计。提交后先验证仓库并创建产品，排队与运行状态每 3 秒自动刷新。",
    en: "The first analysis reserves 1 SAU, captured on success and released on failure. Your workspace model provider charges separately. CoDelphi validates the repository and creates the product first; queued and running states refresh every 3 seconds.",
  },
  noModel: {
    "zh-CN": "工作区还没有配置模型。可以只添加产品，或先到设置页完成模型配置再立即分析。",
    en: "This workspace has no model configured. Add without analyzing, or configure a model in Settings before running immediate analysis.",
  },
  settings: { "zh-CN": "去配置模型 →", en: "Configure a model →" },
  cancel: { "zh-CN": "取消", en: "Cancel" },
} as const;

export function ProductSubmissionSection({ analyze, error, pending, modelConfigured = true, locale = "zh-CN", onAnalyze }: { analyze: boolean; error: string; pending: boolean; modelConfigured?: boolean; locale?: UiLocale; onAnalyze: (value: boolean) => void }) {
  return (
    <>
      <label className="analysis-option"><input type="checkbox" checked={analyze} onChange={(event) => onAnalyze(event.target.checked)} /><span><strong>{pick(locale, COPY.immediate)}</strong><small>{pick(locale, COPY.firstRun)}</small></span></label>
      {analyze && !modelConfigured ? <p className="overview-note" role="status">{pick(locale, COPY.noModel)} <Link href="/settings">{pick(locale, COPY.settings)}</Link></p> : null}
      <FormError message={error} />
      <div className="form-actions"><Link href="/" className="cancel-link">{pick(locale, COPY.cancel)}</Link><ProductSubmitButton pending={pending} analyze={analyze} locale={locale} /></div>
    </>
  );
}
