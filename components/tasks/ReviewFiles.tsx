"use client";

import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useFileContextMenu } from "@/hooks/useFileContextMenu";
import type { GitFileDiffResponse } from "@/lib/git-types";
import { useI18n } from "@/hooks/useI18n";
import { getFileName, getRelativeFilePath } from "@/lib/file-paths";
import type { WrittenFile } from "@/lib/turn-written-files";
import { getFileIcon } from "../FileIcons";
import { DiffView, loadGitDiff } from "../FileViewer";
import { ChangeTotals } from "../TurnWrittenFiles";
import type { ReviewTarget } from "./TurnSummary";

// Defer Git work for offscreen cards. Keep loaded patches while scrolling back.
const ReviewPatch = memo(function ReviewPatch({ cwd, path }: { cwd: string; path: string }) {
  const { t } = useI18n();
  const container = useRef<HTMLDivElement>(null);
  const [diff, setDiff] = useState<GitFileDiffResponse | null>();
  useEffect(() => {
    const controller = new AbortController();
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || controller.signal.aborted) return;
      observer.disconnect();
      void loadGitDiff(cwd, path, controller.signal).then(result => {
        if (!controller.signal.aborted) setDiff(result);
      }).catch(() => {
        if (!controller.signal.aborted) setDiff(null);
      });
    }, { root: container.current!.closest(".review-scroll"), rootMargin: "240px" });
    observer.observe(container.current!);
    return () => {
      observer.disconnect();
      controller.abort();
    };
  }, [cwd, path]);
  return (
    <div ref={container} className="review-patch">
      {diff?.status === "deleted" && <p>{t("chat.writtenFileMissing")}</p>}
      {diff?.patch ? <DiffView patch={diff.patch} /> : <p>{t(diff === undefined ? "tasks.loading" : "review.noDiff")}</p>}
    </div>
  );
});

interface Props {
  files: WrittenFile[];
  cwd: string;
  review: ReviewTarget;
  seen: ReadonlySet<string>;
  progress: string;
  active: string;
  next?: string;
  onNext: (path: string) => void;
  onToggle: (path: string) => void;
}

export default function ReviewFiles({ files, cwd, review, seen, progress, active, next, onNext, onToggle }: Props) {
  const { t } = useI18n();
  const showFileMenu = useFileContextMenu(review.openDiff);
  const current = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const card = current.current;
    if (!card || card.contains(document.activeElement)) return;
    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: "start", inline: "nearest" });
  }, [active]);
  return (
    <section className="turn-review-bar" aria-label={t("review.title")}>
      <header>
        <strong role="status">{progress}</strong>
        <ChangeTotals files={files} />
        <p>{t("review.workspaceHint")} {t("execution.lineHint")}</p>
      </header>
      <div className="review-scroll">
        {files.map(file => {
          const path = file.filePath;
          const label = getRelativeFilePath(path, cwd);
          return (
            <article key={path} ref={active === path ? current : null} tabIndex={-1} aria-label={label}>
              <header>
                <button type="button" className="review-path" title={t("review.openFile")}
                  onClick={() => review.openDiff(path)} onContextMenu={event => showFileMenu(event, { filePath: path })}>
                  {getFileIcon(getFileName(path), 15)}<span dir="auto">{label}</span>
                </button>
                <ChangeTotals files={[file]} />
                <button type="button" className="native-button" aria-pressed={seen.has(path)} onClick={() => onToggle(path)}>
                  {t(seen.has(path) ? "review.unmark" : "review.mark")}
                </button>
              </header>
              <ReviewPatch key={review.refreshKey} cwd={cwd} path={path} />
            </article>
          );
        })}
      </div>
      <footer className="turn-review-actions">
        <button type="button" className="native-button" onClick={review.onOverview}>{t("review.back")}</button>
        {next && <button type="button" className="native-button native-button-primary" onClick={() => onNext(next)}>{t("review.next")}</button>}
        {seen.size === files.length && <button type="button" className="native-button native-button-primary" onClick={review.onOverview}>{t("review.finish")}</button>}
      </footer>
    </section>
  );
}
