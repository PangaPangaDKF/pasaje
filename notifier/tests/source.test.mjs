import test from "node:test";
import assert from "node:assert/strict";
import { pollOnce } from "../src/source.mjs";

function fakeConn(pages, txs) {
  const calls = [];
  return {
    calls,
    async getSignaturesForAddress(_pid, opts) { calls.push(opts.until ?? null); return pages.shift() ?? []; },
    async getTransaction(sig) { return txs[sig] ?? null; },
  };
}
const tx = (logs, err = null) => ({ slot: 1, meta: { err, logMessages: logs } });

test("poll backstop: first call sets the baseline (no history replay)", async () => {
  const conn = fakeConn([[{ signature: "old2" }, { signature: "old1" }]], {});
  const got = [], state = { until: null };
  assert.equal(await pollOnce(conn, "P", state, (l) => got.push(l)), 0);
  assert.equal(state.until, "old2");
  assert.deepEqual(got, []);
});

test("poll backstop: emits newer txs oldest-first, skips failed and missing, moves the baseline", async () => {
  const conn = fakeConn([[{ signature: "c" }, { signature: "b", err: { x: 1 } }, { signature: "a" }]], {
    a: tx(["Program log: a"]), c: tx(["Program log: c"]),
  });
  const got = [], state = { until: "base" };
  assert.equal(await pollOnce(conn, "P", state, (l) => got.push(l.signature)), 2);
  assert.deepEqual(got, ["a", "c"]);
  assert.equal(state.until, "c");
  assert.deepEqual(conn.calls, ["base"]);
});

test("poll backstop: nothing new keeps the baseline", async () => {
  const conn = fakeConn([[]], {});
  const state = { until: "c" };
  assert.equal(await pollOnce(conn, "P", state, () => assert.fail("no emit")), 0);
  assert.equal(state.until, "c");
});
