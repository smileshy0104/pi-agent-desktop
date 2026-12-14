import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { summarizeTurn, nextUnseen } = await jiti.import("./turn-summary.ts");
const user = { role: "user", timestamp: 1000 };
const call = (id, path, toolName = "edit") => ({ type: "toolCall", toolName, toolCallId: id, input: { path } });
const result = (toolCallId, isError = false) => ({ role: "toolResult", toolCallId, isError, content: [] });
const assistant = (...content) => ({ role: "assistant", content, usage: { cost: { total: 0.125 } } });
const final = { ...assistant({ type: "text", text: "Also see other.ts" }), stopReason: "stop", timestamp: 4000, durationMs: 200 };
const summarize = (messages, ids = messages.map((_, i) => String(i))) =>
  summarizeTurn(messages, messages.map(m => m.role === "user"), ids, "/work");

test("the last turn alone owns cost, time, results and distinct paths", () => {
  const summary = summarize([
    user, assistant(call("old", "old.ts")), result("old"), final,
    user, assistant(call("1", "a.ts"), call("2", "a.ts", "write"), call("3", "failed.ts"),
      call("4", "not-run.ts"), call("5", "read.ts", "read"), call("old", "missing.ts")),
    result("1"), result("2"), result("3", true), result("5"), final,
  ]);
  assert.deepEqual(summary, { id: "10", reason: "stop", paths: ["/work/a.ts"], elapsed: 3200,
    cost: 0.25, executed: 4, failed: 1, missing: 2 });
});

test("no card for streaming, unpersisted, partial or tool-free replies; no guessed timings or prices", () => {
  const turn = [user, assistant(call("a", "test.ts")), result("a"), final];
  assert.equal(summarize(turn.slice(1)), null);
  assert.equal(summarize(turn.slice(0, -1)), null);
  assert.equal(summarize(turn, ["user"]), null);
  assert.equal(summarize([user, final]), null);
  for (const reason of ["aborted", "length", "error"]) {
    const summary = summarize([...turn.slice(0,-1), { ...final, stopReason: reason, usage: undefined, durationMs: undefined }]);
    assert.equal(summary.reason, reason);
    assert.equal(summary.elapsed, null);
    assert.equal(summary.cost, null);
  }
  assert.equal(summarize([...turn.slice(0,-1), { ...final, usage: { cost: { total: 0 } } }]).cost, null);
});

test("review wraps in first-write order and skips checked files and the current file", () => {
  const paths = ["a", "b", "c"];
  assert.equal(nextUnseen(paths, new Set(["b"]), "a"), "c");
  assert.equal(nextUnseen(paths, new Set(), "c"), "a");
  assert.equal(nextUnseen(paths, new Set(["b", "c"]), "a"), undefined);
  assert.equal(nextUnseen(paths, new Set(paths)), undefined);
  assert.equal(nextUnseen(paths, new Set(["a"])), "b");
});
