// Anchor events from a tx's log lines. Only "Program data:" lines emitted while OUR program is the one executing count
// (an invoke stack tracks CPIs), so another program cannot fake a Pasaje event by logging the same bytes.
// Each event gets its index inside the tx: (signature, index) is the idempotency key.
import { decodeEvent } from "../../api/src/program-contract.mjs";

const INVOKE = /^Program (\w+) invoke \[\d+\]$/;
const DONE = /^Program (\w+) (?:success|failed.*)$/;

export function parseProgramLogs(logs, programId) {
  const pid = String(programId);
  const stack = [];
  const events = [];
  let index = 0;
  for (const line of logs ?? []) {
    let m;
    if ((m = line.match(INVOKE))) { stack.push(m[1]); continue; }
    if ((m = line.match(DONE))) { if (stack[stack.length - 1] === m[1]) stack.pop(); continue; }
    if (line.startsWith("Program data: ") && stack[stack.length - 1] === pid) {
      const ev = decodeEvent(line.slice("Program data: ".length).trim());
      if (ev) events.push({ index: index++, ...ev });
    }
  }
  return events;
}
