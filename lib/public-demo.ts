import { getDb } from "./db";
import { publicDemoSlugs } from "./env";

interface PublicDemoCacheEntry {
  value?: unknown;
  expiresAt?: number;
  pending?: Promise<unknown>;
  generation: number;
}

/** stale-while-revalidate：过期后立即返回旧值并后台刷新，读者不等待重算（热容器重算秒级，冷启动更久）。
 *  刷新失败时保留旧值并短退避；冷启动（无旧值）才真正等待。 */
export function createPublicDemoCache({ ttlMs = 86_400_000, failureRetryMs = 60_000, now = Date.now }: { ttlMs?: number; failureRetryMs?: number; now?: () => number } = {}) {
  const entries = new Map<string, PublicDemoCacheEntry>();
  return {
    invalidateByProduct(organizationId: number, slug: string): void {
      // 失效 = 立即过期但保留旧值；代际递增使失效前启动的刷新不能回写。
      const prefix = `${organizationId}:${slug}:`;
      for (const key of [...entries.keys()]) {
        if (!key.startsWith(prefix)) continue;
        const entry = entries.get(key);
        entries.set(key, { value: entry?.value, expiresAt: now() - 1, generation: (entry?.generation ?? 0) + 1 });
      }
    },
    async read<T>(key: string, loader: () => Promise<T>): Promise<T> {
      return cached(key, loader);
    },
  };
  function storeIfCurrent(key: string, generation: number, entry: PublicDemoCacheEntry): void {
    if ((entries.get(key)?.generation ?? 0) === generation) entries.set(key, entry);
  }
  function loadCold<T>(key: string, loader: () => Promise<T>, generation: number): Promise<T> {
    const pending = loader().then(
      (value) => {
        storeIfCurrent(key, generation, { value, expiresAt: now() + ttlMs, generation });
        return value;
      },
      (error: unknown) => {
        if ((entries.get(key)?.generation ?? 0) === generation) entries.delete(key);
        throw error;
      },
    );
    entries.set(key, { pending, generation });
    return pending;
  }
  function refreshStale<T>(key: string, loader: () => Promise<T>, staleValue: T, generation: number): void {
    const pending = loader().then(
      (value) => {
        storeIfCurrent(key, generation, { value, expiresAt: now() + ttlMs, generation });
        return value;
      },
      () => storeIfCurrent(key, generation, { value: staleValue, expiresAt: now() + failureRetryMs, generation }),
    );
    entries.set(key, { pending, value: staleValue, expiresAt: now() + failureRetryMs, generation });
  }
  async function cached<T>(key: string, loader: () => Promise<T>): Promise<T> {
    const existing = entries.get(key);
    if (existing?.pending && existing.value === undefined) return existing.pending as Promise<T>;
    if (existing?.pending) return existing.value as T;
    if (existing && existing.value !== undefined && existing.expiresAt !== undefined && existing.expiresAt > now()) return existing.value as T;
    if (existing && existing.value !== undefined) {
      refreshStale(key, loader, existing.value as T, existing.generation);
      return existing.value as T;
    }
    return loadCold(key, loader, existing?.generation ?? 0);
  };
}

const productDetailsCache = createPublicDemoCache();

/** 产品页数据的读取入口（带失效）。数据未变更时缓存持续有效，不做无谓重算。 */
export function readProductDetailsCached<T>(organizationId: number, slug: string, view: string, loader: () => Promise<T>, featureId?: number): Promise<T> {
  // spec 视图的载荷随选中功能变化，缓存键要带上 featureId（其余视图忽略）。
  return productDetailsCache.read(`${organizationId}:${slug}:${view}${featureId !== undefined ? `:f${featureId}` : ""}`, loader);
}

/** 账本数据变更后调用：清掉该产品的全部页面数据缓存（下一次请求重算一次，之后重新稳定）。 */
export function invalidateProductPageCache(organizationId: number, slug: string): void {
  productDetailsCache.invalidateByProduct(organizationId, slug);
}

async function invalidateProductPageCacheByQuery(sql: string, id: number): Promise<void> {
  try {
    const [rows] = await getDb().execute(sql, [id]);
    const product = (rows as Array<{ organizationId: number; slug: string }>)[0];
    if (product) invalidateProductPageCache(Number(product.organizationId), product.slug);
  } catch (error) {
    console.error("[product-page-cache] invalidation lookup failed", { id, message: error instanceof Error ? error.message : String(error) });
  }
}

export function invalidateProductPageCacheById(productId: number): Promise<void> {
  return invalidateProductPageCacheByQuery("SELECT organization_id AS organizationId, slug FROM products WHERE id = ?", productId);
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

export interface PublicDemoEntry {
  slug: string;
  name: string;
  /** 所属工作区 slug，用于拼 canonical 页面地址 /products/{orgSlug}/{slug}；为空时走旧的一段地址。 */
  organizationSlug: string;
}

/** 登录页公开演示入口（旧的单条签名）：app/login/page.tsx 在并行会话完成多入口改造前仍引用它；
 *  与下方 loadPublicDemoProducts 并存，重命名收尾后由对方删除。 */
export async function loadPublicDemoProduct(): Promise<{ slug: string; name: string; organizationSlug: string } | null> {
  const entries = await loadPublicDemoProducts();
  return entries[0] ?? null;
}

/** 登录页公开演示入口：优先取数据库标记的全部 demo 产品（按创建顺序），env 白名单兜底；都没有则返回空数组（页面不渲染入口）。
 *  与匿名门禁 isPublicDemo 同源，保证列出的每个产品匿名访客都打得开。 */
export async function loadPublicDemoProducts(): Promise<PublicDemoEntry[]> {
  const [rows] = await getDb().execute(
    "SELECT p.slug, p.name, o.slug AS organization_slug FROM products p JOIN organizations o ON o.id = p.organization_id WHERE p.is_public_demo = 1 ORDER BY p.id",
  );
  const flagged = rows as Array<{ slug: string; name: string; organization_slug: string }>;
  if (flagged.length > 0) return flagged.map((row) => ({ slug: row.slug, name: row.name, organizationSlug: row.organization_slug }));
  // 兜底条目查不到产品名与工作区段：产品名用 slug，链接走旧的一段地址（legacy 重定向层会补 org 段）。
  return [...publicDemoSlugs()].map((slug) => ({ slug, name: slug, organizationSlug: "" }));
}

interface DemoProductRow {
  id: number;
  slug: string;
  name: string;
  organization_id: number;
  is_public_demo: number;
  organization_slug: string;
}

function demoReadProduct(row: DemoProductRow | undefined, slug: string): DemoReadProduct | null {
  if (!row) return null;
  if (!row.is_public_demo && !publicDemoSlugs().has(slug)) return null;
  return { id: row.id, slug: row.slug, name: row.name, organizationId: row.organization_id, organizationSlug: row.organization_slug };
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
  return demoReadProduct((rows as DemoProductRow[])[0], slug);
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
  return demoReadProduct((rows as DemoProductRow[])[0], slug);
}
