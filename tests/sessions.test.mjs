import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { SessionStore } from "../src/sessions.mjs";

const epoch = +new Date(2026, 10, 20, 15, 0);
const minute = 60_000;
const time = offset => new Date(epoch + offset * minute).toISOString();

function row(type, index, offset, data = {}) {
  return { type, step_index: index, status: "DONE", created_at: time(offset), ...data };
}

function reply(index, offset, data = {}) {
  return row("PLANNER_RESPONSE", index, offset, {
    model: "gemini-4-neon-high",
    input_tokens: 10,
    cache_read_tokens: 90,
    output_tokens: 5,
    content: "Synthetic response",
    ...data,
  });
}

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "agy-monitor-test-"));
  const root = join(directory, "brain");
  const db = new DatabaseSync(join(directory, "conversation_summaries.db"));
  db.exec("CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT, step_count INT, status TEXT, not_fully_idle INT, parent_conversation_id TEXT, last_user_input_step_index INT)");
  t.after(async () => {
    db.close();
    await rm(directory, { recursive: true, force: true });
  });
  return { root, db, store: new SessionStore(root) };
}

function summary(db, id, title, steps, { active = false, parent = "", lastInput = -1 } = {}) {
  db.prepare("INSERT OR REPLACE INTO conversation_summaries VALUES(?, ?, ?, ?, ?, ?, ?)").run(
    id, title, steps, active ? "CASCADE_RUN_STATUS_RUNNING" : "CASCADE_RUN_STATUS_IDLE", Number(active), parent, lastInput,
  );
}

async function transcript(root, id, rows, file = "transcript_full.jsonl") {
  const path = join(root, id, ".system_generated", "logs", file);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, rows.map(item => typeof item === "string" ? item : JSON.stringify(item)).join("\n") + "\n", "utf8");
}

test("counts gross tokens and cache, retains a finished turn during generation, then updates", async t => {
  const { root, db, store } = await fixture(t);
  const logs = [
    row("USER_INPUT", 0, -12),
    reply(1, -11, { tool_calls: [{ name: "synthetic_tool" }], content: "" }),
    row("GENERIC", 2, -10),
    row("CHECKPOINT", 3, -9, {
      source: "SYSTEM", content: "# Resuming from a compaction",
      input_tokens: 10, cache_read_tokens: 0, output_tokens: 5,
    }),
    reply(4, -8),
    row("USER_INPUT", 5, -7),
    reply(6, -6, { content: "", tool_calls: [{ name: "synthetic_tool" }] }),
  ];
  summary(db, "a", "Unique title", 7, { active: true });
  await transcript(root, "a", logs);
  await store.refresh();
  const observed = store.snapshot("a", epoch);
  assert.equal(store.resolveTitle("Unique title"), "a");
  assert.equal(observed.session.totalTokens, 330);
  assert.equal(observed.session.lastTokens, 225);
  assert.equal(observed.session.lastCacheRate, 180 / 210 * 100);
  assert.equal(observed.session.cacheRate, 270 / 310 * 100);
  assert.equal(observed.session.executionMs, 4 * minute);
  assert.equal(observed.session.executionEstimated, true);
  assert.equal(observed.session.compactions, 1);
  assert.deepEqual(observed.totals, { today: 330, week: 330, all: 330 });
  assert.deepEqual(observed.history, [{ time: epoch - 60 * minute, total: 330 }]);
  assert.deepEqual(observed.stats, [{ time: epoch - 60 * minute, total: 330, input: 40, cache: 270, output: 20 }]);

  logs.push(reply(7, -2, { completed_at: time(-1) }));
  await transcript(root, "a", logs);
  summary(db, "a", "Unique title", 8);
  await store.refresh();
  const finished = store.snapshot("a", epoch);
  assert.equal(finished.session.lastTokens, 210);
  assert.equal(finished.session.lastCacheRate, 90);
  assert.equal(finished.session.executionMs, 10 * minute);
  assert.equal(finished.session.lastCompletedAt, epoch - minute);
  assert.equal(finished.totals.all, 435);
});

