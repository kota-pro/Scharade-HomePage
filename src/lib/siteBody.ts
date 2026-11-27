import { activityRichTextPlain } from "./activityRichText.ts";
import { sanitizeArticleHtml } from "./contentSecurity.ts";
import type { SiteBodyMode } from "./siteBodyFields.ts";

export function cleanSiteBody(html: string, mode: SiteBodyMode) {
  if (mode === "inline") html = html.replace(/<\/(?:p|div|h[1-6]|li|blockquote)>\s*(?=.)/gi, "<br>");
  return sanitizeArticleHtml(html, false, mode);
}

export function siteBodyText(html: string) {
  return activityRichTextPlain(html);
}

export function siteBodyHtml(html: string, mode: SiteBodyMode, replaceText?: (text: string) => string) {
  const clean = cleanSiteBody(html, mode);
  return replaceText ? clean.replace(/<[^>]+>|[^<]+/g, part => part.startsWith("<") ? part : replaceText(part)) : clean;
}
