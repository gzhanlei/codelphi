import { pick } from "@/lib/ui-locale";
import { resolveUiLocale } from "@/lib/ui-locale-server";
import { APP_STATUS } from "@/lib/ui-strings";

export default async function Loading() {
  const locale = await resolveUiLocale();
  return (
    <main className="status-page" aria-busy="true">
      <p role="status" aria-live="polite">{pick(locale, APP_STATUS.loading)}</p>
    </main>
  );
}
