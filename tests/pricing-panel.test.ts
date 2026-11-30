import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PricingPanel } from "../components/pricing-panel";

const qrMock = vi.hoisted(() => ({ toDataURL: vi.fn() }));
vi.mock("qrcode", () => ({ default: { toDataURL: qrMock.toDataURL } }));

// A tiny hook runtime keeps these interaction tests in the repository's existing
// node environment. Assertions use the rendered markup and element event handlers,
// rather than adding a browser dependency or inspecting component internals.
const hooks = vi.hoisted(() => {
  interface HookSlot {
    value?: unknown;
    deps?: readonly unknown[];
    cleanup?: () => void;
  }
  const slots: HookSlot[] = [];
  let cursor = 0;
  let pending: Array<() => void> = [];
  const sameDeps = (left?: readonly unknown[], right?: readonly unknown[]) =>
    Boolean(left && right && left.length === right.length && left.every((value, index) => Object.is(value, right[index])));

  function begin() {
    cursor = 0;
    pending = [];
  }

  function commit() {
    for (const run of pending) run();
    pending = [];
  }

  function reset() {
    for (const slot of slots) slot?.cleanup?.();
    slots.length = 0;
    cursor = 0;
    pending = [];
  }

  const useState = vi.fn((initial: unknown) => {
    const index = cursor++;
    if (!slots[index]) slots[index] = { value: typeof initial === "function" ? initial() : initial };
    const setValue = (next: unknown) => {
      const current = slots[index].value;
      slots[index].value = typeof next === "function" ? next(current) : next;
    };
    return [slots[index].value, setValue];
  });

  const useRef = vi.fn((initial: unknown) => {
    const index = cursor++;
    if (!slots[index]) slots[index] = { value: { current: initial } };
    return slots[index].value;
  });

  const useCallback = vi.fn((callback: unknown, deps: readonly unknown[]) => {
    const index = cursor++;
    const previous = slots[index];
    if (previous && sameDeps(previous.deps, deps)) return previous.value;
    slots[index] = { ...previous, value: callback, deps };
    return callback;
  });

  const useEffect = vi.fn((effect: () => void | (() => void), deps?: readonly unknown[]) => {
    const index = cursor++;
    const previous = slots[index];
    if (previous && sameDeps(previous.deps, deps)) return;
    slots[index] = { ...previous, deps };
    pending.push(() => {
      previous?.cleanup?.();
      const cleanup = effect();
      slots[index].cleanup = typeof cleanup === "function" ? cleanup : undefined;
    });
  });

  return { begin, commit, reset, useState, useRef, useCallback, useEffect };
});

vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState: hooks.useState,
  useRef: hooks.useRef,
  useCallback: hooks.useCallback,
  useEffect: hooks.useEffect,
}));

const OFFERS = {
  plans: [{ planId: "pro", amount: 14900, includedSau: 300, durationMonths: 1 }],
  packs: [],
  overageEnabled: false,
};
const ORDER_NO = "cdlp_7_1700000000_ab12cd34";
const fetchMock = vi.fn();

type PanelElement = ReactElement<{
  children?: ReactNode;
  onClick?: () => Promise<void> | void;
}>;

function renderPanel(locale: "zh-CN" | "en" = "zh-CN") {
  hooks.begin();
  const tree = PricingPanel({ locale });
  hooks.commit();
  return tree;
}

async function settle() {
  for (let index = 0; index < 10; index += 1) await Promise.resolve();
}

function textContent(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textContent).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return textContent(node.props.children);
  return "";
}

function findButton(node: ReactNode, label: string): PanelElement {
  const match = searchButton(node, label);
  if (!match) throw new Error(`Button not found: ${label}`);
  return match;
}

function searchButton(node: ReactNode, label: string): PanelElement | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = searchButton(child, label);
      if (match) return match;
    }
  } else if (isValidElement<{ children?: ReactNode; onClick?: () => Promise<void> | void }>(node)) {
    if (node.type === "button" && textContent(node).includes(label)) return node as PanelElement;
    return searchButton(node.props.children, label);
  }
  return null;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function renderLoaded(locale: "zh-CN" | "en" = "zh-CN") {
  renderPanel(locale);
  await settle();
  return renderPanel(locale);
}

