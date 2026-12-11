import { writeFile } from "node:fs/promises";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { fixtureLogin } from "./fixture-auth";

const origin = "http://127.0.0.1:4329";
const formattedText = "装飾する文字";

async function restoreArticle(page: Page, body: string) {
  const response = await page.request.get("/Management/blog/edit/post");
  const html = await response.text();
  const saved = await page.request.patch("/api/member/blog/articles/post", {
    headers: { Origin: origin }, data: {
      action: "save", body,
      updatedAt: html.match(/data-updated-at="([^"]+)"/)?.[1],
      workflowRevision: Number(html.match(/data-workflow-revision="(\d+)"/)?.[1]),
    },
  });
  expect(saved.status(), await saved.text()).toBe(200);
}

async function selectText(editor: Locator, text = formattedText) {
  await editor.evaluate((body, text) => {
    (body as HTMLElement).focus();
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = node.textContent!.indexOf(text);
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + text.length);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
      return;
    }
    throw new Error("The text to format was not found.");
  }, text);
}

async function showEditor(editor: Locator) {
  await editor.evaluate(body => {
    const rich = body.closest("[data-blog-rich]")!;
    const header = document.getElementById("header")!;
    window.scrollTo({ top: scrollY + rich.getBoundingClientRect().top - header.getBoundingClientRect().height - 16, behavior: "instant" });
    body.scrollTop = 0;
  });
}

async function textStyle(root: Locator, text = formattedText) {
  return root.evaluate((body, text) => {
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent!.includes(text)) continue;
      const css = getComputedStyle(node.parentElement!);
      return { color: css.color, size: parseFloat(css.fontSize), weight: css.fontWeight, italic: css.fontStyle };
    }
    throw new Error("The formatted text was not found.");
  }, text);
}

test("blog color, size and emphasis are visible while editing and survive preview, saving and public display", async ({ page }) => {
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.hostname === "images.microcms-assets.io") return route.fulfill({ path: "public/media/site/activity/Photo1-480.webp", contentType: "image/webp" });
    return url.origin === origin ? route.continue() : route.abort();
  });
  const login = await fixtureLogin(page.request, "/api/auth/login", {
    headers: { Origin: origin }, data: { email: "planner@example.invalid", password: "fixture-password-123" },
  });
  expect(login.status()).toBe(200);
  await page.goto("/Management/blog/edit/post");
  const editor = page.getByRole("textbox", { name: "本文", exact: true });
  const tools = page.getByRole("group", { name: "本文の編集ツール" });
  const originalBody = await page.getByRole("textbox", { name: "本文", exact: true }).innerHTML();
  try {
    await editor.evaluate(body => body.replaceChildren());
    await editor.fill(`${formattedText} 別の色の文字 元の文字`);
    await selectText(editor);
    await tools.getByRole("combobox", { name: "登録済みの文字色" }).selectOption("#884422");
    expect((await textStyle(editor)).color).toBe("rgb(136, 68, 34)");
    expect((await textStyle(editor, "元の文字")).color).toBe("rgb(0, 0, 0)");
    await selectText(editor, "別の色の文字");
    await tools.getByLabel("文字色を選ぶ", { exact: true }).fill("#16a085");
    expect((await textStyle(editor, "別の色の文字")).color).toBe("rgb(22, 160, 133)");

    const normalSize = (await textStyle(editor)).size;
    await selectText(editor);
    await tools.getByRole("combobox", { name: "文字サイズ", exact: true }).selectOption("120%");
    expect((await textStyle(editor)).size).toBeCloseTo(normalSize * 1.2, 1);
    expect((await textStyle(editor)).color).toBe("rgb(136, 68, 34)");
    for (const name of ["太字", "斜体"]) {
      await selectText(editor);
      await tools.getByRole("button", { name, exact: true }).click();
    }
    const expected = await textStyle(editor);
    expect(Number(expected.weight)).toBeGreaterThanOrEqual(700);
    expect(expected.italic).toBe("italic");

    await page.getByRole("button", { name: "プレビュー", exact: true }).click();
    const preview = page.getByRole("dialog", { name: "プレビュー", exact: true });
    const article = preview.frameLocator("iframe").locator(".post-body");
    await expect(article).toContainText(formattedText);
    expect((await textStyle(article)).color).toBe(expected.color);
    expect(Number((await textStyle(article)).weight)).toBeGreaterThanOrEqual(700);
    expect((await textStyle(article)).italic).toBe("italic");
    expect((await textStyle(article, "別の色の文字")).color).toBe("rgb(22, 160, 133)");
    await preview.getByRole("button", { name: "閉じる", exact: true }).click();
    await page.getByRole("button", { name: "公開内容を更新", exact: true }).click();
    await expect(page).toHaveURL(/saved=1/);
    expect(await textStyle(editor)).toEqual(expected);
    await page.goto("/posts/test-post");
    expect((await textStyle(page.locator(".post-body"))).color).toBe(expected.color);
    expect(Number((await textStyle(page.locator(".post-body"))).weight)).toBeGreaterThanOrEqual(700);
    expect((await textStyle(page.locator(".post-body"))).italic).toBe("italic");
    expect((await textStyle(page.locator(".post-body"), "別の色の文字")).color).toBe("rgb(22, 160, 133)");
  } finally {
    await restoreArticle(page, originalBody);
  }
});

