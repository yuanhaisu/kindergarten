import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { buildChromeArgs, waitForPageTarget } from "./cdp.mjs";

test("Linux Chrome launch uses container-compatible sandbox and shared-memory flags", () => {
  const args = buildChromeArgs({ port: 34567, profile: "/tmp/chosen-cdp-test", platform: "linux" });
  assert.ok(args.includes("--no-sandbox"));
  assert.ok(args.includes("--disable-dev-shm-usage"));
  assert.ok(args.includes("--remote-debugging-port=34567"));
  assert.ok(args.includes("--user-data-dir=/tmp/chosen-cdp-test"));
  assert.equal(args.at(-1), "about:blank");
});

test("non-Linux Chrome launch does not force the Linux sandbox workaround", () => {
  for (const platform of ["win32", "darwin"]) {
    const args = buildChromeArgs({ port: 34567, profile: "/tmp/chosen-cdp-test", platform });
    assert.ok(!args.includes("--no-sandbox"), platform);
    assert.ok(!args.includes("--disable-dev-shm-usage"), platform);
  }
});

test("DevTools wait retries transient endpoint failures until a page target appears", async () => {
  let calls = 0;
  const page = await waitForPageTarget(34567, {
    child: new EventEmitter(),
    fetchImpl: async () => {
      calls += 1;
      if (calls < 3) throw new TypeError("fetch failed");
      return { ok: true, json: async () => [{ type: "page", id: "page-1" }] };
    },
    sleepImpl: async () => {},
    timeoutMs: 1000,
    pollMs: 1,
  });
  assert.equal(page.id, "page-1");
  assert.equal(calls, 3);
});

test("DevTools wait fails fast with Chrome exit code and stderr", async () => {
  const child = new EventEmitter();
  const promise = waitForPageTarget(34567, {
    child,
    fetchImpl: async () => {
      throw new TypeError("fetch failed");
    },
    sleepImpl: async () => {
      queueMicrotask(() => child.emit("exit", 1, null));
    },
    getStderr: () => "No usable sandbox!",
    timeoutMs: 1000,
    pollMs: 1,
  });
  await assert.rejects(promise, /exit=1.*No usable sandbox!/);
});
