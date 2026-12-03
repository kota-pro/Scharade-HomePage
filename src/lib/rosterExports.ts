import crypto from "node:crypto";
import { readActivities } from "./activities.ts";
import { genderLabels, gradeLabels } from "./activityTypes.ts";
import {
  clubFormsConfigured,
  googleUrl,
  postClubForms,
} from "./clubFormsGoogle.ts";
import { writeData, withStoreLock } from "./store.ts";
import type { RosterExport, TermRosterSource } from "./clubFormsTypes.ts";

export function latestRosterExports(exports: RosterExport[]) {
  const seen = new Set<string>();
  return exports
    .filter((job) => job.status !== "cancelled")
    .reverse()
    .filter((job) => {
      const period = `${job.term.year}-${job.term.season}`;
      if (seen.has(period)) return false;
      seen.add(period);
      return true;
    });
}

export function sameRosterExportSource(
  a: TermRosterSource,
  b: TermRosterSource,
) {
  return (
    a.year === b.year &&
    a.season === b.season &&
    (["admission", "continuation"] as const).every(
      (kind) =>
        a[kind].spreadsheetId === b[kind].spreadsheetId &&
        a[kind].sheetId === b[kind].sheetId,
    )
  );
}

export function publishedRosterUrl(job: RosterExport) {
  const url = job.spreadsheetUrl;
  if (job.status !== "done" || !url || !googleUrl(url, "sheet")) return;
  const target = new URL(url);
  if (!/^#gid=\d+$/.test(target.hash)) return;
  const id = target.pathname.split("/")[3];
  if (
    id !== job.term.admission.spreadsheetId &&
    id !== job.term.continuation.spreadsheetId
  )
    return url;
}

export function currentRosterExportStatus(
  data: ReturnType<typeof readActivities>,
) {
  const term = data.roster?.term;
  const job =
    term &&
    latestRosterExports(data.rosterExports ?? []).find((item) =>
      sameRosterExportSource(term, item.term),
    );
  if (!job) return null;
  const url = publishedRosterUrl(job);
  const configured = clubFormsConfigured();
  const state = url
    ? "saved"
    : !configured
      ? "unconfigured"
      : job.status === "done"
        ? "outdated"
        : job.status === "error"
          ? "failed"
          : job.status === "processing"
            ? "processing"
            : job.error
              ? "retrying"
              : "queued";
  const fallback = Date.parse(data.roster?.fetchedAt ?? "");
  return {
    id: job.id,
    year: job.term.year,
    season: job.term.season,
    state,
    url,
    error: state === "failed" || state === "retrying" ? job.error : undefined,
    queuedAt:
      job.queuedAt ?? (Number.isFinite(fallback) ? fallback : undefined),
    nextAttemptAt: state === "retrying" ? job.nextAttemptAt : undefined,
    completedAt: job.completedAt,
    attempts: job.attempts,
    checkedAt: Date.now(),
  };
}

export async function drainRosterExports(limit = 2, shouldStop = () => false) {
  let attempted = 0,
    completed = 0;
  if (!clubFormsConfigured()) return { attempted, completed };
  for (let n = 0; n < limit && !shouldStop(); n++) {
    const job = await withStoreLock("member-activities", () => {
      const data = readActivities(),
        now = Date.now();
      const next = data.rosterExports?.find(
        (job) =>
          (job.status === "pending" && job.nextAttemptAt <= now) ||
          (job.status === "processing" && (job.leaseUntil ?? 0) < now),
      );
      if (!next) return null;
      next.status = "processing";
      next.attempts++;
      next.leaseToken = crypto.randomUUID();
      next.leaseUntil = now + 90_000;
      writeData("member-activities.json", data);
      return structuredClone(next);
    });
    if (!job) break;
    attempted++;
    let spreadsheetUrl = "",
      error = "";
    try {
      const map = (row: (typeof job.records)[number]) => [
        row.key,
        row.name,
        row.university,
        row.grade ? gradeLabels[row.grade] : "要確認",
        row.gender ? genderLabels[row.gender] : "要確認",
        row.lineName ?? "",
        row.active
          ? "在籍"
          : row.identityUncertain || row.membershipUncertain
            ? "要確認"
            : row.departureReason === "declined"
              ? "継続しない"
              : "退会",
        row.needsReview?.join(" / ") ?? "",
        row.provenance
          ?.map(
            (source) =>
              `${source.kind === "admission" ? "入会" : "継続"} ${source.submittedAt}`,
          )
          .join(" / ") ?? "旧名簿",
        row.withdrawnAt ?? "",
      ];
      const result = await postClubForms({
        action: "roster.export.confirmed",
        id: job.id,
        term: job.term,
        revision: job.revision,
        active: job.records
          .filter(
            (row) =>
              row.active && !row.identityUncertain && !row.membershipUncertain,
          )
          .map(map),
        retired: job.retiredRecords.map(map),
        review: job.records.filter((row) => row.needsReview?.length).map(map),
      });
      const published = publishedRosterUrl({
        ...job,
        status: "done",
        spreadsheetUrl: result.spreadsheetUrl,
      });
      if (!published)
        throw new Error(
          "統合名簿の「在籍者」タブを確認できませんでした。Google連携の設定を確認してください。",
        );
      spreadsheetUrl = published;
    } catch (failure) {
      error =
        failure instanceof Error
          ? failure.message.slice(0, 300)
          : "統合名簿の更新を再試行してください。";
    }
    await withStoreLock("member-activities", () => {
      const data = readActivities(),
        current = data.rosterExports?.find((item) => item.id === job.id);
      if (
        !current ||
        current.leaseToken !== job.leaseToken ||
        current.status === "cancelled"
      )
        return;
      delete current.leaseToken;
      delete current.leaseUntil;
      if (spreadsheetUrl) {
        current.status = "done";
        current.spreadsheetUrl = spreadsheetUrl;
        current.completedAt = Date.now();
        delete current.error;
        completed++;
        if (
          data.roster?.term &&
          sameRosterExportSource(data.roster.term, job.term) &&
          latestRosterExports(data.rosterExports ?? []).some(
            (latest) => latest.id === job.id,
          )
        )
          data.roster.mergedSpreadsheetUrl = spreadsheetUrl;
      } else {
        current.status = current.attempts >= 8 ? "error" : "pending";
        current.error = error;
        current.nextAttemptAt =
          Date.now() +
          Math.min(3600_000, 30_000 * 2 ** Math.min(7, current.attempts - 1));
      }
      writeData("member-activities.json", data);
    });
  }
  return { attempted, completed };
}
