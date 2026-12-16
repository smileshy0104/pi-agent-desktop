"use client";

import { useImperativeHandle, useState, type Ref } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/hooks/useI18n";
import { formatStepSeconds } from "@/lib/tool-step-groups";
import { getRelativeFilePath } from "@/lib/file-paths";
import { nextUnseen, type summarizeTurn } from "./turn-summary";

export interface ReviewTarget {
  openDiff: (path: string) => void;
  slot: HTMLElement | null;
  activePath?: string;
}

interface Props {
  summary: NonNullable<ReturnType<typeof summarizeTurn>>;
  review: ReviewTarget;
  openRef?: Ref<(path: string) => void>;
  reviewing: boolean;
  onReview: () => void;
  cwd: string;
}

/** Mounted once per final entry. The viewer can switch tabs without losing checks. */
export function TurnSummary({ summary, review, cwd, openRef, reviewing, onReview }: Props) {
  const { t } = useI18n();
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const { paths, elapsed, cost, reports } = summary;
  const latest = reports.at(-1);
  const issue = summary.reason === "error" || summary.failed > 0 || reports.some(report => report.error || report.failed || report.cancelled);
  const tone = issue ? "error" : summary.reason !== "stop" || summary.missing ? "warning" : "complete";
  const active = review.activePath;
  const next = nextUnseen(paths, seen, active);
  const remaining = nextUnseen(paths, seen);
  const progress = t("review.progress", { count: seen.size, total: paths.length });
  const unknown = t("i18n.unknown");
  function open(path: string) {
    onReview();
    review.openDiff(path);
  }
  useImperativeHandle(openRef, () => open);
  function toggle(path: string) {
    setSeen(previous => {
      const updated = new Set(previous);
      if (updated.has(path)) updated.delete(path);
      else updated.add(path);
      return updated;
    });
  }
  return (
    <section className="turn-summary" aria-label={t("review.title")}>
      <div className="turn-summary-heading">
        <strong>{t("review.title")}</strong>
        <span data-tone={tone}>{t(summary.reason !== "stop" ? `review.${summary.reason}` : tone === "complete" ? "review.finished" : "review.check")}</span>
        {summary.missing > 0 && <span>{t("review.missing", { count: summary.missing })}</span>}
      </div>
      <dl>
        <div><dt>{t("execution.files")}</dt><dd>{paths.length}</dd></div>
        <div><dt>{t("review.latestTests")}</dt><dd className={latest?.failed || latest?.error ? "has-failures" : undefined}>
          {latest ? `${latest.passed} / ${latest.total}` : t("review.noReport")}
        </dd></div>
        <div><dt>{t("tasks.calendar.duration")}</dt><dd>{elapsed == null ? unknown : elapsed < 1000 ? `${elapsed} ms` : formatStepSeconds(Math.round(elapsed / 1000))}</dd></div>
        <div><dt>{t("review.modelCost")}</dt><dd>{cost == null ? unknown : cost < 0.01 ? "<$0.01" : `$${cost.toFixed(2)}`}</dd></div>
      </dl>
      <div className="turn-summary-tools">
        <span>{t("session.toolCalls")} · {summary.executed}</span>
        <span className={summary.failed ? "has-failures" : undefined}>{t("review.failures")} · {summary.failed}</span>
      </div>
      {latest && (
        <details className="turn-test-reports">
          <summary>{t("review.reports", { count: reports.length })}</summary>
          {reports.map((report, i) => (
            <p key={report.id}>Node #{i + 1} · {t("review.reportCounts", { passed: report.passed, failed: report.failed, skipped: report.skipped, cancelled: report.cancelled })}
              {report.error && <strong> · {t("review.commandError")}</strong>}
            </p>
          ))}
        </details>
      )}
      {paths.length > 0 && (
        <div className="turn-review-actions">
          <span>{progress}</span>
          <button className="native-button native-button-primary" type="button" onClick={() => open(remaining ?? paths[0])}>
            {t(!remaining ? "review.revisit" : seen.size ? "review.continue" : "review.start")}
          </button>
        </div>
      )}
      {reviewing && review.slot && active && paths.includes(active) && createPortal(
        <div className="turn-review-bar">
          <strong dir="auto" title={active}>{getRelativeFilePath(active, cwd)}</strong>
          <p>{t("review.workspaceHint")}</p>
          <div className="turn-review-actions">
            <span role="status">{progress}</span>
            <button type="button" className="native-button" aria-pressed={seen.has(active)} onClick={() => toggle(active)}>
              {t(seen.has(active) ? "review.unmark" : "review.mark")}
            </button>
            {next && <button type="button" className="native-button" onClick={() => open(next)}>{t("review.next")}</button>}
          </div>
        </div>, review.slot,
      )}
    </section>
  );
}
