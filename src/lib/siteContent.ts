import {
  siteDefaults,
  type PageKey,
  type PolicySection,
  type PolicySubsection,
  type SiteDefaults,
} from "../data/siteDefaults.ts";
import { createHash } from "node:crypto";
import { readData, writeData, withStoreLock } from "./store.ts";
import { invalidateCache } from "./cache.ts";
import { audit } from "./audit.ts";
import { parseHomePhotoExclusions } from "./homePhotos.ts";
import { cleanSiteBody, siteBodyText } from "./siteBody.ts";
import { siteBodyMode } from "./siteBodyFields.ts";
import { isAdmin, isExecutive } from "./roles.ts";

export const pageDefinitions: Record<PageKey, { title: string; path: string }> =
  {
    common: { title: "共通情報", path: "/About_us" },
    home: { title: "Index / Home", path: "/" },
    about: { title: "About us", path: "/About_us" },
    gallery: { title: "Gallery", path: "/Gallery" },
    portfolio: { title: "Portfolio", path: "/Portfolio" },
    contact: { title: "Contact", path: "/Contact" },
    disclaimer: { title: "Disclaimer", path: "/Disclaimer" },
    membershipRules: { title: "Membership Rules", path: "/MembershipRules" },
  };
export function isPageKey(key: string): key is PageKey {
  return Object.hasOwn(pageDefinitions, key);
}
export function canEditSiteContent(user: Parameters<typeof isExecutive>[0], key: PageKey) {
  return key === "membershipRules" ? isExecutive(user) : isAdmin(user);
}
export type ContentDocument<T = unknown> = {
  revision: number;
  draft: T;
  published: T;
  previous: T | null;
  updatedAt: string | null;
  publishedAt: string | null;
};
export type SiteContentPreview = { key: PageKey; data: SiteDefaults[PageKey] };
type State = {
  schemaVersion: 1;
  pages: Partial<Record<PageKey, ContentDocument>>;
};

const disclaimerHeadings = new Set([
  "個人情報の取得と利用", "写真・プロフィールの公開範囲", "外部サービスと情報の管理",
  "Cookie・アクセス情報", "個人情報に関するお問い合わせ", "個人情報の利用",
  "アクセス解析ツールについて", "コメントについて",
]);

function disclaimerSections(value: { sections: (PolicySubsection | PolicySection)[] }): SiteDefaults["disclaimer"] {
  return { sections: value.sections.map(section => {
    if ("subsections" in section) return section;
    const subsections: PolicySubsection[] = [];
    const result: PolicySection = { ...section, text: "", subsections };
    let target: PolicySubsection = result;
    for (const paragraph of section.text.split(/\n\s*\n/).map(part => part.trim()).filter(Boolean)) {
      if (disclaimerHeadings.has(paragraph)) {
        target = { title: paragraph, text: "" };
        subsections.push(target);
      } else {
        target.text = target.text ? `${target.text}\n\n${paragraph}` : paragraph;
      }
    }
    return result;
  }) };
}

export function pageContentDefaults<K extends PageKey>(key: K): SiteDefaults[K] {
  return structuredClone(key === "disclaimer" ? disclaimerSections(siteDefaults.disclaimer) : siteDefaults[key]) as SiteDefaults[K];
}

export function contentDocument<K extends PageKey>(
  key: K,
): ContentDocument<SiteDefaults[K]> {
  const state = readData<State>("site-content.json", {
    schemaVersion: 1,
    pages: {},
  });
  if (state.schemaVersion !== 1 || !state.pages)
    throw new Error("サイト情報の保存形式が正しくありません。");
  const saved = state.pages[key];
  if (saved) {
    // Older saved Home drafts and restore points predate the photo picker.
    // Normalize in memory; never overwrite the other saved page fields.
    if (key === "home") {
      const home = (value: unknown): SiteDefaults[K] => ({ excludedPhotoIds: [], ...(value as SiteDefaults[K]) });
      return {
        ...saved, draft: home(saved.draft), published: home(saved.published),
        previous: saved.previous ? home(saved.previous) : null,
      } as ContentDocument<SiteDefaults[K]>;
    }
    if (key === "disclaimer") {
      const normalize = (value: unknown) => disclaimerSections(value as SiteDefaults["disclaimer"]);
      return {
        ...saved, draft: normalize(saved.draft), published: normalize(saved.published),
        previous: saved.previous ? normalize(saved.previous) : null,
      } as ContentDocument<SiteDefaults[K]>;
    }
    return saved as ContentDocument<SiteDefaults[K]>;
  }
  const unpublishedRules: SiteDefaults["membershipRules"] = { sections: [] };
  return {
    revision: 0,
    draft: pageContentDefaults(key),
    published: key === "membershipRules" ? unpublishedRules as SiteDefaults[K] : pageContentDefaults(key),
    previous: null,
    updatedAt: null,
    publishedAt: null,
  };
}
export function publishedMembershipRules() {
  const document = contentDocument("membershipRules");
  if (!document.publishedAt) return null;
  const sections = document.published.sections;
  const version = createHash("sha256").update(JSON.stringify(sections)).digest("hex");
  return { sections, version };
}
export function getContent<K extends PageKey>(
  key: K,
  preview = false,
  livePreview?: SiteContentPreview,
): SiteDefaults[K] {
  if (livePreview?.key === key) return livePreview.data as SiteDefaults[K];
  const document = contentDocument(key);
  return preview ? document.draft : document.published;
}

export function pageContent<K extends PageKey>(key: K, locals: Pick<App.Locals, "preview" | "liveSitePreview">) {
  return getContent(key, locals.preview, locals.liveSitePreview);
}

