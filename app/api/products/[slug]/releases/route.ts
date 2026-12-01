import { apiErrorBody } from "@/lib/api-errors";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { loadReleaseDetail, loadReleasePage } from "@/lib/product-details";
import { getSessionUser } from "@/lib/session";
import { requireProductAccess } from "@/lib/product-access";
import { publicDemoSlugs } from "@/lib/env";

const querySchema = z.object({
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
  limit: z.coerce.number().int().min(1).max(30).default(10),
  release: z.coerce.number().int().positive().optional(),
});

/** 发布变化读取：offset/limit 分页（行 + 行级统计）；release=<id> 返回单发布明细（懒加载展开时取）。 */
export async function GET(request: NextRequest, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const parsed = querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return NextResponse.json(apiErrorBody("invalid_params"), { status: 400 });
  const { offset, limit, release } = parsed.data;

  const user = await getSessionUser();
  const access = user ? await requireProductAccess(user, slug) : null;
  if (!access && !publicDemoSlugs().has(slug)) {
    if (!user) return NextResponse.json(apiErrorBody("unauthorized"), { status: 401 });
    return NextResponse.json(apiErrorBody("product_not_found"), { status: 404 });
  }
  const organizationId = access?.product.organizationId;
  const page = release !== undefined
    ? await loadReleaseDetail(slug, organizationId, release)
    : await loadReleasePage(slug, organizationId, offset, limit);
  if (!page) return NextResponse.json(apiErrorBody("product_not_found"), { status: 404 });
  return NextResponse.json(page);
}
