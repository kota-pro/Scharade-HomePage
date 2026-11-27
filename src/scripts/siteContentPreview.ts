import { apiErrorMessage, readApiResponse } from "./apiResponse";

const sizes = { desktop: [1440, 900], mobile: [390, 844] } as const;
type PreviewSize = keyof typeof sizes;

export function siteContentPreview(key: string, snapshot: () => unknown) {
  const preview = document.querySelector<HTMLElement>("#site-content-preview")!;
  const stage = preview.querySelector<HTMLElement>("#site-preview-screen")!;
  const frame = preview.querySelector<HTMLIFrameElement>("iframe")!;
  const status = preview.querySelector<HTMLElement>("#site-content-preview-status")!;
  const retry = preview.querySelector<HTMLButtonElement>("[data-site-preview-retry]")!;
  const tabs = Array.from(preview.querySelectorAll<HTMLButtonElement>("[data-site-preview-size]"));
  const desktop = matchMedia("(min-width: 769px)");
  let size: PreviewSize = "desktop";
  let latest = 0;
  let timer: number | undefined;
  let active = false;
  let rendered = -1;
  let loaded: Document | null = null;
  let scrollPosition = { top: 0, left: 0 };

  function fit() {
    const [width, height] = sizes[size];
    const style = getComputedStyle(stage);
    const horizontal = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const vertical = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    const scale = Math.max(0, Math.min(1, (stage.clientWidth - horizontal) / width, (stage.clientHeight - vertical) / height));
    stage.style.setProperty("--site-preview-width", `${width}px`);
    stage.style.setProperty("--site-preview-height", `${height}px`);
    stage.style.setProperty("--site-preview-scale", String(scale));
  }

  function select(tab: HTMLButtonElement) {
    size = tab.dataset.sitePreviewSize === "mobile" ? "mobile" : "desktop";
    for (const item of tabs) {
      item.setAttribute("aria-selected", String(item === tab));
      item.tabIndex = item === tab ? 0 : -1;
    }
    stage.setAttribute("aria-labelledby", tab.id);
    fit();
  }

  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener("click", () => select(tab));
    tab.addEventListener("keydown", event => {
      let next: HTMLButtonElement;
      switch (event.key) {
        case "ArrowLeft": next = tabs[(index + tabs.length - 1) % tabs.length]; break;
        case "ArrowRight": next = tabs[(index + 1) % tabs.length]; break;
        case "Home": next = tabs[0]; break;
        case "End": next = tabs[tabs.length - 1]; break;
        default: return;
      }
      event.preventDefault();
      select(next);
      next.focus();
    });
  }
  new ResizeObserver(fit).observe(stage);

  frame.addEventListener("load", () => {
    if (!frame.hasAttribute("srcdoc")) return;
    const doc = frame.contentDocument;
    if (!doc) return;
    loaded = doc;
    frame.contentWindow?.scrollTo({ ...scrollPosition, behavior: "instant" });
    doc.addEventListener("click", event => {
      if ((event.target as Element | null)?.closest?.("a[href]")) event.preventDefault();
    });
    doc.addEventListener("auxclick", event => {
      if ((event.target as Element | null)?.closest?.("a[href]")) event.preventDefault();
    });
  });

  async function update() {
    if (!desktop.matches || active || rendered === latest) return;
    const version = latest;
    active = true;
    retry.hidden = true;
    const fallback = "プレビューを表示できませんでした。";
    try {
      const response = await fetch(`/api/admin/content/${encodeURIComponent(key)}/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(snapshot()),
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok || response.redirected || !response.headers.get("content-type")?.includes("text/html")) {
        const result = await readApiResponse(response, fallback);
        throw new Error(result.message || fallback);
      }
      const html = await response.text();
      if (version !== latest || !desktop.matches) return;
      if (loaded && loaded === frame.contentDocument && frame.contentWindow) {
        scrollPosition = { top: frame.contentWindow.scrollY, left: frame.contentWindow.scrollX };
      }
      frame.srcdoc = html;
      rendered = version;
      status.textContent = "";
    } catch (error) {
      if (version !== latest || !desktop.matches) return;
      status.textContent = apiErrorMessage(error, fallback);
      retry.hidden = false;
    } finally {
      active = false;
      if (version !== latest && timer === undefined) void update();
    }
  }

  function schedule() {
    latest++;
    window.clearTimeout(timer);
    timer = undefined;
    if (!desktop.matches) return;
    timer = window.setTimeout(() => {
      timer = undefined;
      void update();
    }, 350);
  }

  retry.addEventListener("click", () => void update());
  desktop.addEventListener("change", () => {
    fit();
    if (desktop.matches) void update();
  });
  return schedule;
}
