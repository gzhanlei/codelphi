import { getDb } from "./db";
import { publicDemoSlugs } from "./env";

interface PublicDemoCacheEntry {
  value?: unknown;
  expiresAt?: number;
  pending?: Promise<unknown>;
}

/** stale-while-revalidate：过期后立即返回旧值并后台刷新，读者不等待重算（热容器重算秒级，冷启动更久）。
 *  刷新失败时保留旧值继续服务（下次过期再试）；冷启动（无旧值）才真正等待。 */
export function createPublicDemoCache({ ttlMs = 86_400_000, now = Date.now }: { ttlMs?: number; now?: () => number } = {}) {
  const entries = new Map<string, PublicDemoCacheEntry>();
  return {
    invalidateByProduct(organizationId: number, slug: string): void {
      // 失效 = 立即过期但保留旧值：下一次读取走 stale-while-revalidate（返回旧数据 + 后台重建），
      // 发布后的第一次点击不等全量重算。
      const prefix = `${organizationId}:${slug}:`;
      for (const key of [...entries.keys()]) {
        if (!key.startsWith(prefix)) continue;
        const entry = entries.get(key);
        if (entry?.value !== undefined) entries.set(key, { value: entry.value, expiresAt: now() - 1 });
        else entries.delete(key);
      }
    },
    async read<T>(key: string, loader: () => Promise<T>): Promise<T> {
      return cached(key, loader);
    },
  };
  async function cached<T>(key: string, loader: () => Promise<T>): Promise<T> {
    const existing = entries.get(key);
    // 只等冷启动的首次加载；后台刷新期间（旧值已在）继续返回旧值，不让读者等刷新
    if (existing?.pending && existing.value === undefined) return existing.pending as Promise<T>;
    if (existing && existing.expiresAt !== undefined && existing.expiresAt > now()) return existing.value as T;
    // 有旧值：立即返回，后台刷新（刷新期间后续请求复用同一 pending，不重复触发加载）
    if (existing && existing.value !== undefined) {
      const staleValue = existing.value;
      const pending = loader().then(
        (value) => {
          entries.set(key, { value, expiresAt: now() + ttlMs });
          return value;
        },
        () => {
          // 刷新失败：保留旧值继续服务，清掉 pending 让下次过期再试
          const entry = entries.get(key);
          if (entry?.value !== undefined) entries.set(key, { value: entry.value, expiresAt: now() + ttlMs });
          else entries.delete(key);
        },
      );
      entries.set(key, { pending, value: staleValue, expiresAt: now() + ttlMs });
      return staleValue as T;
    }

    const pending = loader().then(
      (value) => {
        entries.set(key, { value, expiresAt: now() + ttlMs });
        return value;
      },
      (error: unknown) => {
        entries.delete(key);
        throw error;
      },
    );
    entries.set(key, { pending });
    return pending;
  };
}

const productDetailsCache = createPublicDemoCache();

/** 产品页数据的读取入口（带失效）。数据未变更时缓存持续有效，不做无谓重算。 */
export function readProductDetailsCached<T>(organizationId: number, slug: string, view: string, loader: () => Promise<T>): Promise<T> {
  return productDetailsCache.read(`${organizationId}:${slug}:${view}`, loader);
}

/** 账本数据变更后调用：清掉该产品的全部页面数据缓存（下一次请求重算一次，之后重新稳定）。 */
export function invalidateProductPageCache(organizationId: number, slug: string): void {
  productDetailsCache.invalidateByProduct(organizationId, slug);
}

/** 兼容旧引用（匿名演示路径）。 */
export const readPublicDemoCache = {
  read: <T>(key: string, loader: () => Promise<T>) => productDetailsCache.read(key, loader),
  invalidateByProduct: (organizationId: number, slug: string) => productDetailsCache.invalidateByProduct(organizationId, slug),
};