test("uses only one transcript per conversation, deduplicates parent history, and preserves unknowns", async t => {
  const { root, db, store } = await fixture(t);
  const inherited = [row("USER_INPUT", 0, -11_000), reply(1, -11_000)];
  summary(db, "parent", "Same title", 2);
  summary(db, "branch", "Same title", 4, { parent: "parent" });
  await transcript(root, "parent", inherited, "transcript.jsonl");
  await transcript(root, "branch", [
    ...inherited,
    row("USER_INPUT", 2, -4),
    reply(3, -3, { cache_read_tokens: undefined }),
    reply(3, -3, { cache_read_tokens: undefined }),
    "{",
  ]);
  await transcript(root, "branch", [reply(1, -4, { input_tokens: 500 })], "transcript.jsonl");
  await store.refresh();
  const current = store.snapshot("branch", epoch);
  assert.equal(store.resolveTitle("Same title"), null);
  assert.equal(store.snapshot("missing", epoch).session, null);
  assert.equal(current.session.totalTokens, 120);
  assert.equal(current.session.lastTokens, 15);
  assert.equal(current.session.cacheRate, null);
  assert.equal(current.session.lastCacheRate, null);
  assert.equal(current.session.partial, true);
  assert.deepEqual(current.totals, { today: 15, week: 15, all: 120 });
  assert.equal(current.history.reduce((count, bucket) => count + bucket.total, 0), 120);
  assert.deepEqual(current.stats, [{ time: epoch - 60 * minute, total: 15, input: 10, cache: null, output: 5 }]);
});

test("statistics keep known cache inputs and distinguish unknown counters from recorded zero", async t => {
  const { root, store } = await fixture(t);
  await transcript(root, "a", [
    reply(0, -128, { input_tokens: undefined, cache_read_tokens: undefined, output_tokens: undefined }),
    reply(1, -62, { input_tokens: 0, cache_read_tokens: 0, output_tokens: 0 }),
    reply(2, -3, { output_tokens: undefined }),
  ]);
  await store.refresh();
  const { history, stats } = store.snapshot("a", epoch);
  assert.deepEqual(stats, [
    { time: epoch - 180 * minute, total: null, input: null, cache: null, output: null },
    { time: epoch - 120 * minute, total: 0, input: 0, cache: 0, output: 0 },
    { time: epoch - 60 * minute, total: 100, input: 10, cache: 90, output: null },
  ]);
  assert.deepEqual(history, [
    { time: epoch - 120 * minute, total: 0 },
    { time: epoch - 60 * minute, total: 100 },
  ]);
});

test("session counters distinguish missing fields from known zero", async t => {
  const { root, store } = await fixture(t);
  await transcript(root, "a", [reply(0, -2, { input_tokens: undefined, cache_read_tokens: undefined })]);
  await transcript(root, "b", [reply(0, -2, { output_tokens: undefined, cache_read_tokens: 0 })]);
  await store.refresh();
  const a = store.snapshot("a", epoch).session;
  assert.equal(a.inputTokens, null);
  assert.equal(a.cacheReadTokens, null);
  assert.equal(a.totalTokens, 5);
  assert.equal(a.partial, true);
  const b = store.snapshot("b", epoch).session;
  assert.equal(b.outputTokens, null);
  assert.equal(b.cacheReadTokens, 0);
  assert.equal(b.totalTokens, 10);
});

