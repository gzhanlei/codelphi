import Link from "next/link";
import { pick } from "@/lib/ui-locale";
import { resolveUiLocale } from "@/lib/ui-locale-server";
import { noticeSections, DATA_NOTICE } from "@/lib/ui-strings/legal";
import { AppShell } from "@/components/app-shell";
import { PublicShell } from "@/components/public-shell";
import { getSessionUser } from "@/lib/session";

const NOTICE_UPDATED = "2026-11-30";

export async function generateMetadata() {
  const locale = await resolveUiLocale();
  return { title: pick(locale, DATA_NOTICE.title) };
}

export default async function DataNoticePage() {
  const locale = await resolveUiLocale();
  const sections = noticeSections(locale);
  const user = await getSessionUser();
  const page = (
    <article className="data-notice-page">
      <div className="data-notice-body">
        <Link href="/" className="back-link">{pick(locale, DATA_NOTICE.backLink)}</Link>
        <span className="eyebrow">DATA NOTICE</span>
        <h1>{pick(locale, DATA_NOTICE.title)}</h1>
        <p className="data-notice-meta">{pick(locale, DATA_NOTICE.meta).replace("{updated}", NOTICE_UPDATED)}</p>
        {sections.map((section) => (
          <section key={section.heading} className="data-notice-section">
            <h2>{section.heading}</h2>
            <ul>
              {section.items.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </section>
        ))}
      </div>
    </article>
  );
  if (!user) return <PublicShell activeHref="/data-notice">{page}</PublicShell>;
  return <AppShell user={user} activeHref="/data-notice">{page}</AppShell>;
}