/** 产品自身标记的公开演示（产品设置页开关）。 */
export async function isPublicDemoProduct(slug: string): Promise<boolean> {
  const [rows] = await getDb().execute("SELECT 1 FROM products WHERE slug = ? AND is_public_demo = 1 LIMIT 1", [slug]);
  return (rows as Array<unknown>).length > 0;
}

/** 匿名访问门禁：数据库开关优先，PUBLIC_DEMO_SLUGS 环境变量作为过渡兜底。 */
export async function isPublicDemo(slug: string): Promise<boolean> {
  return publicDemoSlugs().has(slug) || (await isPublicDemoProduct(slug));
}

export interface DemoReadProduct {
  id: number;
  slug: string;
  name: string;
  organizationId: number;
  /** 所属工作区 slug，用于拼 canonical 页面地址 /products/{orgSlug}/{slug}。 */
  organizationSlug: string;
  /** 分析输出语言（072）：share 公开页 chrome 按此语言渲染。 */
  outputLanguage?: string;
}

/** 登录页公开演示入口：优先取数据库标记的 demo 产品，env 白名单兜底；都没有则返回 null（页面不渲染入口）。 */
export async function loadPublicDemoProduct(): Promise<{ slug: string; name: string; organizationSlug: string } | null> {
  const [rows] = await getDb().execute(
    "SELECT p.slug, p.name, o.slug AS organization_slug FROM products p JOIN organizations o ON o.id = p.organization_id WHERE p.is_public_demo = 1 ORDER BY p.id LIMIT 1",
  );
  const row = (rows as Array<{ slug: string; name: string; organization_slug: string }>)[0];
  if (row) return { slug: row.slug, name: row.name, organizationSlug: row.organization_slug };
  const [first] = [...publicDemoSlugs()];
  return first ? { slug: first, name: first, organizationSlug: "" } : null;
}

/** 匿名只读解析（canonical 页面：org 段已知）：按 (orgSlug, slug) 精确解析，仅公开 demo 产品放行；
 *  env 白名单兜底。产品不存在、非 demo 或与 org 段不符返回 null。 */
export async function resolvePublicDemoProduct(orgSlug: string, slug: string): Promise<DemoReadProduct | null> {
  const [rows] = await getDb().execute(
    `SELECT p.id, p.slug, p.name, p.organization_id, p.is_public_demo, p.output_language AS outputLanguage, o.slug AS organization_slug
     FROM products p JOIN organizations o ON o.id = p.organization_id
     WHERE p.slug = ? AND o.slug = ? LIMIT 1`,
    [slug, orgSlug],
  );
  const row = (rows as Array<{ id: number; slug: string; name: string; organization_id: number; is_public_demo: number; organization_slug: string }>)[0];
  if (!row) return null;
  if (!row.is_public_demo && !publicDemoSlugs().has(slug)) return null;
  return { id: row.id, slug: row.slug, name: row.name, organizationId: row.organization_id, organizationSlug: row.organization_slug };
}

/** 旧一段地址的 demo 解析（无 org 段场景：API 匿名兜底、legacy 重定向层）：
 *  跨工作区按 slug 可能命中多行，取第一个公开 demo 行；env 白名单兜底与 isPublicDemo 对齐。
 *  产品行不存在或非 demo（且不在 env 白名单）返回 null。 */
export async function resolveLegacyPublicDemoProduct(slug: string): Promise<DemoReadProduct | null> {
  const [rows] = await getDb().execute(
    `SELECT p.id, p.slug, p.name, p.organization_id, p.is_public_demo, p.output_language AS outputLanguage, o.slug AS organization_slug
     FROM products p JOIN organizations o ON o.id = p.organization_id
     WHERE p.slug = ? ORDER BY p.id LIMIT 1`,
    [slug],
  );
  const row = (rows as Array<{ id: number; slug: string; name: string; organization_id: number; is_public_demo: number; organization_slug: string }>)[0];
  if (!row) return null;
  if (!row.is_public_demo && !publicDemoSlugs().has(slug)) return null;
  return { id: row.id, slug: row.slug, name: row.name, organizationId: row.organization_id, organizationSlug: row.organization_slug };
}
