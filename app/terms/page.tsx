import Link from "next/link";
import { pick } from "@/lib/ui-locale";
import { resolveUiLocale } from "@/lib/ui-locale-server";
import { termsSections, TERMS } from "@/lib/ui-strings/legal";
import { AppShell } from "@/components/app-shell";
import { PublicShell } from "@/components/public-shell";
import { getSessionUser } from "@/lib/session";

export async function generateMetadata() {
  const locale = await resolveUiLocale();
  return { title: pick(locale, TERMS.title) };
}

/**
 * 公开条款草稿：子处理方、源码处理、事故通知与数据保留。
 * 待业务确认的条目必须保留显式标注，不得当作正式承诺。
 */
export default async function TermsPage() {
  const locale = await resolveUiLocale();
  const sections = termsSections(locale);
  const user = await getSessionUser();
  const page = (
    <article className="terms-page" style={{ maxWidth: 760, width: "100%", lineHeight: 1.75 }}>
      <div className="page-heading">
        <div><span className="eyebrow">LEGAL</span><h1>{pick(locale, TERMS.title)}</h1><p>{pick(locale, TERMS.subtitle)}</p></div>
      </div>
      <p className="sidebar-note">{pick(locale, TERMS.draftNote)}</p>
      {sections.map((section) => (
        <section key={section.title} style={{ marginBottom: "2rem" }}>
          <h2>{section.title}</h2>
          <ul style={{ paddingLeft: "1.5rem" }}>
            {section.body.map((item) => (
              <li key={item.text.slice(0, 24)} style={{ marginBottom: "0.75rem" }}>
                {item.text}
                {item.pending ? <strong>{pick(locale, TERMS.pending)}</strong> : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p><Link href="/pricing" className="text-button">{pick(locale, TERMS.pricingLink)}</Link>　<Link href="/" className="text-button">{pick(locale, TERMS.backLink)}</Link></p>
    </article>
  );
  if (!user) return <PublicShell activeHref="/terms">{page}</PublicShell>;
  return <AppShell user={user} activeHref="/terms">{page}</AppShell>;
}
