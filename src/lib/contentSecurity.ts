import sanitizeHtml from "sanitize-html";
import { bodyMediaPath } from "../types/bodyMedia.ts";
import { introductionColor, introductionTag } from "../utils/portfolioIntroduction.ts";
import type { SiteBodyMode } from "./siteBodyFields.ts";

function normalizeArticleStyles(tagName: string, attributes: Record<string, string>) {
  const attribs = { ...attributes };
  if (attribs.style) {
    attribs.style = attribs.style.replace(/(^|;)\s*(color|background-color)\s*:\s*([^;]+)/gi, (declaration, separator, property, value) => {
      const color = /^rgb\(/i.test(value.trim()) ? introductionColor(value) : "";
      return color ? `${separator}${property}:${color}` : declaration;
    }).replace(/(^|;)\s*text-decoration-line\s*:/gi, "$1text-decoration:");
  }
  return { tagName, attribs };
}

export function safeMediaUrl(value: unknown) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && (!url.port || url.port === "443") &&
      (url.hostname === "microcms-assets.io" || url.hostname.endsWith(".microcms-assets.io")) ? url.href : "";
  } catch { return ""; }
}
export function safeExternalUrl(value: unknown) {
  if (typeof value !== "string" || /[\x00-\x20\x7f]/.test(value)) return "";
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url.href : ""; }
  catch { return ""; }
}
/** The CMS is a content source, never a source of executable page code. */
const inlineTags = ["br", "span", "strong", "b", "em", "i", "u", "s", "del", "sub", "sup", "code"];
const bodyTags = ["p", "hr", "div", "blockquote", "pre", "ul", "ol", "li", "a", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "colgroup", "col"];
const siteLink = (href: string) => {
  if (/[\\\u0000-\u0020\u007f]/.test(href)) return "";
  if (/^(?:\/(?!\/)|#|mailto:)/i.test(href)) return href;
  return safeExternalUrl(href);
};

export function sanitizeArticleHtml(value: string, privateMedia = false, siteMode?: SiteBodyMode) {
  return sanitizeHtml(value, {
    allowedTags: [...inlineTags, ...(siteMode === "inline" ? [] : bodyTags), ...(!siteMode ? ["h1", "h2", "h3", "h4", "h5", "h6", "img", "figure", "figcaption"] : [])],
    allowedAttributes: {
      "*": siteMode ? ["style"] : ["class", "style"], a: ["href", "title", "target", "rel", ...(!siteMode ? ["data-embed-type"] : [])],
      div: ["data-filename"],
      img: ["src", "alt", "title", "width", "height", "loading", "decoding"],
      th: ["colspan", "rowspan", "scope"], td: ["colspan", "rowspan"], ol: ["start"], col: ["span"],
    },
    ...(privateMedia ? { allowedClasses: { code: ["language-*"] } } : {}),
    allowedSchemes: privateMedia ? ["https", "http", "mailto"] : ["https", "mailto"], allowProtocolRelative: false,
    allowedStyles: { "*": {
      ...(siteMode === "inline" ? {} : { "text-align": [/^(?:left|right|center|justify)$/] }),
      color: [/^#[a-f0-9]{3,8}$/i, /^(?:black|white|red|blue|green|gray|grey)$/i],
      "background-color": [/^#[a-f0-9]{3,8}$/i],
      "font-weight": [/^(?:normal|bold|[1-9]00)$/],
      "font-style": [/^(?:normal|italic)$/],
      "font-size": privateMedia || siteMode ? [/^[1-9][0-9]?(?:px|pt)$/, /^(?:[1-9]\d?|[12]\d{2}|300)%$/] : [/^(?:[1-9][0-9]{0,2})(?:px|pt|%)$/],
      "text-decoration": [/^(?:none|underline|line-through|underline line-through|line-through underline)$/],
      width: [/^(?:[1-9][0-9]{0,3}px|(?:[1-9][0-9]?|100)%)$/],
    } },
    transformTags: {
      "*": normalizeArticleStyles,
      font: (tagName, attrs) => introductionTag(tagName, attrs, true),
      a: (tagName, attrs) => {
        const href = siteMode ? siteLink(attrs.href ?? "") : attrs.href;
        const attribs: Record<string, string> = {};
        if (attrs.style) attribs.style = attrs.style;
        if (siteMode && !href) return { tagName: "span", attribs };
        Object.assign(attribs, attrs);
        if (href !== undefined) attribs.href = href;
        if (attrs.target === "_blank") attribs.rel = "noopener noreferrer";
        else if (attrs.target) attribs.target = "_self";
        return { tagName, attribs };
      },
      img: (tagName, attrs) => ({
        tagName,
        attribs: {
          ...attrs,
          src: privateMedia ? bodyMediaPath(attrs.src ?? "") : safeMediaUrl(attrs.src),
          loading: "lazy", decoding: "async",
        },
      }),
    },
    exclusiveFilter: frame => frame.tag === "img" && !frame.attribs.src,
    enforceHtmlBoundary: true,
  });
}