describe("PricingPanel offer states", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    qrMock.toDataURL.mockReset();
    qrMock.toDataURL.mockResolvedValue("data:image/png;base64,qr");
  });

  afterEach(() => {
    hooks.reset();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("shows configured offers with truthful quota copy and a bounded single plan card", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(OFFERS));
    const tree = await renderLoaded();
    const html = renderToStaticMarkup(tree);
    expect(html).toContain("pro");
    expect(html).toContain("¥149.00 / 1 个月");
    expect(html).toContain("每月包含 300 SAU");
    expect(html).toContain("失败不扣额度");
    expect(html).toContain("消费封顶可配");
    expect(html).toContain("max-width:420px");
    expect(html).not.toContain("永久保留");
    expect(html).not.toContain("定价校准中");
    expect(html).not.toContain("占位");
  });

  it("distinguishes an empty configured offer list from a load failure", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ plans: [], packs: [], overageEnabled: false }));
    const tree = await renderLoaded();
    const html = renderToStaticMarkup(tree);
    expect(html).toContain("当前没有可购买的套餐");
    expect(html).toContain("当前未配置可售套餐");
    expect(html).not.toContain("暂时无法加载");
    expect(html).not.toContain("定价校准中");
    expect(html).not.toContain("暂不开放购买");
  });

  it("keeps a configured pack-only shelf purchasable with the exact existing payload", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({
        plans: [],
        packs: [{ sku: "pack_100", amount: 9900, units: 100 }],
        overageEnabled: true,
      }))
      .mockResolvedValueOnce(jsonResponse({ orderNo: ORDER_NO, status: "pending", prepay: {} }, 201));
    let tree = await renderLoaded();
    let html = renderToStaticMarkup(tree);
    expect(html).toContain("超额包 pack_100");
    expect(html).not.toContain("当前没有可购买的套餐");
    await findButton(tree, "购买").props.onClick?.();
    await settle();
    tree = renderPanel();
    expect(fetchMock).toHaveBeenNthCalledWith(2, "/api/pay/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "overage_pack", packSku: "pack_100", channel: "wechat" }),
    });
    expect(renderToStaticMarkup(tree)).toContain("待支付订单");
  });

  it("shows a load failure and retries the pricing request", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    let tree = await renderLoaded();
    expect(renderToStaticMarkup(tree)).toContain("暂时无法加载定价");
    expect(renderToStaticMarkup(tree)).not.toContain("当前没有可购买的套餐");

    fetchMock.mockResolvedValueOnce(jsonResponse(OFFERS));
    await findButton(tree, "重试").props.onClick?.();
    await settle();
    tree = renderPanel();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(2, "/api/pay/pricing");
    expect(renderToStaticMarkup(tree)).toContain("订阅");
  });

  it("localizes a 401 and provides sign-in as the next action", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(OFFERS))
      .mockResolvedValueOnce(jsonResponse({ error: "unauthorized" }, 401));
    let tree = await renderLoaded();
    await findButton(tree, "订阅").props.onClick?.();
    await settle();
    tree = renderPanel();
    const html = renderToStaticMarkup(tree);
    expect(html).toContain("请先登录后再购买");
    expect(html).toContain("href=\"/login\"");
    expect(html).toContain("登录后重试");
    expect(html).not.toContain("待支付订单");
  });

  it("keeps purchasing enabled with a localized retry message when payment is unavailable", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(OFFERS))
      .mockResolvedValueOnce(jsonResponse({ error: "payment_unavailable" }, 409));
    let tree = await renderLoaded();
    await findButton(tree, "订阅").props.onClick?.();
    await settle();
    tree = renderPanel();
    const html = renderToStaticMarkup(tree);
    expect(html).toContain("支付服务暂不可用，请稍后重试");
    expect(html).toContain(">订阅</button>");
    expect(html).not.toContain("disabled=\"\"");
    expect(html).not.toContain("payment_unavailable");
  });

  it("preserves the exact subscription payload, QR/H5 flow, 3-second polling and successful quota link", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(OFFERS))
      .mockResolvedValueOnce(jsonResponse({
        orderNo: ORDER_NO,
        status: "pending",
        prepay: { codeUrl: "weixin://pay", h5Url: "https://pay.example.test/h5" },
      }, 201))
      .mockResolvedValueOnce(jsonResponse({ orderNo: ORDER_NO, status: "fulfilled", prepay: {} }));
    let tree = await renderLoaded();
    await findButton(tree, "订阅").props.onClick?.();
    await settle();
    tree = renderPanel();
    await settle();
    tree = renderPanel();

    expect(fetchMock).toHaveBeenNthCalledWith(2, "/api/pay/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "subscription", planId: "pro", durationMonths: 1, channel: "wechat" }),
    });
    let html = renderToStaticMarkup(tree);
    expect(html).toContain("待支付订单");
    expect(html).toContain("data:image/png;base64,qr");
    expect(html).toContain("href=\"https://pay.example.test/h5\"");
    expect(html).toContain("轮询中");
    expect(qrMock.toDataURL).toHaveBeenCalledWith("weixin://pay", { width: 440, margin: 1 });

    await vi.advanceTimersByTimeAsync(2_999);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    tree = renderPanel();
    expect(fetchMock).toHaveBeenNthCalledWith(3, `/api/pay/orders/${ORDER_NO}`);
    html = renderToStaticMarkup(tree);
    expect(html).toContain("订单状态：已完成");
    expect(html).toContain("href=\"/settings\"");
    expect(html).toContain("查看额度余额");
    expect(html).not.toContain("轮询中");

    await vi.advanceTimersByTimeAsync(9_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("localizes a terminal failed order and tells the buyer how to proceed", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(OFFERS))
      .mockResolvedValueOnce(jsonResponse({ orderNo: ORDER_NO, status: "pending", prepay: {} }, 201))
      .mockResolvedValueOnce(jsonResponse({ orderNo: ORDER_NO, status: "failed", prepay: {} }));
    let tree = await renderLoaded("en");
    await findButton(tree, "Subscribe").props.onClick?.();
    await settle();
    tree = renderPanel("en");
    await vi.advanceTimersByTimeAsync(3_000);
    await settle();
    tree = renderPanel("en");
    const html = renderToStaticMarkup(tree);
    expect(html).toContain("Order ");
    expect(html).toContain("Order status: Payment failed");
    expect(html).toContain("Choose a plan above and place a new order");
    expect(html).not.toContain("Pending order");
  });
});
