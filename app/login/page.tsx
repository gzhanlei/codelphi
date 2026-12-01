import Link from "next/link";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { LoginError } from "@/components/login-error";
import { loadPublicDemoProducts } from "@/lib/public-demo";
import { getSessionUser } from "@/lib/session";
import { safeNextPath } from "@/lib/oauth";
import { pick } from "@/lib/ui-locale";
import { LanguageSwitcher } from "@/components/language-switcher";
import { resolveUiLocale } from "@/lib/ui-locale-server";
import { AUTH_FORM, LOGIN } from "@/lib/ui-strings/dashboard";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const { error, next } = await searchParams;
  const destination = safeNextPath(next);
  if (await getSessionUser()) redirect(destination);
  const registerHref = destination === "/" ? "/register" : `/register?next=${encodeURIComponent(destination)}`;
  const demos = await loadPublicDemoProducts();
  const locale = await resolveUiLocale();
  const [headlineLine1, headlineLine2] = pick(locale, LOGIN.headline).split("\n");
  return (
    <main className="auth-page">
      <section className="auth-visual">
        <div className="auth-brand"><span className="brand-mark"><i /><i /><i /></span><strong>CoDelphi</strong></div>
        <div className="auth-statement">
          <span className="eyebrow">PRODUCT OBSERVABILITY</span>
          <h1>{headlineLine1}<br />{headlineLine2}</h1>
          <p>{pick(locale, LOGIN.statement)}</p>
        </div>
        <div className="auth-foot">SOURCE-BACKED PRODUCT CHANGES</div>
      </section>
      <section className="auth-panel">
        <div style={{ display: "flex", justifyContent: "flex-end", padding: "12px 16px 0" }}>
          <LanguageSwitcher locale={locale} />
        </div>
        <div className="login-card">
          <h2 className="login-title">{pick(locale, LOGIN.welcome)}</h2>
          <LoginError error={error} />
          {/* 自建登录表单（Chandler 密码通道）；?next= 经 safeNextPath 校验后透传给成功跳转 */}
          <LoginForm locale={locale} next={destination} />
          <small className="auth-alt-links">{pick(locale, AUTH_FORM.needAccount)} <Link href={registerHref}>{pick(locale, AUTH_FORM.goRegister)}</Link></small>
          <small className="auth-secondary-options">{pick(locale, LOGIN.allChandlerUsers)}</small>
          {demos.length > 0 ? (
            // 公开演示入口：每个开了公开演示的产品一行，链接到各自的产品页（匿名可读）。
            <div className="demo-entry auth-secondary">
              <strong>{pick(locale, LOGIN.demoEntryTitle)}</strong>
              <ul className="demo-list">
                {demos.map((demo) => (
                  <li key={`${demo.organizationSlug}/${demo.slug}`}>
                    <Link className="auth-demo-link" href={demo.organizationSlug ? `/products/${demo.organizationSlug}/${demo.slug}` : `/products/${demo.slug}`}>{demo.name}<span aria-hidden="true">→</span></Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </section>
    </main>
  );
}
