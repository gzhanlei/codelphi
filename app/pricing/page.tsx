import Link from "next/link";
import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell";
import { PublicShell } from "@/components/public-shell";
import { PricingPanel } from "@/components/pricing-panel";
import { getSessionUser } from "@/lib/session";
import { currentOrganization } from "@/lib/organizations";
import { resolveUiLocale } from "@/lib/ui-locale-server";
import { pick } from "@/lib/ui-locale";
import { PRICING_PAGE } from "@/lib/ui-strings/workspace";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await resolveUiLocale();
  return { title: pick(locale, PRICING_PAGE.title) };
}

/** 定价页：仅展示服务端当前配置的可售商品；SAU 口径与 lib/billing/constants.ts 的标准分析一致。 */
export default async function PricingPage() {
  const user = await getSessionUser();
  const locale = await resolveUiLocale();
  const L = PRICING_PAGE;
  const page = (
    <>
      <div className="page-heading">
        <div><span className="eyebrow">PRICING</span><h1>{pick(locale, L.title)}</h1><p>{pick(locale, L.headingBody)}</p></div>
      </div>
      <PricingPanel locale={locale} />
      <p className="sidebar-note">{pick(locale, L.sauNote)}</p>
      <p className="sidebar-note">{pick(locale, L.offerNote)}</p>
      <p><Link href="/terms" className="text-button">{pick(locale, L.termsLink)}</Link></p>
      {!user ? <p><Link href="/" className="text-button">{pick(locale, L.backToOverview)}</Link></p> : null}
    </>
  );
  if (!user) return <PublicShell activeHref="/pricing">{page}</PublicShell>;
  const organization = await currentOrganization(user);
  return <AppShell user={user} organizationName={organization.name} activeHref="/pricing">{page}</AppShell>;
}
