const methods = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const backgroundPaths = new Set([
  "/api/auth/session",
  "/api/error-reports",
  "/api/photos/state",
  "/api/member/exhibition-text-preview",
]);
const readActions = new Set([
  "preview",
  "boards.preview",
  "roster.preview",
  "health",
]);

function isSiteWrite(input: RequestInfo | URL, init?: RequestInit) {
  const request = input instanceof Request ? input : undefined;
  const method = init?.method ?? request?.method ?? "GET";
  if (
    !methods.has(method.toUpperCase()) ||
    (init?.keepalive ?? request?.keepalive)
  )
    return false;
  let url: URL;
  try {
    url = new URL(request?.url ?? String(input), document.baseURI);
  } catch {
    return false;
  }
  const path = url.pathname.replace(/\/$/, "");
  if (
    url.origin !== location.origin ||
    !path.startsWith("/api/") ||
    backgroundPaths.has(path) ||
    /\/(?:presence|lease|preview)$/.test(path)
  )
    return false;
  const body = init?.body;
  if (typeof body !== "string" || !body.startsWith("{")) return true;
  const action = body
    .slice(0, 1000)
    .match(/^\{\s*"action"\s*:\s*"([\w.]+)"/)?.[1];
  return !action || !readActions.has(action);
}

export function setupSiteWriteProgress(begin: () => (ok: boolean) => void) {
  const original = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const response = original(input, init);
    if (isSiteWrite(input, init)) {
      const finish = begin();
      void response.then(
        (result) => finish(result.ok),
        () => finish(false),
      );
    }
    return response;
  };
}
