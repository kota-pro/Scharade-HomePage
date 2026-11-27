import type { APIRoute } from "astro";
import { canEditSiteContent, isPageKey, pageDefinitions, validateContent } from "../../../../../lib/siteContent.ts";
import { json } from "../../../../../lib/http.ts";

export const POST: APIRoute = async ({ locals, params, request, rewrite, url }) => {
  const key = params.key ?? "";
  if (!isPageKey(key)) return json({ ok: false }, 404);
  if (!canEditSiteContent(locals.user, key) || locals.adminView?.readOnly)
    return json({ ok: false, message: "プレビューには編集権限が必要です。" }, 403);

  try {
    locals.liveSitePreview = { key, data: validateContent(key, await request.json(), true) };
  } catch (error) {
    return json({ ok: false, message: error instanceof Error ? error.message : "入力内容を確認してください。" }, 400);
  }

  const target = new URL(pageDefinitions[key].path, url);
  target.searchParams.set("preview", "draft");
  const headers = new Headers();
  const cookie = request.headers.get("cookie");
  if (cookie) headers.set("cookie", cookie);
  const response = await rewrite(new Request(target, { headers, signal: request.signal }));
  if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) return response;

  // The embedded document only displays the page and its styles. The editor owns its interactions.
  const html = (await response.text()).replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "");
  const previewHeaders = new Headers(response.headers);
  previewHeaders.delete("Content-Length");
  previewHeaders.delete("Content-Encoding");
  previewHeaders.delete("Set-Cookie");
  previewHeaders.set("Cache-Control", "private, no-store");
  previewHeaders.set("X-Robots-Tag", "noindex, nofollow");
  return new Response(html, { headers: previewHeaders });
};
