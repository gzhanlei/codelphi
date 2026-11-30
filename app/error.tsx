"use client";

import { useEffect, useState } from "react";
import { pick, resolveUiLocaleValue, UI_LOCALE_COOKIE, type UiLocale } from "@/lib/ui-locale";
import { APP_STATUS } from "@/lib/ui-strings";

function localeFromCookie(): UiLocale {
  const cookie = document.cookie.split("; ").find((entry) => entry.startsWith(`${UI_LOCALE_COOKIE}=`));
  return resolveUiLocaleValue(cookie ? decodeURIComponent(cookie.slice(UI_LOCALE_COOKIE.length + 1)) : undefined);
}

export function AppErrorContent({ locale, retry }: { locale: UiLocale; retry: () => void }) {
  return (
    <main className="status-page">
      <div role="alert">
        <h1>{pick(locale, APP_STATUS.errorTitle)}</h1>
        <p>{pick(locale, APP_STATUS.errorBody)}</p>
      </div>
      <button className="primary-button" type="button" onClick={retry}>{pick(locale, APP_STATUS.retry)}</button>
    </main>
  );
}

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  const [locale, setLocale] = useState<UiLocale>("zh-CN");
  useEffect(() => {
    setLocale(localeFromCookie());
  }, []);
  return <AppErrorContent locale={locale} retry={retry} />;
}
