import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ErrorPage, { AppErrorContent } from "../app/error";
import Loading from "../app/loading";
import { APP_STATUS } from "../lib/ui-strings";

const resolveUiLocale = vi.fn();
vi.mock("../lib/ui-locale-server", () => ({ resolveUiLocale: () => resolveUiLocale() }));

beforeEach(() => {
  resolveUiLocale.mockReset();
  resolveUiLocale.mockResolvedValue("zh-CN");
});

describe("shared route status UI", () => {
  it("announces localized loading without exposing implementation details", async () => {
    const html = renderToStaticMarkup(await Loading());
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("正在加载页面…");
  });

  it("supports English loading text", async () => {
    resolveUiLocale.mockResolvedValue("en");
    const html = renderToStaticMarkup(await Loading());
    expect(html).toContain("Loading page…");
  });

  it("offers a localized alert and retry action without leaking the error or digest", () => {
    const retry = vi.fn();
    const error = Object.assign(new Error("secret-token"), { digest: "digest-123" });
    const html = renderToStaticMarkup(createElement(ErrorPage, { error, retry }));
    expect(html).toContain('role="alert"');
    expect(html).toContain("页面暂时无法显示");
    expect(html).toContain('<button class="primary-button" type="button">重试</button>');
    expect(html).not.toContain("secret-token");
    expect(html).not.toContain("digest-123");
    expect(retry).not.toHaveBeenCalled();
    expect(APP_STATUS.retry.en).toBe("Try again");
  });

  it("wires the button directly to the Next.js retry callback", () => {
    const retry = vi.fn();
    const main = AppErrorContent({ locale: "zh-CN", retry });
    const button = Children.toArray(main.props.children).find(
      (child: ReactNode) => isValidElement(child) && child.type === "button",
    ) as ReactElement<{ onClick: () => void }>;
    button.props.onClick();
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