test("keeps a completed answer during a partial rewrite and accepts a stable truncation", async t => {
  const { root, store } = await fixture(t);
  const logs = [row("USER_INPUT", 0, -10), reply(1, -8)];
  await transcript(root, "a", logs);
  await store.refresh();
  const first = store.snapshot("a", epoch);
  assert.equal(first.session.lastTokens, 105);
  first.session.lastTokens = 0;
  assert.equal(store.snapshot("a", epoch).session.lastTokens, 105);
  await transcript(root, "a", [logs[0], '{"step_index":1,']);
  await store.refresh();
  const writing = store.snapshot("a", epoch);
  assert.equal(writing.session.lastTokens, 105);
  assert.equal(writing.session.partial, true);
  assert.equal(writing.totals.all, 105);
  await transcript(root, "a", [...logs, row("USER_INPUT", 2, -5), reply(3, -1, { output_tokens: 10 })]);
  await store.refresh();
  const restored = store.snapshot("a", epoch);
  assert.equal(restored.session.partial, false);
  assert.equal(restored.session.lastTokens, 110);
  assert.equal(restored.totals.all, 215);
  await writeFile(join(root, "a", ".system_generated", "logs", "transcript_full.jsonl"), "");
  await store.refresh();
  assert.equal(store.snapshot("a", epoch).totals.all, 215);
  await store.refresh();
  assert.equal(store.snapshot("a", epoch).totals.all, null);
});

test("an empty full log falls back to the compact log until the full log is populated", async t => {
  const { root, store } = await fixture(t);
  await transcript(root, "a", [reply(0, -5)], "transcript.jsonl");
  await writeFile(join(root, "a", ".system_generated", "logs", "transcript_full.jsonl"), "");
  await store.refresh();
  assert.equal(store.snapshot("a", epoch).totals.all, 105);
  await transcript(root, "a", [reply(0, -5), reply(1, -3)]);
  await store.refresh();
  assert.equal(store.snapshot("a", epoch).totals.all, 210);
});

test("preserves the latest answer when the summary sees a queued turn before the mirror", async t => {
  const { root, db, store } = await fixture(t);
  const logs = [
    row("USER_INPUT", 0, -10),
    reply(1, -8),
  ];
  summary(db, "a", "Unique title", 3, { active: true, lastInput: 2 });
  await transcript(root, "a", logs);
  await store.refresh();
  const lagged = store.snapshot("a", epoch).session;
  assert.equal(lagged.lastTokens, 105);
  assert.equal(lagged.partial, true);

  await transcript(root, "a", [...logs, row("USER_INPUT", 2, -5, { status: "RUNNING" })]);
  await store.refresh();
  assert.equal(store.snapshot("a", epoch).session.lastTokens, 105);
  assert.equal(store.snapshot("a", epoch).session.executionMs, 2 * minute);

  logs.push(row("USER_INPUT", 2, -5), row("ERROR_MESSAGE", 3, -1));
  summary(db, "a", "Unique title", 4, { lastInput: 2 });
  await transcript(root, "a", logs);
  await store.refresh();
  const ended = store.snapshot("a", epoch).session;
  assert.equal(ended.lastTokens, 105);
  assert.equal(ended.executionMs, 6 * minute);
});

test("a gap inside an otherwise complete transcript is marked partial until filled", async t => {
  const { root, db, store } = await fixture(t);
  summary(db, "a", "Example", 3);
  const rows = [row("USER_INPUT", 0, -5), reply(2, -3)];
  await transcript(root, "a", rows);
  await store.refresh();
  assert.equal(store.snapshot("a", epoch).session.partial, true);
  await transcript(root, "a", [...rows, row("GENERIC", 1, -4)]);
  await store.refresh();
  assert.equal(store.snapshot("a", epoch).session.partial, false);
});

test("unchanged logs still pick up status and ancestry changes and removals", async t => {
  const { root, db, store } = await fixture(t);
  const rows = [row("USER_INPUT", 0, -5), reply(1, -3)];
  await transcript(root, "original", rows);
  await transcript(root, "branch", rows);
  summary(db, "original", "Original", 2);
  summary(db, "middle", "Middle", 2);
  summary(db, "branch", "Branch", 2, { active: true, lastInput: 0, parent: "middle" });
  await store.refresh();
  assert.equal(store.snapshot("branch", epoch).session.lastTokens, null);
  assert.equal(store.snapshot("branch", epoch).totals.all, 210);

  summary(db, "branch", "Renamed", 2, { parent: "middle" });
  await store.refresh();
  assert.equal(store.resolveTitle("Renamed"), "branch");
  assert.equal(store.snapshot("branch", epoch).session.lastTokens, 105);
  summary(db, "middle", "Middle", 2, { parent: "original" });
  await store.refresh();
  assert.equal(store.snapshot("branch", epoch).totals.all, 105);
  assert.equal(store.snapshot("branch", epoch).stats[0].total, 105);

  await rm(join(root, "branch"), { recursive: true });
  await rm(join(root, "original"), { recursive: true });
  await store.refresh();
  assert.deepEqual(store.snapshot("branch", epoch).history, []);
  assert.equal(store.snapshot("branch", epoch).totals.all, null);
});