test("the block menu follows the caret and retains the heading applied to existing text", async ({ page }) => {
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  expect((await fixtureLogin(page.request, "/api/auth/login", {
    headers: { Origin: origin }, data: { email: "planner@example.invalid", password: "fixture-password-123" },
  })).status()).toBe(200);
  await page.goto("/Management/blog/new");
  const editor = page.getByRole("textbox", { name: "本文", exact: true });
  const blocks = page.getByRole("combobox", { name: "段落・見出し" });
  await editor.evaluate(body => {
    body.innerHTML = "<h1>大見出し</h1><h2><strong>小見出し</strong></h2><p>通常の段落</p>";
    body.dispatchEvent(new Event("input", { bubbles: true }));
  });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await showEditor(editor);
    for (const [tag, value] of [["h1", "h1"], ["h2 strong", "h2"], ["p", "p"]]) {
      await editor.locator(tag).click();
      await expect(blocks).toHaveValue(value);
    }
  }
  await blocks.selectOption("h3");
  await expect(editor.locator("h3")).toHaveText("通常の段落");
  await expect(blocks).toHaveValue("h3");
  await editor.locator("h1").click();
  await expect(blocks).toHaveValue("h1");
  await editor.locator("h3").click();
  await expect(blocks).toHaveValue("h3");
});

test("RGB colors and legacy browser formatting remain visible after an article update", async ({ page }) => {
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  expect((await fixtureLogin(page.request, "/api/auth/login", {
    headers: { Origin: origin }, data: { email: "planner@example.invalid", password: "fixture-password-123" },
  })).status()).toBe(200);
  await page.goto("/Management/blog/edit/post");
  const originalBody = await page.getByRole("textbox", { name: "本文", exact: true }).innerHTML();
  try {
    const metadata = await page.locator("[data-blog-editor]").evaluate(form => ({
      updatedAt: (form as HTMLElement).dataset.updatedAt,
      workflowRevision: Number((form as HTMLElement).dataset.workflowRevision),
    }));
    const saved = await page.request.patch("/api/member/blog/articles/post", {
      headers: { Origin: origin }, data: {
        ...metadata, action: "save",
        body: '<p><span style="color:rgb(136, 68, 34);font-size:120%">RGBの文字</span></p><p><font color="#16a085" size="5">旧形式の文字</font></p>',
      },
    });
    expect(saved.status(), await saved.text()).toBe(200);
    await page.reload();
    const editor = page.getByRole("textbox", { name: "本文", exact: true });
    expect((await textStyle(editor, "RGBの文字")).color).toBe("rgb(136, 68, 34)");
    expect((await textStyle(editor, "旧形式の文字")).color).toBe("rgb(22, 160, 133)");
    await page.goto("/posts/test-post");
    expect((await textStyle(page.locator(".post-body"), "RGBの文字")).color).toBe("rgb(136, 68, 34)");
    expect((await textStyle(page.locator(".post-body"), "旧形式の文字")).color).toBe("rgb(22, 160, 133)");
  } finally {
    await restoreArticle(page, originalBody);
  }
});

