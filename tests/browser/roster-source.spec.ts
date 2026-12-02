import { fixtureLogin, restoreFixtureRoster } from "./fixture-auth";
import { test, expect, type Page } from "@playwright/test";
import { activityRosterUrl } from "../../src/lib/activityRoster";
const origin = "http://127.0.0.1:4329";
const nextUrl =
  "https://docs.google.com/spreadsheets/d/next-roster-fixture-2027/edit#gid=123";
async function submit(page: Page, action: string, button: string) {
  const navigation = page.waitForEvent("domcontentloaded");
  await page
    .locator(`form[data-activity-action="${action}"]`)
    .filter({ has: page.getByRole("button", { name: button, exact: true }) })
    .getByRole("button", { name: button, exact: true })
    .click();
  await navigation;
}
test("roster searches saved and suggested names, and saves only shown or edited rows", async ({ page }, info) => {
  await page.route("**/*", (route) => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort());
  expect((await fixtureLogin(page.request, "/api/auth/login", {
    headers: { Origin: origin },
    data: { email: "admin@example.invalid", password: "fixture-password-123" },
  })).status()).toBe(200);
  await restoreFixtureRoster(page.request);
  await page.goto("/Admin/grouping-roster?saved=1");
  await expect(page.getByText("名簿を更新しました。", { exact: true })).toBeVisible();
  const form = page.locator('form[data-activity-action="roster.link"]');
  const search = form.getByRole("searchbox", { name: "連携するアカウントを検索", exact: true });
  const filter = form.getByRole("combobox", { name: "連携状態", exact: true });
  const visible = form.locator("[data-roster-account-status]:visible");
  const person = (id: number) => form.locator(`[data-roster-user="activity-${id}"]`);
  const save = form.getByRole("button", { name: "対応を確認して連携を保存", exact: true });
  const key = (id: number) => person(0).locator("option").filter({ hasText: `（line${id}）` }).getAttribute("value");
  const [key0, key1, key2] = await Promise.all([key(0), key(1), key(2)]);
  expect(key0 && key1 && key2).toBeTruthy();
  const seeded = await page.request.post("/api/member/activities", {
    headers: { Origin: origin },
    data: {
      action: "roster.link",
      revision: Number(await form.getAttribute("data-revision")),
      bindings: { "activity-0": key1, "activity-1": "", "activity-2": "", "activity-3": "" },
    },
  });
  expect(seeded.status(), await seeded.text()).toBe(200);
  await page.reload();

  await filter.selectOption("linked");
  await search.fill("撮影会員　activity-1");
  await expect(visible).toHaveCount(1);
  await expect(visible.first()).toHaveAttribute("data-roster-account-name", "撮影会員 activity-0");
  await search.fill("ＬＩＮＥ １");
  await expect(visible).toHaveCount(1);
  await search.press("Enter");
  await expect(form).not.toHaveAttribute("data-dirty", "true");

  await filter.selectOption("unlinked");
  await expect(visible).toHaveCount(0);
  await expect(form.locator("[data-roster-account-count]")).toContainText("見つかりません");
  await expect(save).toBeDisabled();

  await filter.selectOption("linked");
  await person(0).selectOption(key0!);
  await filter.selectOption("candidate");
  await search.fill("line2");
  await expect(visible).toHaveCount(1);
  await expect(visible.first()).toContainText("氏名一致候補（未確定）");
  await expect(person(0)).toHaveValue(key0!);
  await expect(person(0)).toBeHidden();
  await expect(form.locator("[data-roster-account-count]")).toContainText("1 /");
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    if (width !== 320) await page.locator("#roster-accounts").screenshot({ path: info.outputPath(`roster-accounts-${width}.png`) });
  }

  const request = page.waitForRequest((request) =>
    request.method() === "POST" && request.url().endsWith("/api/member/activities"));
  await submit(page, "roster.link", "対応を確認して連携を保存");
  expect((await request).postDataJSON().bindings).toEqual({
    "activity-0": key0,
    "activity-2": key2,
  });
  await filter.selectOption("linked");
  await search.fill("line0");
  await expect(visible).toHaveCount(1);
  await expect(person(0)).toHaveValue(key0!);
  await filter.selectOption("candidate");
  await search.fill("line3");
  await expect(visible).toHaveCount(1);
  await expect(visible.first()).toHaveAttribute("data-roster-account-status", "candidate");
  await search.fill("");
  await filter.selectOption("all");
  expect(await visible.count()).toBeGreaterThan(2);
});

