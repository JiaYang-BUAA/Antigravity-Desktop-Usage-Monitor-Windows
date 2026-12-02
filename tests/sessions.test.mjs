import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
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

  logs.push(row("USER_INPUT", 2, -5), row("ERROR_MESSAGE", 3, -1));
  summary(db, "a", "Unique title", 4, { lastInput: 2 });
  await transcript(root, "a", logs);
  await store.refresh();
  const ended = store.snapshot("a", epoch).session;
  assert.equal(ended.lastTokens, 105);
  assert.equal(ended.executionMs, 6 * minute);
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

function speedMetadata(output, { owner = "a", elapsed = 2, seconds = epoch / 1000 } = {}) {
  const timestamp = value => [8, ...varint(value), 16, ...varint(200000000)];
  return Buffer.from([
    ...message(1, timestamp(seconds)),
    ...message(7, timestamp(seconds + elapsed)),
    ...message(8, timestamp(seconds + 20)), // Step completion can include time after generation.
    ...message(9, [24, ...varint(output)]),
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
    assert.equal(store.snapshot("a", now).session.lastOutputSpeed, 50);
  } finally {
    db.close();
  }
});
