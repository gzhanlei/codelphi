"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { pick, type LocaleEntry, type UiLocale } from "@/lib/ui-locale";
import { PRICING_PANEL } from "@/lib/ui-strings/workspace";

/**
 * 套餐购买面板：POST /api/pay/orders 建单 → 展示渠道支付参数 → 每 3 秒轮询至终态。
 * 额度耗尽/闸门拒绝的语义在服务端（402/409），此处只做展示与轮询。
 */

interface PlanOffer {
  planId: string;
  amount: number;
  includedSau: number;
  durationMonths: number;
}
interface PackOffer {
  sku: string;
  amount: number;
  units: number;
}
interface Offers {
  plans: PlanOffer[];
  packs: PackOffer[];
  overageEnabled: boolean;
}
interface OrderState {
  orderNo: string;
  status: string;
  refundStatus?: string;
  prepay?: { codeUrl?: string | null; payUrl?: string | null; h5Url?: string | null };
}

export function PricingPanel({ locale = "zh-CN" }: { locale?: UiLocale }) {
  const L = PRICING_PANEL;
  const [offers, setOffers] = useState<Offers | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [order, setOrder] = useState<OrderState | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [authRequired, setAuthRequired] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const loadOffers = useCallback(async () => {
    setOffers(null);
    setLoadFailed(false);
    try {
      const response = await fetch("/api/pay/pricing");
      if (!response.ok) throw new Error("pricing_request_failed");
      setOffers(await response.json() as Offers);
    } catch {
      setOffers(null);
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void loadOffers();
  }, [loadOffers]);

  useEffect(() => () => {
    if (pollRef.current) clearInterval(pollRef.current);
  }, []);

  useEffect(() => {
    const codeUrl = order?.prepay?.codeUrl;
    if (!codeUrl || order?.status !== "pending") {
      setQrDataUrl(null);
      return;
    }
    QRCode.toDataURL(codeUrl, { width: 440, margin: 1 }).then(setQrDataUrl).catch(() => setQrDataUrl(null));
  }, [order?.prepay?.codeUrl, order?.status]);

  const purchase = useCallback(async (body: Record<string, unknown>) => {
    setPending(true);
    setMessage("");
    setAuthRequired(false);
    try {
      const response = await fetch("/api/pay/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // 支付宝暂不开放（渠道参数服务端保留，恢复时只需加回渠道切换）
        body: JSON.stringify({ ...body, channel: "wechat" }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 401) {
          setMessage(pick(locale, L.loginRequired));
          setAuthRequired(true);
        } else if (data.error === "payment_unavailable" || data.error === "billing_state_conflict") {
          setMessage(pick(locale, L.paymentUnavailable));
        } else {
          setMessage(typeof data.error === "string" ? data.error : pick(locale, L.orderFailed));
        }
        return;
      }
      setOrder(data as OrderState);
    } catch {
      setMessage(pick(locale, L.orderFailed));
    } finally {
      setPending(false);
    }
  }, [locale, L]);

  // 订单轮询：pending 每 3 秒查一次，终态停止；暂时性查单失败保留下次轮询。
  useEffect(() => {
    if (!order || order.status !== "pending") return;
    pollRef.current = setInterval(async () => {
      try {
        const response = await fetch(`/api/pay/orders/${order.orderNo}`);
        if (!response.ok) return;
        const data = (await response.json()) as OrderState;
        if (data.status !== "pending") setOrder(data);
      } catch {
        // 网络恢复后由下一次 3 秒轮询继续对账。
      }
    }, 3_000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [order]);

  if (loadFailed) {
    return (
      <div className="panel" role="alert">
        <h2>{pick(locale, L.loadFailureHeading)}</h2>
        <p>{pick(locale, L.loadFailureBody)}</p>
        <button className="primary-button" type="button" onClick={() => void loadOffers()}>{pick(locale, L.retryButton)}</button>
      </div>
    );
  }
  if (!offers) return <div className="panel"><p>{pick(locale, L.loading)}</p></div>;
  if (offers.plans.length === 0 && (!offers.overageEnabled || offers.packs.length === 0)) {
    return (
      <div className="panel">
        <h2>{pick(locale, L.emptyHeading)}</h2>
        <p>{pick(locale, L.emptyBody)}</p>
      </div>
    );
  }

  const statusLabels: Record<string, LocaleEntry> = {
    pending: L.statusPending,
    paid: L.statusPaid,
    fulfilled: L.statusFulfilled,
    failed: L.statusFailed,
    closed: L.statusClosed,
    refunded: L.statusRefunded,
  };
  const statusLabel = order
    ? statusLabels[order.status]
      ? pick(locale, statusLabels[order.status])
      : `${pick(locale, L.statusUnknownPrefix)}${order.status}${pick(locale, L.statusUnknownSuffix)}`
    : "";
  const nextAction = order?.status === "failed"
    ? pick(locale, L.failedNextAction)
    : order?.status === "closed"
      ? pick(locale, L.closedNextAction)
      : order?.status === "refunded"
        ? pick(locale, L.refundedNextAction)
        : order && order.status !== "pending" && order.status !== "paid" && order.status !== "fulfilled"
          ? pick(locale, L.statusNextAction)
          : "";

  return (
    <>
      <div className="pricing-grid">
        {offers.plans.map((plan) => (
          <div className="panel pricing-card" key={plan.planId} style={offers.plans.length === 1 ? { maxWidth: 420, width: "100%" } : undefined}>
            <h2>{plan.planId}</h2>
            <p className="price">¥{(plan.amount / 100).toFixed(2)} / {plan.durationMonths}{pick(locale, L.priceMonthUnit)}</p>
            <p>{pick(locale, L.monthlyIncludePrefix)}{plan.includedSau}{pick(locale, L.monthlyIncludeSuffix)}</p>
            <p>{pick(locale, L.planPromise)}</p>
            <button className="primary-button" type="button" disabled={pending}
              onClick={() => purchase({ kind: "subscription", planId: plan.planId, durationMonths: plan.durationMonths })}>
              {pending ? pick(locale, L.ordering) : pick(locale, L.subscribeButton)}
            </button>
          </div>
        ))}
        {offers.overageEnabled
          ? offers.packs.map((pack) => (
            <div className="panel pricing-card" key={pack.sku}>
              <h2>{pick(locale, L.packHeadingPrefix)}{pack.sku}</h2>
              <p className="price">¥{(pack.amount / 100).toFixed(2)}</p>
              <p>{pick(locale, L.packExtraPrefix)}{pack.units}{pick(locale, L.packExtraSuffix)}</p>
              <button className="primary-button" type="button" disabled={pending}
                onClick={() => purchase({ kind: "overage_pack", packSku: pack.sku })}>
                {pending ? pick(locale, L.ordering) : pick(locale, L.buyButton)}
              </button>
            </div>
          ))
          : null}
      </div>

      {order ? (
        <div className="panel" id="pay-panel">
          <h2>{pick(locale, order.status === "pending" ? L.pendingOrderPrefix : L.orderPrefix)}{order.orderNo.slice(0, 18)}…</h2>
          <p>{pick(locale, L.statusPrefix)}{statusLabel}{nextAction ? <>{pick(locale, L.statusPeriod)} {nextAction}</> : null}</p>
          {order.status === "pending" ? (
            <>
              {order.prepay?.codeUrl ? (
                <>
                  {qrDataUrl ? <img src={qrDataUrl} alt={pick(locale, L.qrAlt)} width={220} height={220} style={{ border: "1px solid #ddd", borderRadius: 8 }} /> : null}
                  <p>{pick(locale, L.wechatScan)}<br /><code className="pay-code">{order.prepay.codeUrl}</code></p>
                </>
              ) : null}
              {order.prepay?.h5Url ? <p><a href={order.prepay.h5Url} target="_blank" rel="noreferrer">{pick(locale, L.wechatH5Link)}</a></p> : null}
              <p>{pick(locale, L.pollingNote)}</p>
            </>
          ) : order.status === "fulfilled" || order.status === "paid" ? (
            <p className="success-text">{pick(locale, L.paidNotice)} <a href="/settings" className="text-button">{pick(locale, L.viewQuotaLink)}</a></p>
          ) : null}
        </div>
      ) : null}
      {message ? <p className="error-text" role="alert">{message}{authRequired ? <> <a href="/login" className="text-button">{pick(locale, L.loginAction)}</a></> : null}</p> : null}
    </>
  );
}
