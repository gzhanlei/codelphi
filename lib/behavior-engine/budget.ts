import { readFileSync, writeFileSync } from "node:fs";
import type { BudgetState, UsageRecord } from "./types.js";

/** 每 token 单价（CNY）。内置默认值按 DeepSeek 官方价格页核对（2026-11-29，deepseek-flash 峰值价保守取整，谷值为峰值一半）。
 *  换服务商/调价时用 CODELPHI_PRICING_JSON（同形状 JSON）覆盖，不内置猜测任何其他服务商的价格。 */
export interface TokenPricing {
  inputPerMTokCny: number;
  outputPerMTokCny: number;
  reasoningPerMTokCny: number;
  inputCacheHitPerMTokCny: number;
}

export const DEFAULT_PRICING: TokenPricing = {
  inputPerMTokCny: 2.16,
  outputPerMTokCny: 8.64,
  reasoningPerMTokCny: 8.64,
  inputCacheHitPerMTokCny: 0.044,
};

export function loadPricing(overrideJson?: string): TokenPricing {
  const raw = overrideJson?.trim() ? (JSON.parse(overrideJson) as Partial<TokenPricing>) : {};
  return {
    inputPerMTokCny: raw.inputPerMTokCny ?? DEFAULT_PRICING.inputPerMTokCny,
    outputPerMTokCny: raw.outputPerMTokCny ?? DEFAULT_PRICING.outputPerMTokCny,
    reasoningPerMTokCny: raw.reasoningPerMTokCny ?? DEFAULT_PRICING.reasoningPerMTokCny,
    inputCacheHitPerMTokCny: raw.inputCacheHitPerMTokCny ?? DEFAULT_PRICING.inputCacheHitPerMTokCny,
  };
}

export function estimateCostCny(input: { promptTokens: number; completionTokens: number; reasoningTokens: number; cachedTokens: number }, pricing: TokenPricing): number {
  const m = 1_000_000;
  const billedInput = Math.max(0, input.promptTokens - input.cachedTokens);
  return (
    (billedInput / m) * pricing.inputPerMTokCny +
    (input.cachedTokens / m) * pricing.inputCacheHitPerMTokCny +
    (input.completionTokens / m) * pricing.outputPerMTokCny +
    (input.reasoningTokens / m) * pricing.reasoningPerMTokCny
  );
}

export class BudgetExhaustedError extends Error {
  constructor() {
    super("预算到顶：停止后续模型调用（决策稿 §9：到顶即停而不是无控调用）");
    this.name = "BudgetExhaustedError";
  }
}

export class Budget {
  private state: BudgetState;

  constructor(private readonly statePath: string, capCny: number) {
    try {
      this.state = JSON.parse(readFileSync(statePath, "utf8")) as BudgetState;
    } catch {
      this.state = { capCny, spentCny: 0, records: [] };
    }
    this.state.capCny = capCny;
  }

  get spentCny(): number {
    return this.state.spentCny;
  }

  get exceeded(): boolean {
    return this.state.spentCny >= this.state.capCny;
  }

  record(record: UsageRecord): void {
    this.state.records.push(record);
    this.state.spentCny += record.estimatedCostCny;
    writeFileSync(this.statePath, JSON.stringify(this.state, null, 2));
  }

  /** 跑完一个阶段输出账单。 */
  bill(stage: string): string {
    const lines = this.state.records.filter((r) => r.stage === stage);
    const sum = (pick: (r: UsageRecord) => number) => lines.reduce((t, r) => t + pick(r), 0);
    return `账单[${stage}]：${lines.length} 次请求；输入 ${sum((r) => r.promptTokens)} tok（缓存命中另计）；输出 ${sum((r) => r.completionTokens)} tok（思考 ${sum((r) => r.reasoningTokens)}）；累计 ≈ ¥${this.state.spentCny.toFixed(2)} / 上限 ¥${this.state.capCny}`;
  }
}