test("administrator previews a roster change, confirms departures, preserves links and excludes former members", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(90000);
  await page.route("**/*", (r) =>
    new URL(r.request().url()).hostname === "127.0.0.1"
      ? r.continue()
      : r.abort(),
  );
  expect(
    (
      await fixtureLogin(page.request, "/api/auth/login", {
        headers: { Origin: origin },
        data: {
          email: "admin@example.invalid",
          password: "fixture-password-123",
        },
      })
    ).status(),
  ).toBe(200);
  async function getPreview(url: string) {
    await page.goto("/Admin/grouping-roster");
    await page
      .getByText("旧形式の名簿の参照先を変更・退会対象を確認", { exact: true })
      .click();
    await page.getByLabel("参照するGoogleスプレッドシートのURL").fill(url);
    await submit(page, "roster.preview", "変更内容を確認");
    await expect(page).toHaveURL(/grouping-roster\/preview\?id=/);
    expect(new URL(page.url()).searchParams.has("saved")).toBe(false);
    await expect(page.getByText("保存しました。", { exact: true })).toHaveCount(0);
  }
  await getPreview(activityRosterUrl);
  await page.getByRole("checkbox").check();
  await submit(page, "roster.apply", "名簿の参照先と退会処理を適用");
  await submit(page, "roster.link", "対応を確認して連携を保存");
  const key0 = await page
    .locator('[data-roster-user="activity-0"]')
    .inputValue();
  const key1 = await page
    .locator('[data-roster-user="activity-1"]')
    .inputValue();
  const bindings = page.locator('form[data-activity-action="roster.link"]'), accountSearch = page.locator('[data-roster-account-search]');
  const row = page.locator('[data-roster-user="activity-0"]').locator('xpath=ancestor::div[contains(@class,"activity-roster-row")]');
  const personSearch = row.locator('[data-person-search]'), selected = row.locator('[data-roster-user]');
  const totalRows = await bindings.locator('[data-roster-user]').count();
  await accountSearch.fill('撮影会員 activity-0');
  await expect(bindings.locator('[data-roster-account-name]:visible')).toHaveCount(1);
  await personSearch.fill('ＬＩＮＥ１');
  await personSearch.press('Enter');await expect(bindings).not.toHaveAttribute('data-busy','true');
  await expect(row.locator('[data-person-matches]')).toContainText('1人が一致');
  await expect(selected).toHaveValue(key0);
  await expect(selected.locator('option[value=""]')).toHaveText('連携しない・未回答');
  await expect(bindings).not.toHaveAttribute('data-dirty','true');
  await selected.selectOption(key1);await personSearch.fill('一致する人がいません');
  await expect(row.locator('[data-person-matches]')).toContainText('0人が一致');await expect(selected).toHaveValue(key1);
  await personSearch.fill('');await selected.selectOption('');await personSearch.fill('line0');await expect(selected).toHaveValue('');await selected.selectOption(key0);
  await accountSearch.fill('一致するアカウントがいません');await expect(bindings.locator('[data-roster-account-name]:visible')).toHaveCount(0);
  await expect(page.locator('[data-roster-account-count]')).toContainText('見つかりません');
  expect(await bindings.locator('[data-roster-user]').count()).toBe(totalRows);
  // Hidden accounts and a person outside the current search keep their saved bindings.
  await submit(page,'roster.link','対応を確認して連携を保存');
  await expect(page.locator('[data-roster-user="activity-0"]')).toHaveValue(key0);await expect(page.locator('[data-roster-user="activity-1"]')).toHaveValue(key1);
  for(const width of [390,1440]){await page.setViewportSize({width,height:1000});await page.locator('[data-roster-account-search]').fill('撮影会員 activity-0');expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);await bindings.screenshot({path:info.outputPath(`roster-name-search-${width}.png`)});}
  await page.locator('[data-roster-account-search]').fill('');
  const create = await page.request.post("/api/member/grouping", {
    headers: { Origin: origin },
    data: {
      action: "run.save",
      title: "参照先の切替確認",
      participantIds: [key0, key1],
      previousRunId: "",
    },
  });
  expect(create.status()).toBe(200);
  const { runId } = await create.json();
  await getPreview(nextUrl);
  const url = page.url();
  const overview = page.locator("dl.roster-summary");
  await expect(overview.locator("dt")).toContainText([
    "取得した回答",
    "継続対象",
    "退会対象",
  ]);
  await expect(
    overview.locator("div").filter({ hasText: "退会対象" }).locator("dd"),
  ).toHaveText("1人");
  const navigation = page.getByRole("navigation", { name: "名簿の確認項目" });
  await navigation.getByRole("link", { name: "退会対象", exact: true }).click();
  await expect(page).toHaveURL(/#preview-departures$/);
  const departures = page.getByRole("region", { name: "退会扱いになるメンバー" });
  await expect(departures.locator(".activity-list > li")).toContainText([
    "撮影会員 activity-0",
  ]);
  await expect(
    departures.getByText("新しい名簿に氏名がない", { exact: true }),
  ).toBeVisible();
  await navigation.getByRole("link", { name: "変更の適用", exact: true }).click();
  await expect(page).toHaveURL(/#preview-apply$/);
  await expect(
    page.getByRole("region", { name: "変更を適用" }).getByRole("link", {
      name: "変更せず名簿ページへ戻る",
      exact: true,
    }),
  ).toHaveAttribute("href", "/Admin/grouping-roster");
  await page.goto(url);
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 1200 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);
    if (width !== 320)
      await page.screenshot({
        path: info.outputPath(`roster-preview-${width}.png`),
        fullPage: true,
      });
  }
  await page
    .getByRole("button", { name: "名簿の参照先と退会処理を適用", exact: true })
    .click();
  expect(page.url()).toBe(url);
  await page.goto("/Admin/grouping-roster");
  await expect(
    page.getByRole("link", { name: "2026年度後期テスト名簿", exact: true }),
  ).toHaveAttribute("href", activityRosterUrl);
  const revision = Number(
    await page.locator('[data-activity-action="roster.link"]').getAttribute("data-revision"),
  );
  const link = await page.request.post("/api/member/activities", {
    headers: { Origin: origin },
    data: { action: "roster.link", revision, bindings: { "activity-0": key0 } },
  });
  expect(link.status(), await link.text()).toBe(200);
  await page.goto(url);
  await expect(page.locator(".roster-preview-alert")).toContainText(
    "名簿が更新されています。名簿ページから変更内容を取得し直してください。",
  );
  await expect(page.locator('[data-activity-action="roster.apply"]')).toHaveCount(0);
  await page.getByRole("link", { name: "名簿ページへ戻る", exact: true }).click();
  await expect(page).toHaveURL(/\/Admin\/grouping-roster$/);

  const expired = await page.goto("/Admin/grouping-roster/preview?id=missing");
  expect(expired?.status()).toBe(404);
  expect(expired?.headers()["x-error-code"]).toBe("SITE-006");
  await expect(page.locator(".roster-preview-alert")).toContainText(
    "確認内容が見つからないか、有効期限が切れました。",
  );
  await expect(
    page.getByRole("link", { name: "名簿ページへ戻る", exact: true }),
  ).toHaveAttribute("href", "/Admin/grouping-roster");
  await expect(page.locator('[data-activity-action="roster.apply"]')).toHaveCount(0);

  await getPreview(nextUrl);
  await page.getByRole("checkbox").check();
  await submit(page, "roster.apply", "名簿の参照先と退会処理を適用");
  await expect(page).toHaveURL(/\/Admin\/grouping-roster\?saved=1$/);
  await expect(
    page.getByRole("link", { name: "2027年度テスト名簿", exact: true }),
  ).toHaveAttribute("href", nextUrl);
  await expect(page.locator('[data-roster-user="activity-1"]')).toHaveValue(
    key1,
  );
  const filter = page.getByRole("combobox", { name: "連携状態", exact: true });
  await filter.selectOption("retired");
  await page.locator("[data-roster-account-search]").fill("line0");
  await expect(page.locator("[data-roster-account-status]:visible")).toHaveCount(1);
  await expect(page.locator("[data-roster-account-status]:visible")).toContainText("退会扱い");
  await page.locator("[data-roster-account-search]").fill("");
  await filter.selectOption("all");
  const updates = page.locator('details.roster-update-status');
  const summary = updates.locator('summary');
  await expect(summary).toHaveText('退会・Portfolioの更新状況');
  await expect(updates).not.toHaveAttribute('open', '');
  expect(await page.locator('form[data-activity-action="roster.link"]').evaluate(form =>
    !!(form.compareDocumentPosition(document.querySelector('details.roster-update-status')!) & Node.DOCUMENT_POSITION_FOLLOWING),
  )).toBe(true);
  await expect(updates.locator('.activity-list').first()).toBeHidden();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await summary.click();
    await expect(updates).toHaveAttribute('open', '');
    await expect(updates.locator('.activity-list').first()).toBeVisible();
    await updates.screenshot({ path: info.outputPath(`roster-updates-${width}.png`) });
    await summary.click();
    await expect(updates).not.toHaveAttribute('open', '');
  }
  await summary.focus(); await summary.press('Enter');
  await expect(updates).toHaveAttribute('open', '');
  await expect(updates.locator(".activity-list")).toContainText(
    "撮影会員 activity-0",
  );
  await submit(page, "roster.link", "対応を確認して連携を保存");
  await page.goto("/Admin/accounts/activity-0");
  await expect(page.locator(".admin-account-roster-status")).toContainText(
    "退会扱い",
  );
  await expect(page.locator(".admin-account-roster-field")).toContainText([
    "撮影会員 activity-0",
    "line0",
    "テスト大学",
    "女性",
    "1年生",
    "退会",
  ]);
  await page.goto(`/Member/manage/grouping/${runId}`);
  await expect(
    page.locator(`input[name="participantIds"][value="${key0}"]`),
  ).toHaveCount(0);
  await page.goto("/Admin/grouping-roster");
  await submit(page, "roster.sync", "Google名簿から更新");
  await expect(
    page.getByRole("link", { name: "2027年度テスト名簿", exact: true }),
  ).toHaveAttribute("href", nextUrl);
  const staff = await browser.newContext({ baseURL: origin });
  try {
    await fixtureLogin(staff.request, "/api/auth/login", {
      headers: { Origin: origin },
      data: {
        email: "planner@example.invalid",
        password: "fixture-password-123",
      },
    });
    expect((await staff.request.get(url)).status()).toBe(403);
    for (const action of ["roster.preview", "roster.apply", "roster.retry"])
      expect(
        (
          await staff.request.post("/api/member/activities", {
            headers: { Origin: origin },
            data: { action, url: nextUrl, revision: 0 },
          })
        ).status(),
      ).toBe(403);
  } finally {
    await staff.close();
  }
});
