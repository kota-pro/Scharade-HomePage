import test from "node:test";
import assert from "node:assert/strict";
import { contentText, pageContentDefaults, validateContent } from "../src/lib/siteContent.ts";
import { siteBodyHtml } from "../src/lib/siteBody.ts";
import { escapeActivityText } from "../src/lib/activityPresentation.ts";
import type { SiteDefaults } from "../src/data/siteDefaults.ts";

test("the policy draft includes every article and the two final sections", () => {
  const { sections } = pageContentDefaults("membershipRules");
  assert.equal(sections.length, 9);
  const titles = sections.flatMap(section => section.subsections.map(subsection => subsection.title));
  assert.deepEqual(titles.map(title => Number(/^第(\d+)条/.exec(title)?.[1])), Array.from({ length: 27 }, (_, n) => n + 1));
  assert.match(sections.at(-2)!.text, /2026年12月1日/);
  assert.equal(sections.at(-1)!.title, "改正履歴");
});

test("legacy disclaimer headings and bodies survive conversion in the same order", () => {
  const input = { sections: [{ title: "プライバシー", text: "前文\n\n個人情報の利用\n\n一段落め\n\n二段落め\n\nコメントについて\n\nコメントの説明" }] };
  assert.deepEqual(validateContent("disclaimer", input), { sections: [{ title: "プライバシー", text: "前文", subsections: [
    { title: "個人情報の利用", text: "一段落め\n\n二段落め" }, { title: "コメントについて", text: "コメントの説明" },
  ] }] });
  assert.throws(() => validateContent("disclaimer", { sections: [{ ...input.sections[0], titleHtml: "<b>見出し</b>" }] }));
});

test("saved prose retains supported formatting and links, derives searchable text, and substitutes escaped shared information", () => {
  const draft = pageContentDefaults("home");
  draft.steps[0].textHtml = `<p><strong>会費 {{feeAnnual}} 円</strong> <a href="/Contact">Contact</a></p><ol><li>手順</li></ol><table><tr><td>確認</td></tr></table>`;
  draft.commissionHtml = `<div><strong>撮影依頼</strong></div><div><a href="/Contact">ご連絡ください</a></div>`;
  draft.activities[0].textHtml = `<span style="color:#333;font-size:18px">写真</span>`;
  const result = validateContent("home", draft) as SiteDefaults["home"];
  assert.equal(result.steps[0].text.split("\n")[0], "会費 {{feeAnnual}} 円 Contact");
  assert.equal(result.commissionHtml, "<strong>撮影依頼</strong><br />ご連絡ください");
  assert.match(result.activities[0].textHtml!, /color:#333;font-size:18px/);
  const common = pageContentDefaults("common");
  const rendered = siteBodyHtml(result.steps[0].textHtml!, "block", part => contentText(part, common, escapeActivityText));
  assert.match(rendered, /<strong>会費 8000 円<\/strong> <a href="\/Contact">Contact<\/a>/);
  assert.match(rendered, /<ol><li>手順<\/li><\/ol>/);
  assert.match(rendered, /<table><tr><td>確認<\/td><\/tr><\/table>/);
});
