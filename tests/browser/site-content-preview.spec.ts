import { expect, test } from "@playwright/test";
import { fixtureLogin } from "./fixture-auth";

const origin = "http://127.0.0.1:4329";

test.beforeEach(async ({ page }) => {
  await page.route("**/*", route => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort());
  const login = await fixtureLogin(page.request, "/api/auth/login", {
    headers: { Origin: origin }, data: { email: "admin@example.invalid", password: "fixture-password-123" },
  });
  expect(login.status()).toBe(200);
});

test("wide editors keep a scrollable live preview beside the fields and switch the actual viewport", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const endpoint = "/api/admin/content/disclaimer";
  const original = await (await page.request.get(endpoint)).json();
  await page.goto("/Admin/content/disclaimer");
  const aside = page.locator("#site-content-preview");
  const preview = aside.frameLocator("iframe");
  await expect(preview.getByRole("heading", { name: "プライバシーポリシー", exact: true })).toBeVisible();

  const boxes = await page.locator(".site-content-workspace").evaluate(workspace => {
    const fields = workspace.querySelector(".site-content-fields")!.getBoundingClientRect();
    const sidebar = workspace.querySelector("aside")!.getBoundingClientRect();
    return { fields: fields.width, right: sidebar.left >= fields.right, sidebar: sidebar.width };
  });
  expect(boxes.fields).toBeGreaterThan(650);
  expect(boxes.right).toBe(true);
  expect(boxes.sidebar).toBeGreaterThan(420);

  const desktopTab = aside.getByRole("tab", { name: "PC", exact: true });
  const mobileTab = aside.getByRole("tab", { name: "スマホ", exact: true });
  await expect(desktopTab).toHaveAttribute("aria-selected", "true");
  const previewWidth = () => preview.locator("html").evaluate(element => element.ownerDocument.defaultView!.innerWidth);
  await expect.poll(previewWidth).toBe(1440);
  await desktopTab.focus();
  await desktopTab.press("ArrowRight");
  await expect(mobileTab).toBeFocused();
  await expect(mobileTab).toHaveAttribute("aria-selected", "true");
  await expect.poll(previewWidth).toBe(390);
  await page.evaluate(() => scrollTo({ top: 850, behavior: "instant" }));
  await expect.poll(() => aside.evaluate(element => element.getBoundingClientRect().top)).toBeGreaterThan(0);
  await expect.poll(() => aside.evaluate(element => element.getBoundingClientRect().top)).toBeLessThan(200);

  const section = page.locator("#editor-section-sections-1");
  const title = section.getByRole("textbox", { name: "見出し", exact: true }).first();
  let markPending!: () => void;
  let releasePreview!: () => void;
  const pending = new Promise<void>(resolve => { markPending = resolve; });
  const release = new Promise<void>(resolve => { releasePreview = resolve; });
  await page.route(`**${endpoint}/preview`, async route => {
    if (route.request().postDataJSON()?.sections?.[0]?.title === "処理中の入力") {
      markPending();
      await release;
    }
    await route.continue();
  });
  try {
    await title.fill("処理中の入力");
    await pending;
    await title.fill("未保存の見出し");
  } finally {
    releasePreview();
  }
  await expect(preview.getByRole("heading", { name: "未保存の見出し", exact: true })).toBeVisible();
  await expect(preview.getByRole("heading", { name: "処理中の入力", exact: true })).toHaveCount(0);
  const body = section.locator("[data-rich-body]").first();
  await body.fill("未保存の書式付き本文");
  await body.press("ControlOrMeta+a");
  await section.getByRole("button", { name: "太字", exact: true }).first().click();
  await expect(preview.locator("main strong").filter({ hasText: "未保存の書式付き本文" })).toBeVisible();
  await expect.poll(previewWidth).toBe(390);
  await desktopTab.click();
  await expect.poll(previewWidth).toBe(1440);
  const stored = await (await page.request.get(endpoint)).json();
  expect(stored.document).toEqual(original.document);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(aside).toBeHidden();
  await expect(page.getByRole("button", { name: "プレビュー", exact: true })).toBeVisible();
});

test("common settings preview while a field is unfinished", async ({ page, request }) => {
  expect((await request.post("/api/admin/content/common/preview", { headers: { Origin: origin }, data: {} })).status()).toBe(401);
  await page.setViewportSize({ width: 820, height: 850 });
  await page.goto("/Admin/content/common");
  const preview = page.frameLocator("#site-content-preview iframe");
  await expect(preview.locator("main")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.getByRole("textbox", { name: "連絡先メールの表示", exact: true }).fill("preview@");
  await page.getByRole("textbox", { name: "サークル名", exact: true }).fill("編集中のサークル名");
  await expect(preview.locator("main").getByText("編集中のサークル名", { exact: false }).first()).toBeVisible();
});
