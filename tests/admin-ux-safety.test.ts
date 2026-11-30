import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminBillingGrant } from "../components/admin-billing-grant";
import { AdminPayOrders, type AdminOrderRow } from "../components/admin-pay-orders";

const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }));
const refresh = vi.hoisted(() => vi.fn());

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)): [T, (next: T | ((previous: T) => T)) => void] => {
      const index = hooks.cursor++;
      if (index >= hooks.values.length) {
        hooks.values[index] = typeof initial === "function" ? (initial as () => T)() : initial;
      }
      const setValue = (next: T | ((previous: T) => T)) => {
        hooks.values[index] = typeof next === "function"
          ? (next as (previous: T) => T)(hooks.values[index] as T)
          : next;
      };
      return [hooks.values[index] as T, setValue];
    },
  };
});

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

type TestElement = ReactElement<Record<string, unknown> & { children?: ReactNode }>;

function render(component: () => ReactElement) {
  hooks.cursor = 0;
  return component();
}

function findAll(node: ReactNode, predicate: (element: TestElement) => boolean, found: TestElement[] = []): TestElement[] {
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, found);
    return found;
  }
  if (!isValidElement(node)) return found;
  const element = node as TestElement;
  if (predicate(element)) found.push(element);
  findAll(element.props.children, predicate, found);
  return found;
}

function text(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join("");
  if (!isValidElement(node)) return "";
  return text((node as TestElement).props.children);
}

function button(root: ReactNode, label: string) {
  const match = findAll(root, (element) => element.type === "button" && text(element).includes(label))[0];
  if (!match) throw new Error(`Button not found: ${label}. Rendered: ${text(root)}`);
  return match;
}

async function click(element: TestElement) {
  const handler = element.props.onClick as (() => void | Promise<void>) | undefined;
  await handler?.();
}

function change(element: TestElement, value: string) {
  const handler = element.props.onChange as ((event: { target: { value: string } }) => void) | undefined;
  handler?.({ target: { value } });
}

function input(root: ReactNode, predicate: (props: TestElement["props"]) => boolean = () => true) {
  const match = findAll(root, (element) => element.type === "input" && predicate(element.props))[0];
  if (!match) throw new Error(`Input not found. Rendered: ${text(root)}`);
  return match;
}

function response(ok: boolean, status: number, data: Record<string, unknown>) {
  return { ok, status, json: vi.fn(async () => data) } as unknown as Response;
}

const order = {
  order_no: "order-full-1234567890-1234567890-1234567890",
  platform_order_no: "platform-1",
  kind: "subscription",
  channel: "wechat",
  amount: 12345,
  status: "paid",
  refund_status: "none",
  refund_amount: null,
  created_at: "2026-11-30T12:00:00.000Z",
  paid_at: "2026-11-30T12:01:00.000Z",
  fulfilled_at: null,
  organization_name: "Acme Workspace",
  organization_slug: "acme",
} as AdminOrderRow;

