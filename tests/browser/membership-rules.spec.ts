import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { fixtureLogin } from "./fixture-auth";

const origin = "http://127.0.0.1:4329";
const editorUrl = "/Admin/content/membershipRules";
const contentApi = "/api/admin/content/membershipRules";

async function expectActivityRuleLines(container: Page | Locator) {
  const activityRule = container.getByRole("heading", { name: "第4条（活動）", exact: true }).locator("xpath=following-sibling::p[1]");
  expect((await activityRule.innerText()).split("\n")).toEqual([
    "本会は、前条の目的を達成するため、次の活動を行う。",
    "（1） 撮影会および撮影旅行の実施",
    "（2） 写真展の開催および作品の発表",
    "（3） 合宿の実施",
    "（4） 講評会・勉強会の実施",
    "（5） その他、本会の目的を達成するために必要な活動",
  ]);
}

async function login(page: Page, id: string) {
  const response = await fixtureLogin(page.request, "/api/auth/login", {
    headers: { Origin: origin }, data: { email: `${id}@example.invalid`, password: "fixture-password-123" },
  });
  expect(response.status()).toBe(200);
}

test.beforeEach(async ({ context }) => {
  await context.route("**/*", route => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort());
});

test("executives can publish rules and all members can read the published version", async ({ page, context, browser }, info) => {
  test.setTimeout(90000);
  const dataDir = JSON.parse(fs.readFileSync(".data/browser-fixture-path.json", "utf8")).directory;
  const siteContent = path.join(dataDir, "site-content.json");
  const original = fs.existsSync(siteContent) ? fs.readFileSync(siteContent) : null;
  const guest = await browser.newContext({ baseURL: origin });
  await guest.route("**/*", route => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort());
  const publicPage = await guest.newPage();
  const errors: string[] = [];
  for (const tab of [page, publicPage]) tab.on("pageerror", error => errors.push(error.message));

  try {
    expect((await publicPage.goto("/MembershipRules?preview=draft"))?.status()).toBe(404);
    expect((await publicPage.request.get(contentApi)).status()).toBe(401);
    await publicPage.goto("/Signup");
    await expect(publicPage.getByRole("checkbox", { name: "会員規約を確認しました" })).toHaveCount(0);
    await login(page, "other");
    expect((await page.request.get(contentApi)).status()).toBe(403);
    expect((await page.goto(editorUrl))?.status()).toBe(403);
    await context.clearCookies();
    await login(page, "planner");
    await page.goto("/Management");
    await expect(page.locator(`main a[href="${editorUrl}"]`)).toHaveCount(0);
    expect((await page.goto(editorUrl))?.status()).toBe(403);
    expect((await page.goto("/MembershipRules?preview=draft"))?.status()).toBe(404);
    expect((await page.request.get(contentApi)).status()).toBe(403);
    for (const action of ["save", "publish", "restore"]) {
      const response = await page.request.post(contentApi, { headers: { Origin: origin }, data: { action, revision: 0 } });
      expect(response.status()).toBe(403);
    }
    const liveDenied = await page.request.post(`${contentApi}/preview`, { headers: { Origin: origin }, data: {} });
    expect(liveDenied.status()).toBe(403);
    await context.clearCookies();
    await login(page, `photo-executive-${info.project.name}`);
    await page.goto("/Management");
    await expect(page.locator(`main a[href="${editorUrl}"]`)).toHaveCount(0);
    await page.goto("/Admin");
    await page.locator(`#content-heading + ul a[href="${editorUrl}"]`).click();
    await expect(page.getByRole("heading", { name: "Membership Rulesの編集" })).toBeVisible();
    const live = page.frameLocator("#site-content-preview iframe");
    await expect(live.getByRole("heading", { name: "第4条（活動）" })).toBeVisible();
    expect((await page.request.get("/api/admin/content/disclaimer")).status()).toBe(403);

    await page.getByRole("button", { name: "プレビュー", exact: true }).click();
    await expectActivityRuleLines(page);
    await page.getByRole("link", { name: "編集画面へ戻る" }).click();

    const firstSection = page.locator("#editor-section-sections-1");
    await firstSection.getByRole("button", { name: "セクション内見出しを追加", exact: true }).click();
    const entry = firstSection.locator(".admin-list-item").last();
    await entry.getByRole("textbox", { name: "見出し", exact: true }).fill("追加した確認事項");
    const body = entry.locator("[data-rich-body]");
    await body.fill("書式を付けた会員規約");
    await body.press("ControlOrMeta+a");
    await entry.getByRole("button", { name: "太字", exact: true }).click();
    await expect(body.locator("b, strong")).toHaveText("書式を付けた会員規約");
    await expect(live.locator("main strong").filter({ hasText: "書式を付けた会員規約" })).toBeVisible();
    await expect(entry.getByRole("button", { name: "画像", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "プレビュー", exact: true }).click();
    await expect(page).toHaveURL(/\/MembershipRules\?preview=draft/);
    await expect(page.getByText("下書きのプレビュー", { exact: true })).toBeVisible();
    await expect(page.locator("main strong").filter({ hasText: "書式を付けた会員規約" })).toBeVisible();
    await page.getByRole("link", { name: "編集画面へ戻る" }).click();
    await expect(entry.locator("[data-rich-body] strong")).toHaveText("書式を付けた会員規約");
    await page.getByRole("button", { name: "公開する", exact: true }).click();
    await page.locator("#publish-confirm").getByRole("button", { name: "公開する" }).click();
    await expect(page.locator("#editor-status")).toContainText("公開しました。");
    await expect(page.getByRole("button", { name: "直前の公開版へ復元" })).toBeDisabled();

    for (const { width, height } of [{ width: 320, height: 480 }, { width: 390, height: 850 }, { width: 568, height: 320 }, { width: 1440, height: 850 }]) {
      await publicPage.setViewportSize({ width, height });
      expect((await publicPage.goto("/MembershipRules"))?.status()).toBe(200);
      await expectActivityRuleLines(publicPage);
      const heading = publicPage.getByRole("heading", { name: "Membership Rules", exact: true });
      await expect(heading).toBeVisible();
      if (width >= 568) {
        const titleLines = await heading.evaluate(async element => {
          await document.fonts.ready;
          const range = document.createRange();
          range.selectNodeContents(element);
          return new Set(Array.from(range.getClientRects(), rect => rect.top)).size;
        });
        expect(titleLines, `${width}px heading`).toBe(1);
      }
      await expect(publicPage.getByRole("heading", { name: "第27条（定めのない事項）" })).toBeVisible();
      await expect(publicPage.locator("footer a[href='/MembershipRules']")).toHaveAttribute("aria-current", "page");
      const fits = await publicPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
      expect(fits).toBe(true);
      const footerPositions = await publicPage.locator("footer").evaluate(footer => {
        const disclaimer = footer.querySelector("a[href='/Disclaimer']")!.getBoundingClientRect();
        const membership = footer.querySelector("a[href='/MembershipRules']")!.getBoundingClientRect();
        return Math.abs(disclaimer.y - membership.y) <= 1 && disclaimer.right <= membership.left + 1;
      });
      expect(footerPositions).toBe(true);
      await publicPage.evaluate(() => scrollTo(0, 150));
      await publicPage.getByRole("button", { name: "メニューを開く" }).click();
      const menu = publicPage.getByRole("navigation", { name: "サイトメニュー" });
      await expect(menu.getByRole("link", { name: "Membership Rules" })).toBeVisible();
      await expect(menu.getByRole("link", { name: "Error Code List" })).toHaveAttribute("href", "/Errors");
      await publicPage.keyboard.press("Escape");
    }

    await publicPage.setViewportSize({ width: 390, height: 850 });
    await publicPage.goto("/Signup");
    await publicPage.locator("#signup-name").fill("入力内容の保持");
    const checkbox = publicPage.getByRole("checkbox", { name: "会員規約を確認しました" });
    const submit = publicPage.getByRole("button", { name: "確認コードを送信" });
    await expect(submit).toBeDisabled();
    const link = publicPage.getByRole("link", { name: "会員規約", exact: true });
    await link.focus();
    await publicPage.keyboard.press("Enter");
    const rulesDialog = publicPage.getByRole("dialog", { name: "写団シャレード規約" });
    await expect(rulesDialog.locator("strong")).toHaveText("書式を付けた会員規約");
    await expectActivityRuleLines(rulesDialog);
    await publicPage.keyboard.press("Escape");
    await expect(link).toBeFocused();
    await expect(checkbox).not.toBeChecked();
    await expect(publicPage.locator("#signup-name")).toHaveValue("入力内容の保持");
    await checkbox.check();
    await expect(submit).toBeEnabled();
    await checkbox.uncheck();
    await expect(submit).toBeDisabled();
    expect((await page.goto("/Member"))?.status()).toBe(200);
    await expect(page.locator('footer a[href="/MembershipRules"]')).toBeVisible();
    await expect(page.locator(`main a[href="${editorUrl}"]`)).toHaveCount(0);
    await context.clearCookies();
    await login(page, "admin");
    expect((await page.request.get(contentApi)).status()).toBe(200);
    await page.goto("/Admin");
    const editLinks = await page.locator('.admin-section[aria-labelledby="content-heading"] > ul > li > a').evaluateAll(links => links.map(link => link.getAttribute("href")));
    expect(editLinks.indexOf(editorUrl)).toBe(editLinks.indexOf("/Admin/content/disclaimer") + 1);
    await context.clearCookies();
    await login(page, "other");
    expect((await page.goto("/Member"))?.status()).toBe(200);
    await expect(page.locator(`main a[href="${editorUrl}"]`)).toHaveCount(0);
    await expect(page.locator('main a[href="/MembershipRules"]')).toHaveCount(0);
    await expect(page.locator('#site-menu a[href="/MembershipRules"]')).toHaveCount(1);
    await page.locator('footer a[href="/MembershipRules"]').click();
    await expect(page.getByRole("heading", { name: "Membership Rules", exact: true })).toBeVisible();
    expect(errors, info.project.name).toEqual([]);
  } finally {
    await guest.close();
    if (original) fs.writeFileSync(siteContent, original);
    else fs.rmSync(siteContent, { force: true });
  }
});

test("the Disclaimer keeps its saved subheadings and restores the previous formatted publication", async ({ page }) => {
  test.setTimeout(90000);
  const dataDir = JSON.parse(fs.readFileSync(".data/browser-fixture-path.json", "utf8")).directory;
  const siteContent = path.join(dataDir, "site-content.json");
  const original = fs.existsSync(siteContent) ? fs.readFileSync(siteContent) : null;
  const firstSection = page.locator("#editor-section-sections-1");
  const editor = "/Admin/content/disclaimer";

  try {
    await login(page, "admin");
    await page.goto(editor);
    await expect(firstSection.getByRole("textbox", { name: "見出し", exact: true }).nth(1)).toHaveValue("個人情報の取得と利用");
    await firstSection.getByRole("button", { name: "セクション内見出しを追加", exact: true }).click();
    const entry = firstSection.locator(".admin-list-item").last();
    await entry.getByRole("textbox", { name: "見出し", exact: true }).fill("新しい小見出し");
    const body = entry.locator("[data-rich-body]");
    await body.fill("お問い合わせはContactからご連絡ください。");
    await body.press("ControlOrMeta+a");
    await entry.getByRole("button", { name: "太字", exact: true }).click();
    await page.getByRole("button", { name: "公開する", exact: true }).click();
    await page.locator("#publish-confirm").getByRole("button", { name: "公開する" }).click();
    await expect(page.locator("#editor-status")).toContainText("公開しました。");
    await page.goto("/Disclaimer");
    await expect(page.getByRole("heading", { name: "新しい小見出し" })).toBeVisible();
    await expect(page.locator("main strong a[href='/Contact']")).toBeVisible();
    await page.goto(editor);
    await page.getByRole("button", { name: "直前の公開版へ復元" }).click();
    await page.locator("#restore-confirm").getByRole("button", { name: "復元する" }).click();
    await expect(page.locator("#editor-status")).toContainText("復元しました。");
    await page.goto("/Disclaimer");
    await expect(page.getByRole("heading", { name: "新しい小見出し" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "個人情報の取得と利用" })).toBeVisible();
  } finally {
    if (original) fs.writeFileSync(siteContent, original);
    else fs.rmSync(siteContent, { force: true });
  }
});
