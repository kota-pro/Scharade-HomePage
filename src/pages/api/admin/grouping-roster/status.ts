import type { APIRoute } from "astro";
import { readActivities } from "../../../../lib/activities.ts";
import { isExecutive } from "../../../../lib/auth.ts";
import { json } from "../../../../lib/http.ts";
import { currentRosterExportStatus } from "../../../../lib/rosterExports.ts";

export const GET: APIRoute = ({ locals }) => {
  if (!isExecutive(locals.user))
    return json({ ok: false, message: "幹部以上の権限が必要です。" }, 403);
  return json({
    ok: true,
    export: currentRosterExportStatus(readActivities()),
  });
};
