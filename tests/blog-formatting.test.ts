import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeArticleHtml } from "../src/lib/contentSecurity.ts";
import { renderBlogBody } from "../src/lib/blogBody.ts";

test("existing blog colors survive editing, repeated sanitization and public rendering", () => {
  const raw = '<p><span style="color:rgb(136, 68, 34);background-color:rgb(240, 230, 220);font-size:120%;font-weight:bold;font-style:italic;text-decoration-line:underline line-through">本文</span></p>';
  const safe = sanitizeArticleHtml(raw);
  assert.match(safe, /color:#884422/);
  assert.match(safe, /background-color:#f0e6dc/);
  assert.match(safe, /font-size:120%/);
  assert.match(safe, /font-weight:bold/);
  assert.match(safe, /font-style:italic/);
  assert.match(safe, /text-decoration:underline line-through/);
  assert.equal(sanitizeArticleHtml(safe), safe);
  assert.equal(renderBlogBody(raw), safe);
});

test("legacy browser font elements retain their color and size as safe spans", () => {
  const raw = '<p><font color="#884422" size="5" onclick="alert(1)"><b>本文</b></font></p>';
  const safe = sanitizeArticleHtml(raw);
  assert.match(safe, /<span style="color:#884422;font-size:24px"><b>本文<\/b><\/span>/);
  assert.equal(renderBlogBody(raw), safe);
  assert.doesNotMatch(safe, /<font|onclick/);
});

test("format preservation continues to reject executable and invalid CSS values", () => {
  const safe = sanitizeArticleHtml('<span style="color:rgb(999, 0, 0);background-color:url(https://example.invalid/x);font-size:expression(alert(1));position:fixed" onclick="alert(1)">本文</span><script>alert(1)</script>');
  assert.equal(safe, "<span>本文</span>");
});
