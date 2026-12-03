const completionPause = 200;

export function estimatedProgress(elapsed: number) {
  const duration = Math.max(0, elapsed);
  return Math.min(99, (100 * duration) / (duration + 4000));
}

export function setProgress(
  bar: HTMLProgressElement,
  percent: HTMLElement,
  value: number,
) {
  bar.value = value;
  const text = `${Math.floor(value)}%`;
  if (percent.textContent !== text) percent.textContent = text;
  const description = value === 100 ? "100% 完了" : `${text}（目安）`;
  if (bar.getAttribute("aria-valuetext") !== description)
    bar.setAttribute("aria-valuetext", description);
}

export function mountOperationProgress(
  container: HTMLElement,
  label: string,
  elapsed = 0,
) {
  const row = document.createElement("div");
  row.className = "operation-progress";
  const bar = document.createElement("progress");
  bar.max = 100;
  bar.setAttribute("aria-label", label);
  const percent = document.createElement("span");
  percent.setAttribute("aria-hidden", "true");
  row.append(bar, percent);
  container.append(row);
  const started = performance.now() - Math.max(0, elapsed);
  const update = () =>
    setProgress(bar, percent, estimatedProgress(performance.now() - started));
  update();
  const timer = window.setInterval(update, 200);
  return {
    finish() {
      window.clearInterval(timer);
      setProgress(bar, percent, 100);
    },
    remove() {
      window.clearInterval(timer);
      row.remove();
    },
  };
}

export const showProgressCompletion = () =>
  new Promise<void>((resolve) => window.setTimeout(resolve, completionPause));