test("a parent rewrite invalidates cached branch totals and keeps unknown counts distinct", async t => {
  const { root, db, store } = await fixture(t);
  const first = reply(0, -5);
  const second = reply(1, -3, { output_tokens: undefined });
  summary(db, "parent", "Parent", 1);
  summary(db, "child", "Child", 2, { parent: "parent" });
  await transcript(root, "child", [first, second]);
  await transcript(root, "other", [reply(0, -2)]);
  for (const rows of [[first], [first, second], [first, second, reply(2, -1)]]) {
    await transcript(root, "parent", rows);
    await store.refresh();
    const current = store.snapshot("child", epoch);
    const n = rows.length === 3 ? 3 : 2;
    assert.equal(current.totals.all, 105 * n + 100);
    assert.deepEqual(current.stats, [
      { time: epoch - 60 * minute, total: 105 * n + 100, input: 10 * (n + 1), cache: 90 * (n + 1), output: null },
    ]);
  }
});

test("concurrent scans keep the last snapshot until the updated totals are ready", async t => {
  const { root, store } = await fixture(t);
  await transcript(root, "a", [reply(0, -5)]);
  assert.equal(await store.refresh(), true);
  assert.equal(await store.refresh(), false);
  await transcript(root, "a", [reply(0, -5), reply(1, -1)]);
  const scan = store.refresh();
  assert.equal(store.refresh(), scan);
  assert.equal(store.snapshot("a", epoch).totals.all, 105);
  assert.equal(await scan, true);
  assert.equal(store.snapshot("a", epoch).totals.all, 210);
});

test("long-term hour export remains immutable and stable across status-only scans", async t => {
  const { root, db, store } = await fixture(t);
  const logs = [reply(0, -70 * 1440), reply(1, -1, { cache_read_tokens: undefined })];
  await transcript(root, "a", logs);
  summary(db, "a", "Example", 2);
  await store.refresh();
  const revision = store.revision;
  const all = store.allHours();
  assert.equal(all.length, 2);
  assert.ok(all[0].time < all[1].time);
  assert.equal(all[0].total, 105);
  assert.equal(all[1].cache, null);
  assert.ok(Object.isFrozen(all) && Object.isFrozen(all[0]));
  assert.equal(store.snapshot("a", epoch).history.length, 1);
  summary(db, "a", "Renamed", 2, { active: true });
  await store.refresh();
  assert.equal(store.allHours(), all);
  assert.equal(store.revision, revision);
  await transcript(root, "a", [...logs, reply(2, 0)]);
  await store.refresh();
  assert.ok(store.revision > revision);
  assert.equal(store.allHours().length, 3);
  assert.equal(all.length, 2);
});

test("summary cache notices WAL writes even when the checkpointed main DB is unchanged", async t => {
  const { root, db, store } = await fixture(t);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0");
  await transcript(root, "a", [row("USER_INPUT", 0, -1), reply(1, 0)]);
  summary(db, "a", "Idle", 2);
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  await store.refresh();
  await store.refresh();
  assert.equal(store.resolveTitle("Idle"), "a");
  const revision = store.revision;
  summary(db, "a", "Active", 2, { active: true, lastInput: 0 });
  await store.refresh();
  assert.equal(store.resolveTitle("Active"), "a");
  assert.equal(store.snapshot("a", epoch).session.speedRunning, true);
  summary(db, "a", "Finished", 2);
  await store.refresh();
  assert.equal(store.resolveTitle("Finished"), "a");
  assert.equal(store.snapshot("a", epoch).session.speedRunning, false);
  assert.equal(store.revision, revision);
});

