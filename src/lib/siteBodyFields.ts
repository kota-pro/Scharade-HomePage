export type SiteBodyMode = "block" | "inline";

const fields: Record<string, Record<string, SiteBodyMode>> = {
  home: { "activities.text": "inline", commission: "inline", "steps.text": "block" },
  about: { introduction: "block", contactText: "inline", "annual.text": "block", "equipment.text": "block", "faqs.answer": "block" },
  gallery: { introduction: "block" },
  portfolio: { introduction: "block" },
  contact: { introduction: "block" },
  disclaimer: { "sections.text": "block", "sections.subsections.text": "block" },
  membershipRules: { "sections.text": "block", "sections.subsections.text": "block" },
};

export function siteBodyMode(page: string, path: string) {
  const pageFields = Object.hasOwn(fields, page) ? fields[page] : undefined;
  return pageFields && Object.hasOwn(pageFields, path) ? pageFields[path] : undefined;
}