export function contentText(text: string, common: SiteDefaults["common"], encode: (value: string) => string = String) {
  return text.replace(
    /\{\{(feeHalfYear|feeAnnual|entranceFee|members|name|address)\}\}/g,
    (_, key: keyof SiteDefaults["common"]) => encode(String(common[key])),
  );
}

/** The initial values also define the allowed structure; unknown fields are rejected. */
export function validateContent(
  key: PageKey,
  input: unknown,
  livePreview = false,
): SiteDefaults[PageKey] {
  function invalidLink(message: string) {
    if (livePreview) return "";
    throw new Error(message);
  }
  function visit(template: unknown, value: unknown, field = "", path = ""): unknown {
    if (key === "home" && field === "excludedPhotoIds") return parseHomePhotoExclusions(value);
    if (Array.isArray(template)) {
      if (!Array.isArray(value) || value.length > 100)
        throw new Error("項目数は100件以内にしてください。");
      return value.map((v) => visit(template[0], v, field, path));
    }
    if (template && typeof template === "object") {
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error("入力形式が正しくありません。");
      const definition = template as Record<string, unknown>;
      const object = value as Record<string, unknown>;
      const bodyPaths = Object.keys(definition).flatMap(k => {
        const mode = siteBodyMode(key, path ? `${path}.${k}` : k);
        return mode ? [{ field: k, htmlField: `${k}Html`, mode }] : [];
      });
      if (Object.keys(object).some((k) => !Object.hasOwn(definition, k) && !bodyPaths.some(body => body.htmlField === k)))
        throw new Error("編集できない項目が含まれています。");
      const result = Object.fromEntries(Object.entries(definition).map(([k, t]) => [k, visit(t, object[k], k, path ? `${path}.${k}` : k)]));
      for (const { field, htmlField, mode } of bodyPaths) {
        if (!Object.hasOwn(object, htmlField)) continue;
        const html = object[htmlField];
        if (typeof html !== "string" || html.length > 60_000)
          throw new Error("本文の書式を含めて60,000文字以内で入力してください。");
        const clean = cleanSiteBody(html, mode);
        result[field] = visit("", siteBodyText(clean), field);
        if (result[field]) result[htmlField] = clean;
      }
      return result;
    }
    if (typeof template === "number") {
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < 0 ||
        value > 10_000_000
      ) {
        if (livePreview) return 0;
        throw new Error("数値を確認してください。");
      }
      return value;
    }
    if (typeof value !== "string" || value.length > 20_000)
      throw new Error("文章は20,000文字以内で入力してください。");
    const text = value.trim();
    if (["url", "image", "instagram", "x", "mapUrl"].includes(field) && text) {
      if (
        text.startsWith("/") &&
        !text.startsWith("//") &&
        !/[\\\r\n]/.test(text)
      )
        return text;
      let url: URL;
      try {
        url = new URL(text);
      } catch {
        return invalidLink("リンクまたは写真のURLを確認してください。");
      }
      if (url.protocol !== "https:" || url.username || url.password)
        return invalidLink("HTTPSのURLを指定してください。");
      if (
        field === "image" &&
        !(
          url.hostname === "images.microcms-assets.io" ||
          url.hostname.endsWith(".microcms-assets.io")
        )
      )
        return invalidLink("写真はアップロードした画像を選択してください。");
    }
    if (!livePreview && field === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text))
      throw new Error("メールアドレスを確認してください。");
    return text;
  }
  const normalized = key === "disclaimer" && input && typeof input === "object" && "sections" in input && Array.isArray(input.sections)
    && input.sections.every(section => section && typeof section.title === "string" && typeof section.text === "string")
    && Object.keys(input).length === 1 ? disclaimerSections(input as SiteDefaults["disclaimer"]) : input;
  return visit(pageContentDefaults(key), normalized) as SiteDefaults[PageKey];
}

export class ContentConflict extends Error {}
export async function changeContent(
  key: PageKey,
  action: "save" | "publish" | "restore",
  revision: number,
  data: unknown,
  actorId: string,
) {
  const result = await withStoreLock("site-content", () => {
    const document = contentDocument(key);
    if (revision !== document.revision)
      throw new ContentConflict(
        "別の操作で更新されました。画面を再読み込みして確認してください。",
      );
    const now = new Date().toISOString();
    if (action === "save")
      document.draft = validateContent(key, data) as typeof document.draft;
    if (action === "publish") {
      if (key === "membershipRules") {
        const { sections } = document.draft as SiteDefaults["membershipRules"];
        if (!sections.length || sections.some(section => !section.title || (!section.text && !section.subsections.length) ||
          section.subsections.some(subsection => !subsection.title || !subsection.text)))
          throw new Error("すべてのセクションの見出しと本文を確認してください。");
      }
      document.previous = key === "membershipRules" && !document.publishedAt ? null : structuredClone(document.published);
      document.published = structuredClone(document.draft);
      document.publishedAt = now;
    }
    if (action === "restore") {
      if (!document.previous) throw new Error("復元できる公開版がありません。");
      const previous = document.previous;
      document.previous = document.published;
      document.published = previous;
      document.draft = structuredClone(previous);
      document.publishedAt = now;
    }
    document.revision++;
    document.updatedAt = now;
    const state = readData<State>("site-content.json", {
      schemaVersion: 1,
      pages: {},
    });
    state.pages[key] = document;
    writeData("site-content.json", state);
    return document;
  });
  invalidateCache();
  await audit(actorId, `content.${action}`, key);
  return result;
}