test("the refresh scheduler considers unknown and busy profiles active", async t => {
  const { root, db, store } = await fixture(t);
  assert.equal(store.hasRunning, true);
  summary(db, "a", "Idle", 1);
  await transcript(root, "a", [row("USER_INPUT", 0, -2)]);
  await store.refresh();
  assert.equal(store.hasRunning, false);
  summary(db, "a", "Busy", 1, { active: true });
  await store.refresh();
  assert.equal(store.hasRunning, true);
  db.exec("UPDATE conversation_summaries SET status = 'CASCADE_RUN_STATUS_IDLE', not_fully_idle = NULL");
  await store.refresh();
  assert.equal(store.hasRunning, true);
  db.exec("DROP TABLE conversation_summaries");
  await store.refresh();
  assert.equal(store.hasRunning, true);
});

test("growing long transcripts parse just the new rows, including a torn UTF-8 tail", async t => {
  const { root, store } = await fixture(t);
  const file = join(root, "a", ".system_generated", "logs", "transcript_full.jsonl");
  await transcript(root, "a", [row("USER_INPUT", 0, -5), reply(1, -4, { content: "字".repeat(260000) })]);
  await store.refresh();
  const json = t.mock.method(JSON, "parse");
  const suffix = Buffer.from(JSON.stringify(reply(2, -2, { model: "中文" })) + "\r\n");
  const split = suffix.indexOf("中") + 1;
  await appendFile(file, suffix.subarray(0, split));
  await store.refresh();
  assert.equal(store.snapshot("a", epoch).session.partial, true);
  await appendFile(file, suffix.subarray(split));
  await store.refresh();
  const session = store.snapshot("a", epoch).session;
  assert.equal(session.partial, false);
  assert.equal(session.totalTokens, 210);
  assert.equal(session.model, "中文");
  assert.equal(json.mock.calls.filter(call => call.arguments[0].includes("step_index")).length, 2);
  json.mock.restore();
  await appendFile(file, JSON.stringify(reply(2, -1, { output_tokens: 20 })));
  await store.refresh();
  assert.equal(store.snapshot("a", epoch).session.totalTokens, 225);
  await appendFile(file, "\n" + JSON.stringify(reply(3, -1)) + "\n");
  await store.refresh();
  assert.equal(store.snapshot("a", epoch).session.totalTokens, 330);
});

test("a rewritten middle invalidates old counts on both growth and same-size replacement", async t => {
  const { root, store } = await fixture(t);
  const padding = "x".repeat(300000);
  const rows = [row("USER_INPUT", 0, -5, {content:padding}), reply(1, -4), row("GENERIC", 2, -3, {content:padding})];
  await transcript(root, "a", rows);
  await store.refresh();
  rows[1] = reply(1, -4, { output_tokens: 7 });
  rows.push(reply(3, -2));
  await transcript(root, "a", rows);
  await store.refresh();
  assert.equal(store.snapshot("a", epoch).totals.all, 212);
  rows[1] = reply(1, -4, { output_tokens: 9 });
  await transcript(root, "a", rows);
  await store.refresh();
  assert.equal(store.snapshot("a", epoch).totals.all, 214);
});

test("an empty profile leaves metrics unavailable", async t => {
  const { store } = await fixture(t);
  await store.refresh();
  assert.deepEqual(store.snapshot(null, epoch), {
    session: null,
    totals: { today: null, week: null, all: null },
    history: [],
    stats: [],
  });
});

function varint(value) {
  const bytes = [];
  while (value >= 128) {
    bytes.push((value % 128) + 128);
    value = Math.floor(value / 128);
  }
  return [...bytes, value];
}

function message(field, bytes) {
  return [...varint(field * 8 + 2), ...varint(bytes.length), ...bytes];
}

