import type { currentRosterExportStatus } from "../lib/rosterExports";

type SaveStatus = NonNullable<ReturnType<typeof currentRosterExportStatus>>;
const labels: Record<SaveStatus["state"], string> = {
  queued: "Googleへの保存待ちです",
  processing: "Googleに書き込んでいます",
  retrying: "前回の書き込みでエラーが発生しました。自動で再試行します",
  saved: "Googleに保存済み",
  failed: "Googleへの保存を完了できませんでした",
  outdated: "保存先の更新が必要です",
  unconfigured: "Google連携の設定が必要です",
};
const isWaiting = (state: SaveStatus["state"]) =>
  state === "queued" || state === "processing" || state === "retrying";
function duration(seconds: number) {
  return seconds < 60
    ? `${seconds}秒`
    : `${Math.floor(seconds / 60)}分${seconds % 60}秒`;
}

const panel = document.querySelector<HTMLElement>("[data-roster-save]");
if (panel?.dataset.initialState) {
  const parts = {
    period: panel.querySelector<HTMLElement>("[data-save-period]")!,
    retryId: panel.querySelector<HTMLInputElement>(
      '[data-save-retry] [name="exportId"]',
    )!,
    label: panel.querySelector<HTMLElement>("[data-save-state]")!,
    progress: panel.querySelector<HTMLProgressElement>("[data-save-progress]")!,
    time: panel.querySelector<HTMLElement>("[data-save-time]")!,
    detail: panel.querySelector<HTMLElement>("[data-save-detail]")!,
    network: panel.querySelector<HTMLElement>("[data-save-network]")!,
    link: panel.querySelector<HTMLAnchorElement>("[data-save-link]")!,
    retry: panel.querySelector<HTMLFormElement>("[data-save-retry]")!,
  };
  let status: SaveStatus = JSON.parse(panel.dataset.initialState);
  let receivedAt = Date.now();
  function renderTime() {
    const now = status.checkedAt + Date.now() - receivedAt;
    const elapsed =
      status.queuedAt &&
      duration(Math.max(0, Math.floor((now - status.queuedAt) / 1000)));
    const next =
      status.nextAttemptAt &&
      duration(Math.max(0, Math.ceil((status.nextAttemptAt - now) / 1000)));
    parts.time.textContent = [
      isWaiting(status.state) && elapsed ? `待機・処理時間 ${elapsed}` : "",
      next ? `次の再試行まで約 ${next}` : "",
      status.state === "processing" ? `${status.attempts}回目の保存` : "",
      status.state === "saved" && status.completedAt
        ? `保存完了 ${new Intl.DateTimeFormat("ja-JP", {
            timeZone: "Asia/Tokyo",
            dateStyle: "short",
            timeStyle: "medium",
          }).format(status.completedAt)}`
        : "",
    ]
      .filter(Boolean)
      .join(" · ");
    parts.time.hidden = !parts.time.textContent;
  }
  function render() {
    parts.period.textContent = `${status.year}年 ${status.season === "spring" ? "春" : "秋"}`;
    parts.retryId.value = status.id;
    if (parts.label.textContent !== labels[status.state])
      parts.label.textContent = labels[status.state];
    parts.progress.hidden = !isWaiting(status.state);
    parts.retry.hidden = !["retrying", "failed", "outdated"].includes(
      status.state,
    );
    parts.detail.textContent =
      status.error ??
      (status.state === "outdated"
        ? "Googleへの保存を再試行すると、現在の保存先を取得できます。"
        : "");
    parts.detail.hidden = !parts.detail.textContent;
    parts.link.hidden = !status.url;
    if (status.url) parts.link.href = status.url;
    else parts.link.removeAttribute("href");
    renderTime();
  }
  const timer = window.setInterval(renderTime, 1000);
  async function refresh() {
    try {
      const response = await fetch("/api/admin/grouping-roster/status", {
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error();
      const result = (await response.json()) as { export: SaveStatus | null };
      if (!result.export) {
        parts.label.textContent = "現在の保存記録はありません";
        parts.progress.hidden = true;
        parts.time.hidden = true;
        parts.detail.hidden = true;
        parts.retry.hidden = true;
        parts.link.hidden = true;
        parts.network.hidden = true;
        window.clearInterval(timer);
        return;
      }
      status = result.export;
      receivedAt = Date.now();
      parts.network.hidden = true;
      render();
    } catch {
      parts.network.hidden = false;
    }
    if (isWaiting(status.state)) window.setTimeout(refresh, 3000);
    else window.clearInterval(timer);
  }
  render();
  if (isWaiting(status.state)) void refresh();
  else window.clearInterval(timer);
}