test("the toolbar shows caret colors and sizes and applies picker input immediately", async ({ page }) => {
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  expect((await fixtureLogin(page.request, "/api/auth/login", {
    headers: { Origin: origin }, data: { email: "planner@example.invalid", password: "fixture-password-123" },
  })).status()).toBe(200);
  await page.goto("/Management/blog/new");
  const editor = page.getByRole("textbox", { name: "本文", exact: true });
  const tools = page.getByRole("group", { name: "本文の編集ツール" });
  const color = tools.getByLabel("文字色を選ぶ", { exact: true });
  const preset = tools.getByRole("combobox", { name: "登録済みの文字色" });
  const size = tools.getByRole("combobox", { name: "文字サイズ", exact: true });
  const value = tools.locator("[data-rich-color-value]");
  await editor.evaluate(body => {
    body.innerHTML = '<p><span style="color:#884422;font-size:120%"><strong>茶色の文字</strong></span> 標準の文字</p><p><span style="color:#16a085;font-size:24px">緑の文字</span></p>';
    body.dispatchEvent(new Event("input", { bubbles: true }));
  });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await showEditor(editor);
    await editor.locator("strong").click();
    await expect(color).toHaveValue("#884422");
    await expect(value).toHaveText("#884422");
    await expect(preset).toHaveValue("#884422");
    await expect(size).toHaveValue("120%");
    await expect(tools.locator(".blog-color-swatch")).toHaveCSS("background-color", "rgb(136, 68, 34)");
    expect(await size.evaluate(el => getComputedStyle(el).color)).not.toBe("rgba(0, 0, 0, 0)");
    await editor.getByText("緑の文字", { exact: true }).click();
    await expect(color).toHaveValue("#16a085");
    await expect(value).toHaveText("#16a085");
    await expect(preset.locator("option:checked")).toHaveText("#16a085");
    await expect(size).toHaveValue("24px");
    await tools.screenshot({ path: test.info().outputPath(`toolbar-${width}.png`) });
    await selectText(editor, "標準の文字");
    await editor.press("ArrowLeft");
    await expect(color).toHaveValue("#000000");
    await expect(size).toHaveValue(width > 780 ? "20px" : "14px");
  }
  await selectText(editor, "緑の文字");
  await color.evaluate(input => {
    (input as HTMLInputElement).value = "#2277aa";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect((await textStyle(editor, "緑の文字")).color).toBe("rgb(34, 119, 170)");
  await expect(value).toHaveText("#2277aa");
  await selectText(editor, "緑の文字");
  await size.selectOption("120%");
  await expect(size).toHaveValue("120%");
  await editor.getByText("緑の文字", { exact: true }).click();
  await expect(size).toHaveValue("120%");
  await expect(color).toHaveValue("#2277aa");
  expect((await textStyle(editor, "緑の文字")).color).toBe("rgb(34, 119, 170)");
  await editor.press("ControlOrMeta+a");
  await expect(value).toHaveText("混在");
  await expect(size).toHaveValue("");
});

test("selecting all body text and changing only its color persists through save and public display", async ({ page }) => {
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  expect((await fixtureLogin(page.request, "/api/auth/login", {
    headers: { Origin: origin }, data: { email: "planner@example.invalid", password: "fixture-password-123" },
  })).status()).toBe(200);
  await page.goto("/Management/blog/edit/post");
  const editor = page.getByRole("textbox", { name: "本文", exact: true });
  const originalBody = await editor.innerHTML();
  const text = "文章全体の文字色を変更します";
  try {
    await restoreArticle(page, `<p>${text}</p>`);
    await page.reload();
    for (const [color, computed] of [["#cc3366", "rgb(204, 51, 102)"], ["#2277aa", "rgb(34, 119, 170)"]]) {
      await editor.click();
      await editor.press("ControlOrMeta+a");
      await page.getByLabel("文字色を選ぶ", { exact: true }).fill(color);
      expect((await textStyle(editor, text)).color).toBe(computed);
      await expect(editor).toHaveText(text);
      const saving = page.waitForResponse(response => new URL(response.url()).pathname === "/api/member/blog/articles/post" && response.request().method() === "PATCH");
      await page.getByRole("button", { name: "公開内容を更新", exact: true }).click();
      const response = await saving;
      expect(response.status()).toBe(200);
      const payload = response.request().postDataJSON();
      expect(payload.body).toContain(`color: ${color}`);
      await expect(page).toHaveURL(/saved=1/);
      await page.reload();
      expect((await textStyle(editor, text)).color).toBe(computed);
      await page.goto("/posts/test-post");
      expect((await textStyle(page.locator(".post-body"), text)).color).toBe(computed);
      await page.goto("/Management/blog/edit/post");
      expect((await textStyle(editor, text)).color).toBe(computed);
    }
  } finally {
    await restoreArticle(page, originalBody);
  }
});

test("colors on entire blocks and emphasized text are serialized as the spans accepted by microCMS", async ({ page }) => {
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  expect((await fixtureLogin(page.request, "/api/auth/login", {
    headers: { Origin: origin }, data: { email: "planner@example.invalid", password: "fixture-password-123" },
  })).status()).toBe(200);
  await page.goto("/Management/blog/edit/post");
  const editor = page.getByRole("textbox", { name: "本文", exact: true });
  const originalBody = await editor.innerHTML();
  const cases = [
    ["色付きの見出し", "rgb(204, 51, 102)"],
    ["太字全体", "rgb(34, 119, 170)"],
    ["別の色の斜体", "rgb(22, 160, 133)"],
    ["色付きリンク", "rgb(136, 68, 34)"],
    ["リストの文字", "rgb(34, 119, 170)"],
  ];
  try {
    await editor.evaluate(body => {
      body.innerHTML = '<h1 style="color:#cc3366">色付きの見出し</h1><p style="color:#2277aa"><strong>太字全体</strong><em style="color:#16a085">別の色の斜体</em><a href="https://example.com" style="color:#884422">色付きリンク</a></p><ul style="color:#2277aa"><li>リストの文字</li></ul>';
      body.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const saving = page.waitForResponse(response => new URL(response.url()).pathname === "/api/member/blog/articles/post" && response.request().method() === "PATCH");
    await page.getByRole("button", { name: "公開内容を更新", exact: true }).click();
    const response = await saving;
    expect(response.status()).toBe(200);
    const payload = response.request().postDataJSON();
    const coloredTags = await page.evaluate(html => [...new DOMParser().parseFromString(html, "text/html").querySelectorAll<HTMLElement>("[style]")].filter(element => element.style.color).map(element => element.localName), payload.body);
    expect(coloredTags).toEqual(cases.map(() => "span"));
    const payloadPath = test.info().outputPath("cms-color-payload.html");
    await writeFile(payloadPath, payload.body);
    await test.info().attach("cms-color-payload", { path: payloadPath, contentType: "text/html" });
    await expect(page).toHaveURL(/saved=1/);
    await page.reload();
    for (const [text, color] of cases) expect((await textStyle(editor, text)).color).toBe(color);
    expect(Number((await textStyle(editor, "太字全体")).weight)).toBeGreaterThanOrEqual(700);
    expect((await textStyle(editor, "別の色の斜体")).italic).toBe("italic");
    await page.goto("/posts/test-post");
    for (const [text, color] of cases) expect((await textStyle(page.locator(".post-body"), text)).color).toBe(color);
  } finally {
    await restoreArticle(page, originalBody);
  }
});

test("editor headings and text use the same typography as the public article on desktop and phone", async ({ page }) => {
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  expect((await fixtureLogin(page.request, "/api/auth/login", {
    headers: { Origin: origin }, data: { email: "planner@example.invalid", password: "fixture-password-123" },
  })).status()).toBe(200);
  await page.goto("/Management/blog/edit/post");
  const editor = page.getByRole("textbox", { name: "本文", exact: true });
  const originalBody = await editor.innerHTML();
  const styles = (root: Locator) => root.evaluate(body => [...body.querySelectorAll("h1,h2,h3,h4,h5,p,li,strong,em,u,s,blockquote,pre,code")].map(element => {
    const css = getComputedStyle(element);
    return Object.fromEntries(["font-family", "font-size", "font-weight", "font-style", "line-height", "letter-spacing", "color", "text-decoration-line", "text-align", "margin-top", "margin-bottom"].map(property => [property, css.getPropertyValue(property)]));
  }));
  try {
    await restoreArticle(page, '<h1>見出し1</h1><h2>見出し2</h2><h3>見出し3</h3><h4>見出し4</h4><h5>見出し5</h5><p>段落の本文 <strong>太字</strong> <em>斜体</em> <u>下線</u> <s>取り消し線</s> <span style="color:#cc3366">文字色</span></p><ul><li>箇条書き</li></ul><ol><li>番号付き</li></ol><blockquote>引用の文章</blockquote><pre><code>const sample = 1;</code></pre>');
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/Management/blog/edit/post");
      const editing = await styles(editor);
      await showEditor(editor);
      if (test.info().project.name === "chromium") await editor.screenshot({ path: test.info().outputPath(`typography-${width}.png`) });
      await page.goto("/posts/test-post");
      expect(editing).toEqual(await styles(page.locator(".post-body")));
    }
  } finally {
    await restoreArticle(page, originalBody);
  }
});