function speedMetadata(output, { owner = "a", elapsed = 2, seconds = epoch / 1000, visible, thinking, response } = {}) {
  const timestamp = value => [8, ...varint(value), 16, ...varint(200000000)];
  return Buffer.from([
    ...message(1, timestamp(seconds)),
    ...(visible == null ? [] : message(6, timestamp(seconds + visible))),
    ...message(7, timestamp(seconds + elapsed)),
    ...message(8, timestamp(seconds + 20)), // Step completion can include time after generation.
    ...message(9, [24, ...varint(output),
      ...(thinking == null ? [] : [72, ...varint(thinking)]),
      ...(response == null ? [] : [80, ...varint(response)]),
    ]),
    ...message(20, message(4, Buffer.from(owner))),
  ]);
}

test("speed reads only the matching completed model step, retries a late DB row and isolates conversations", async t => {
  const { root, store } = await fixture(t);
  const directory = join(dirname(root), "conversations");
  await mkdir(directory);
  const db = new DatabaseSync(join(directory, "a.db"));
  try {
    db.exec("CREATE TABLE steps(idx INTEGER PRIMARY KEY, metadata BLOB)");
    const insert = db.prepare("INSERT OR REPLACE INTO steps VALUES (?, ?)");
    const rows = [row("USER_INPUT", 0, -1), reply(1, 0, { output_tokens: 50, tool_calls: [{}] })];
    await transcript(root, "a", rows);
    await transcript(root, "b", rows);
    await store.refresh();
    assert.equal(store.snapshot("a", epoch).session.lastOutputSpeed, null);
    insert.run(1, speedMetadata(50));
    const collapsed = store.snapshot("a", epoch + 6000, false);
    assert.equal(collapsed.session.lastOutputSpeed, 25);
    assert.equal(collapsed.session.outputSpeedEstimated, true);
    assert.equal(collapsed.session.firstTokenLatencyMs, null);
    assert.equal(collapsed.history, undefined);
    assert.equal(collapsed.stats, undefined);
    assert.equal(store.snapshot("b", epoch + 6000).session.lastOutputSpeed, null);

    // A newer call in progress retains the last completed call's speed.
    rows.push(reply(2, 1, { status: "RUNNING", output_tokens: undefined }));
    await transcript(root, "a", rows);
    await store.refresh();
    assert.equal(store.snapshot("a", epoch).session.lastOutputSpeed, 25);
    rows.push(reply(2, 1, { output_tokens: 150 }));
    await transcript(root, "a", rows);
    await store.refresh();
    const seconds = epoch / 1000 + 60;
    let now = epoch;
    for (const invalid of [
      speedMetadata(50, { seconds }), speedMetadata(150), speedMetadata(150, { seconds, owner: "b" }),
      speedMetadata(150, { seconds, elapsed: 0 }), Buffer.from([0xff, 0x80]),
    ]) {
      insert.run(2, invalid);
      assert.equal(store.snapshot("a", now).session.lastOutputSpeed, null);
      now += 6000;
    }
    insert.run(2, speedMetadata(150, { seconds, elapsed: 3 }));
    // A backwards clock correction must not block retries until wall time catches up.
    assert.equal(store.snapshot("a", now - 60 * minute).session.lastOutputSpeed, 50);
  } finally {
    db.close();
  }
});

