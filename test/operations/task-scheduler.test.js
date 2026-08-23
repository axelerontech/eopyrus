"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { SemanticTaskScheduler } = require("../../src/main/operations/task-scheduler");

test("semantic task scheduler enforces mutation FIFO and query bounds", async () => {
  let id = 0; const scheduler = new SemanticTaskScheduler({ createId: () => `task-${++id}`, limits: { query: 2, mutation: 1, "background-seed": 1 } });
  const order = []; let release;
  const first = scheduler.schedule("first", "mutation", async () => { order.push("first-start"); await new Promise((resolve) => { release = resolve; }); order.push("first-end"); });
  const second = scheduler.schedule("second", "mutation", async () => { order.push("second"); });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(order, ["first-start"]); release(); await Promise.all([first.promise, second.promise]);
  assert.deepEqual(order, ["first-start", "first-end", "second"]);
  assert.equal(scheduler.list().length, 0);
});

test("queued and active semantic tasks can be cancelled", async () => {
  let id = 0; const scheduler = new SemanticTaskScheduler({ createId: () => `cancel-${++id}`, limits: { query: 1, mutation: 1, "background-seed": 1 } });
  let release;
  const active = scheduler.schedule("active", "query", (signal) => new Promise((resolve, reject) => { release = resolve; signal.addEventListener("abort", () => reject(new Error("cancelled")), { once: true }); }));
  const queued = scheduler.schedule("queued", "query", async () => {});
  assert.equal(await scheduler.cancel(queued.id), true); await assert.rejects(queued.promise, /cancelled/u);
  assert.equal(await scheduler.cancel(active.id), true); await assert.rejects(active.promise, /cancelled/u); release();
  assert.equal(await scheduler.shutdown(), true);
});
