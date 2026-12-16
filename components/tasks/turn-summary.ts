import type { AgentMessage, ToolCallContent, ToolResultMessage } from "@/lib/types";
import { extractTurnWrittenFiles } from "@/lib/turn-written-files";
import { executionDetails } from "./execution";

// Only a complete Node test-runner footer from a matching command is evidence.
// Keep attempts separate: a retry may run the same tests again.
function testReport(block: ToolCallContent, result?: ToolResultMessage) {
  const command = block.input?.command;
  if (block.toolName !== "bash" || !result || (result.toolName && result.toolName !== "bash")
    || typeof command !== "string" || !/^(?:node --test|npm (?:run )?test)(?: [\w./*:@=-]+)*$/.test(command.trim())) return [];
  const text = result.content?.filter(part => part.type === "text").map(part => part.text).join("\n") ?? "";
  const footer = text.slice(-2048).replace(/\r/g, "").trimEnd().match(
    /(?:^|\n)# tests (\d+)\n# suites \d+\n# pass (\d+)\n# fail (\d+)\n# cancelled (\d+)\n# skipped (\d+)\n# todo (\d+)\n# duration_ms [\d.]+(?:\n+Command exited with code \d+)?$/,
  );
  if (!footer) return [];
  const [total, passed, failed, cancelled, skipped, todo] = footer.slice(1).map(Number);
  if (!Number.isSafeInteger(total) || passed + failed + cancelled + skipped + todo !== total) return [];
  return [{ id: block.toolCallId, total, passed, failed, skipped: skipped + todo, cancelled, error: Boolean(result.isError) }];
}

/** Only summarize a settled, fully loaded turn. Neither a partial tool update nor
 * a filename in prose proves that a file was written. */
export function summarizeTurn(messages: readonly AgentMessage[], anchors: readonly boolean[], entryIds: readonly string[], cwd: string) {
  const first = anchors.lastIndexOf(true);
  if (first < 0 || first >= messages.length || !entryIds[first]) return null;
  let last = messages.length - 1;
  while (last > first && messages[last].role === "custom") last--;
  const final = messages[last];
  if (final.role !== "assistant" || !entryIds[last]) return null;
  const reason = final.stopReason;
  if (reason !== "stop" && reason !== "error" && reason !== "aborted" && reason !== "length") return null;

  const { executed, operations, blocks, results } = executionDetails(messages, anchors, null);
  if (!operations.length) return null;
  const reports = blocks.flatMap(block => testReport(block, results.get(block.toolCallId)));
  let cost: number | null = 0;
  for (let i = first + 1; i <= last; i++) {
    const message = messages[i];
    if (message.role !== "assistant") continue;
    const amount = message.usage?.cost?.total;
    // Zero can also mean that this model has no pricing metadata.
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) cost = null;
    else if (cost !== null) cost += amount;
  }
  // A live optimistic user bubble has the browser's clock. Require stored entries
  // and never approximate a missing duration with time since the page loaded.
  const start = messages[first].timestamp;
  const elapsed = messages[first].role === "user" && start != null && final.timestamp != null
    && final.durationMs != null && final.durationMs >= 0 && final.timestamp >= start
    ? final.timestamp + final.durationMs - start : null;
  return {
    id: entryIds[last], reason, executed, reports,
    failed: operations.filter(op => op.state === "failed").length,
    missing: operations.length - executed,
    elapsed: elapsed !== null && Number.isFinite(elapsed) ? elapsed : null,
    cost: Number.isFinite(cost) ? cost : null,
    paths: extractTurnWrittenFiles(blocks, results, cwd).map(file => file.filePath),
  };
}

/** Partition the loaded branch at the same anchors as the transcript. A live
 * or tool-free tail must never make the overview fall back to an older turn. */
export function summarizeTurns(messages: readonly AgentMessage[], anchors: readonly boolean[], entryIds: readonly string[], cwd: string, tailBusy: boolean) {
  const byAnchor = new Map<number, NonNullable<ReturnType<typeof summarizeTurn>>>();
  let start = -1;
  for (let end = 0; end <= messages.length; end++) {
    if (end < messages.length && !anchors[end]) continue;
    if (start >= 0 && (end < messages.length || !tailBusy)) {
      const summary = summarizeTurn(messages.slice(start, end), anchors.slice(start, end), entryIds.slice(start, end), cwd);
      if (summary) byAnchor.set(start, summary);
    }
    if (end < messages.length) start = end;
  }
  return { byAnchor, latest: byAnchor.get(start) ?? null };
}

/** Start after the current file, wrapping around. A single unchecked file
 * remains reachable from the summary, but never navigates back to itself. */
export function nextUnseen(paths: readonly string[], seen: ReadonlySet<string>, current?: string) {
  const index = current === undefined ? -1 : paths.indexOf(current);
  for (let step = 1; step <= paths.length; step++) {
    const path = paths[(index + step) % paths.length];
    if (path !== current && !seen.has(path)) return path;
  }
  return undefined;
}