beforeEach(() => {
  hooks.values.length = 0;
  hooks.cursor = 0;
  refresh.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("manual SAU grant confirmation safety", () => {
  it("requires a deliberate reason or ticket before review and sends no fetch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    let root = render(AdminBillingGrant);
    change(input(root, (props) => props.type === "email"), "person@example.com");
    root = render(AdminBillingGrant);
    change(input(root, (props) => props.type === "number"), "25");
    root = render(AdminBillingGrant);
    change(input(root, (props) => props.type !== "email" && props.type !== "number"), "topup");
    root = render(AdminBillingGrant);

    const reviewButton = button(root, "发放");
    expect(reviewButton.props.disabled).toBe(true);
    await click(reviewButton);
    root = render(AdminBillingGrant);
    expect(text(root)).not.toContain("确认发放");
    expect(text(root)).toContain("至少 8 个字符");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  async function fillAndReview(fetchMock: ReturnType<typeof vi.fn>) {
    vi.stubGlobal("fetch", fetchMock);
    let root = render(AdminBillingGrant);
    change(input(root, (props) => props.type === "email"), "person@example.com");
    root = render(AdminBillingGrant);
    change(input(root, (props) => props.type === "number"), "25");
    root = render(AdminBillingGrant);
    change(input(root, (props) => props.type !== "email" && props.type !== "number"), "INC-2048：误扣额度补偿");
    root = render(AdminBillingGrant);
    await click(button(root, "发放"));
    return render(AdminBillingGrant);
  }

  it("reviews email, units and the deliberate reason inline before any fetch", async () => {
    const fetchMock = vi.fn();
    const root = await fillAndReview(fetchMock);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(text(root)).toContain("确认发放");
    expect(text(root)).toContain("person@example.com");
    expect(text(root)).toContain("25 SAU");
    expect(text(root)).toContain("INC-2048：误扣额度补偿");
  });

  it("cancel closes the review with zero fetches", async () => {
    const fetchMock = vi.fn();
    let root = await fillAndReview(fetchMock);
    await click(button(root, "取消"));
    root = render(AdminBillingGrant);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(text(root)).not.toContain("确认发放");
  });

  it("maps API failure to an alert with error styling, never green success", async () => {
    const fetchMock = vi.fn(async () => response(false, 409, { message: "ticket already reconciled" }));
    let root = await fillAndReview(fetchMock);
    await click(button(root, "确认发放"));
    root = render(AdminBillingGrant);

    const alert = findAll(root, (element) => element.props.role === "alert")[0];
    expect(alert).toBeDefined();
    expect(alert?.props.className).toBe("error-text");
    expect(text(alert)).toContain("409");
    expect(text(alert)).toContain("ticket already reconciled");
    expect(alert?.props.className).not.toBe("success-text");
  });

  it("keeps the reason-based idempotent request and replay message unchanged", async () => {
    const fetchMock = vi.fn(async () => response(true, 200, { granted: false, newRemaining: 80 }));
    let root = await fillAndReview(fetchMock);
    await click(button(root, "确认发放"));
    root = render(AdminBillingGrant);

    expect(fetchMock).toHaveBeenCalledWith("/api/admin/billing/grant", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ email: "person@example.com", units: 25, reason: "INC-2048：误扣额度补偿" }),
    }));
    expect(text(root)).toContain("幂等跳过");
    expect(text(root)).toContain("80");
    expect(refresh).toHaveBeenCalledOnce();
  });
});

describe("refund confirmation safety", () => {
  it("does not submit an empty refund reason", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    let root = render(() => AdminPayOrders({ orders: [order] }));
    await click(button(root, "退款"));
    root = render(() => AdminPayOrders({ orders: [order] }));

    const confirm = button(root, "确认退款");
    expect(confirm.props.disabled).toBe(true);
    await click(confirm);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the full order, workspace and order amount with an editable reason; cancel sends nothing", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    let root = render(() => AdminPayOrders({ orders: [order] }));
    await click(button(root, "退款"));
    root = render(() => AdminPayOrders({ orders: [order] }));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(text(root)).toContain(order.order_no);
    expect(text(root)).toContain("Acme Workspace");
    expect(text(root)).toContain("¥123.45");
    const reasonInput = input(root);
    expect(reasonInput.props.value).toBe("");
    change(reasonInput, "INC-77：客户重复支付");
    root = render(() => AdminPayOrders({ orders: [order] }));
    expect(input(root).props.value).toBe("INC-77：客户重复支付");

    await click(button(root, "取消"));
    root = render(() => AdminPayOrders({ orders: [order] }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(text(root)).not.toContain("确认退款");
  });

  it("submits the entered reason rather than a fixed integration-test reason", async () => {
    const fetchMock = vi.fn(async () => response(true, 200, { refundStatus: "refund_submitted", refundAmount: 12345 }));
    vi.stubGlobal("fetch", fetchMock);
    let root = render(() => AdminPayOrders({ orders: [order] }));
    await click(button(root, "退款"));
    root = render(() => AdminPayOrders({ orders: [order] }));
    change(input(root), "INC-77：客户重复支付");
    root = render(() => AdminPayOrders({ orders: [order] }));
    await click(button(root, "确认退款"));

    expect(fetchMock).toHaveBeenCalledWith(`/api/admin/pay/orders/${order.order_no}`, expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ reason: "INC-77：客户重复支付" }),
    }));
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain("联调测试退款");
  });

  it("maps refund failure to an alert with error styling", async () => {
    const fetchMock = vi.fn(async () => response(false, 409, { message: "order state changed" }));
    vi.stubGlobal("fetch", fetchMock);
    let root = render(() => AdminPayOrders({ orders: [order] }));
    await click(button(root, "退款"));
    root = render(() => AdminPayOrders({ orders: [order] }));
    change(input(root), "INC-77：客户重复支付");
    root = render(() => AdminPayOrders({ orders: [order] }));
    await click(button(root, "确认退款"));
    root = render(() => AdminPayOrders({ orders: [order] }));

    const alert = findAll(root, (element) => element.props.role === "alert")[0];
    expect(alert).toBeDefined();
    expect(alert?.props.className).toBe("error-text");
    expect(text(alert)).toContain("order state changed");
  });
});