test("visible response excludes thinking, first visibility is estimated and running averages include tools", async t => {
  const { root, db, store } = await fixture(t);
  const directory = join(dirname(root), "conversations");
  await mkdir(directory);
  const steps = new DatabaseSync(join(directory, "a.db"));
  const seconds = epoch / 1000;
  try {
    steps.exec("CREATE TABLE steps(idx INTEGER PRIMARY KEY, metadata BLOB)");
    const set = steps.prepare("INSERT OR REPLACE INTO steps VALUES (?, ?)");
    const rows = [row("USER_INPUT", 0, -2), reply(1, -1, { output_tokens: 400, tool_calls: [{}] })];
    set.run(0, speedMetadata(0, { seconds: seconds - 120 }));
    set.run(1, speedMetadata(400, { seconds: seconds - 60, visible: 3, elapsed: 5, thinking: 300, response: 100 }));
    await transcript(root, "a", rows);
    summary(db, "a", "Example", 2, { active: true, lastInput: 0 });
    await store.refresh();
    const running = store.snapshot("a", epoch + 200).session;
    assert.equal(running.lastOutputSpeed, 50);
    assert.equal(running.outputSpeedEstimated, false);
    assert.equal(running.firstTokenLatencyMs, 63000);
    assert.equal(running.firstTokenEstimated, true);
    assert.equal(running.turnOutputTokens, 400);
    assert.equal(running.turnStartedAt, epoch - 120000 + 200);
    assert.equal(running.speedRunning, true);
    assert.equal(running.turnOutputSpeed, 400 / 120);
    assert.equal(store.snapshot("a", epoch + 40200).session.turnOutputSpeed, 400 / 160);
    rows.push(row("GENERIC", 2, -0.5), reply(3, 0, { output_tokens: 200 }));
    set.run(3, speedMetadata(200, { visible: 2, elapsed: 5, thinking: 20, response: 180 }));
    await transcript(root, "a", rows);
    summary(db, "a", "Example", 4, { lastInput: 0 });
    await store.refresh();
    const done = store.snapshot("a", epoch + 10000).session;
    assert.equal(done.speedRunning, false);
    assert.equal(done.lastOutputSpeed, 60);
    assert.equal(done.turnOutputSpeed, 600 / 125);
    assert.equal(done.firstTokenLatencyMs, 63000);
    assert.equal(store.snapshot("a", epoch + 99999).session.turnOutputSpeed, 600 / 125);

    summary(db, "a", "Example", 5, { active: true, lastInput: 4 });
    await store.refresh();
    const queued = store.snapshot("a", epoch + 20000).session;
    assert.equal(queued.lastOutputSpeed, null);
    assert.equal(queued.firstTokenLatencyMs, null);
    assert.equal(queued.turnOutputSpeed, null);
    summary(db, "a", "Example", 4, { active: true, lastInput: -1 });
    await store.refresh();
    assert.equal(store.snapshot("a", epoch + 30000).session.lastOutputSpeed, null);
    rows.push(row("USER_INPUT", 4, 1));
    await transcript(root, "a", rows);
    await store.refresh();
    const waiting = store.snapshot("a", epoch + 90000).session;
    assert.equal(waiting.lastOutputSpeed, null);
    assert.equal(waiting.firstTokenLatencyMs, null);
    assert.equal(waiting.turnOutputSpeed, null);
  } finally {
    steps.close();
  }
});

test("invalid split, reversed timestamps and short intervals do not generate misleading rates", async t => {
  const { root, store } = await fixture(t);
  const directory = join(dirname(root), "conversations");
  await mkdir(directory);
  const steps = new DatabaseSync(join(directory, "a.db"));
  try {
    steps.exec("CREATE TABLE steps(idx INTEGER PRIMARY KEY, metadata BLOB)");
    const set = steps.prepare("INSERT OR REPLACE INTO steps VALUES (1, ?)");
    await transcript(root, "a", [row("USER_INPUT", 0, -1), reply(1, 0, { output_tokens: 50 })]);
    await store.refresh();
    set.run(speedMetadata(50, { visible: 1, thinking: 35, response: 35 }));
    assert.equal(store.snapshot("a", epoch + 3000).session.lastOutputSpeed, null);
    set.run(speedMetadata(50, { visible: 3, elapsed: 2, response: 50 }));
    assert.equal(store.snapshot("a", epoch + 9000).session.lastOutputSpeed, null);
    set.run(speedMetadata(50, { visible: 2, elapsed: 2, response: 50 }));
    const short = store.snapshot("a", epoch + 15000).session;
    assert.equal(short.lastOutputSpeed, null);
    assert.equal(short.firstTokenLatencyMs, 62200);
    assert.ok(short.turnOutputSpeed > 0);
  } finally {
    steps.close();
  }
});
