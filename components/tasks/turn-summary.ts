import type { AgentMessage, ToolResultMessage } from "@/lib/types";
import { extractTurnWrittenFiles } from "@/lib/turn-written-files";
import { executionDetails } from "./execution";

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

  const { executed, operations } = executionDetails(messages, anchors, null);
  if (!operations.length) return null;
  const results = new Map<string, ToolResultMessage>();
  const blocks = [];
  let cost: number | null = 0;
  for (let i = first + 1; i <= last; i++) {
    const message = messages[i];
    if (message.role === "toolResult") results.set(message.toolCallId, message);
    if (message.role !== "assistant") continue;
    for (const block of message.content ?? []) {
      if (block.type === "toolCall" && block.toolCallId) blocks.push(block);
    }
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
    id: entryIds[last], reason, executed,
    failed: operations.filter(op => op.state === "failed").length,
    missing: operations.length - executed,
    elapsed: elapsed !== null && Number.isFinite(elapsed) ? elapsed : null,
    cost: Number.isFinite(cost) ? cost : null,
    paths: extractTurnWrittenFiles(blocks, results, cwd).map(file => file.filePath),
  };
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
