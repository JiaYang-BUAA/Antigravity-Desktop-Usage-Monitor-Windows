import { createHash } from "node:crypto";
import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { readTurnTimes } from "./output-speed.mjs";

const DEFAULT_ROOT = join(homedir(), ".gemini", "antigravity", "brain");
const FULL_LOG = "transcript_full.jsonl";
const COMPACT_LOG = "transcript.jsonl";
const IDLE = "CASCADE_RUN_STATUS_IDLE";

let databaseModule;

function timestamp(value) {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : null;
}

function tokenCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function cleanTitle(title) {
  return typeof title === "string" ? title.normalize("NFC").trim() : "";
}

function normalizeStep(row) {
  if (!Number.isSafeInteger(row?.step_index) || row.step_index < 0) return null;
  const type = row.type;
  const done = row.status === "DONE";
  const modelCall = type === "PLANNER_RESPONSE" || type === "CHECKPOINT";
  return {
    index: row.step_index,
    type,
    done,
    at: timestamp(row.created_at),
    completedAt: timestamp(row.completed_at),
    model: type === "PLANNER_RESPONSE" && typeof row.model === "string" ? row.model : null,
    input: modelCall && done ? tokenCount(row.input_tokens) : null,
    cache: modelCall && done ? tokenCount(row.cache_read_tokens) : null,
    output: modelCall && done ? tokenCount(row.output_tokens) : null,
    finalReply: type === "PLANNER_RESPONSE" && done
      && (!Array.isArray(row.tool_calls) || row.tool_calls.length === 0)
      && typeof row.content === "string" && row.content.trim().length > 0,
    compacted: type === "CHECKPOINT" && done && row.source === "SYSTEM"
      && typeof row.content === "string" && /^# Resuming from a compaction\b/i.test(row.content),
  };
}

function summarizeUsage(steps) {
  let input = null;
  let cache = null;
  let output = null;
  let complete = true;
  for (const step of steps) {
    if (step.input === null && step.cache === null && step.output === null) {
      if (step.type === "PLANNER_RESPONSE" && step.done) complete = false;
      continue;
    }
    if (step.input !== null) input = (input ?? 0) + step.input;
    if (step.cache !== null) cache = (cache ?? 0) + step.cache;
    if (step.output !== null) output = (output ?? 0) + step.output;
    if (step.input === null || step.cache === null || step.output === null) complete = false;
  }
  const grossInput = input === null && cache === null ? null : (input ?? 0) + (cache ?? 0);
  return {
    tokens: grossInput === null && output === null ? null : (grossInput ?? 0) + (output ?? 0),
    input: grossInput,
    cache,
    output,
    cacheRate: complete && grossInput > 0 ? (cache / grossInput) * 100 : null,
    complete,
  };
}

function finishTurn(turn) {
  const lastStep = turn.at(-1);
  if (!lastStep?.finalReply && !(lastStep?.type === "ERROR_MESSAGE" && lastStep.done)) return null;
  const first = turn[0];
  const completedAt = lastStep.completedAt ?? lastStep.at;
  const duration = first.at !== null && completedAt !== null && completedAt >= first.at
    ? completedAt - first.at : null;
  return {
    ...summarizeUsage(turn),
    completedAt,
    duration,
    estimated: lastStep.completedAt === null,
    answered: lastStep.finalReply,
  };
}

function summarizeSession(steps, activeInput, partial) {
  const turns = [];
  let turn = [];
  for (const step of steps) {
    if (step.type === "USER_INPUT") {
      if (turn.length) turns.push(turn);
      // Even a queued input separates the preceding answer from the next turn.
      turn = step.done ? [step] : [];
    } else if (turn.length) turn.push(step);
  }
  if (turn.length && (activeInput === null || activeInput > turn[0].index)) turns.push(turn);

  const completeTurns = turns.map(finishTurn).filter(Boolean);
  const withDuration = completeTurns.filter(item => item.duration !== null);
  const last = completeTurns.findLast(item => item.answered);
  const usage = summarizeUsage(steps);
  const countCompactions = steps.filter(step => step.compacted).length;
  return {
    totalTokens: usage.tokens,
    lastTokens: last?.tokens ?? null,
    cacheRate: usage.cacheRate,
    lastCacheRate: last?.cacheRate ?? null,
    executionMs: withDuration.length ? withDuration.reduce((total, item) => total + item.duration, 0) : null,
    executionEstimated: withDuration.some(item => item.estimated),
    compactions: countCompactions || (steps[0].index === 0 ? 0 : null),
    model: steps.findLast(step => step.model)?.model ?? null,
    lastCompletedAt: last?.completedAt ?? null,
    inputTokens: usage.input,
    outputTokens: usage.output,
    cacheReadTokens: usage.cache,
    // Sorted, unique indices cover the whole log only when they run from zero without gaps.
    partial: partial || !usage.complete || steps.length !== steps.at(-1).index + 1,
  };
}

function sessionView(record, summary) {
  if (!record?.steps.length) return null;
  const activeInput = summary && (summary.status !== IDLE || summary.not_fully_idle)
    ? summary.last_user_input_step_index ?? -1 : null;
  const partial = record.truncated || summary?.step_count > record.steps.at(-1).index + 1;
  // A status change can finish a turn even if no more transcript bytes arrive.
  if (!record.view || record.view.activeInput !== activeInput || record.view.partial !== partial) {
    record.view = { activeInput, partial, session: summarizeSession(record.steps, activeInput, partial) };
  }
  return { ...record.view.session };
}

function latestTurn(steps) {
  const start = steps.findLastIndex(step => step.type === "USER_INPUT");
  const user = steps[start];
  const events = steps.slice(start + 1);
  const first = events.find(step => step.type === "PLANNER_RESPONSE");
  const last = events.findLast(step => step.type === "PLANNER_RESPONSE" && step.done);
  const end = steps.at(-1);
  const contiguous = user && end.index - user.index === events.length;
  let output = null;
  if (contiguous && user.done) {
    for (const step of events) {
      if (!step.done || (step.type !== "PLANNER_RESPONSE" && step.type !== "CHECKPOINT")) continue;
      if (step.output === null || !Number.isSafeInteger((output ?? 0) + step.output)) {
        output = null;
        break;
      }
      output = (output ?? 0) + step.output;
    }
  }
  return { user, first: contiguous ? first : null, last, end, output };
}

function timingView(record, summary, directory, id, now) {
  const { user, first, last, end, output } = record.turn;
  const active = Boolean(summary && (summary.status !== IDLE || summary.not_fully_idle));
  const latestInput = summary?.last_user_input_step_index ?? -1;
  const waiting = (user && !user.done) || latestInput > (user?.index ?? -1)
    || (active && latestInput < 0 && (summary.step_count > end.index + 1 || end.finalReply));
  const values = {
    lastOutputSpeed: null, outputSpeedEstimated: false, turnOutputSpeed: null,
    firstTokenLatencyMs: null, firstTokenEstimated: false, speedRunning: active,
    turnOutputTokens: null, turnStartedAt: null,
  };
  // A newer user prompt can reach the summary before the JSONL mirror.
  // Never carry a previous turn's speed into the queued/new request.
  if (waiting || record.truncated || (!first && !last)) return values;
  if ((!record.timing || record.timing.retry) && (!record.retryAt || now >= record.retryAt || record.retryAt > now + 5000)) {
    record.timing = readTurnTimes(directory, id, record.turn);
    record.retryAt = now + 5000;
  }
  const timing = record.timing;
  values.lastOutputSpeed = timing?.speed ?? null;
  values.outputSpeedEstimated = values.lastOutputSpeed !== null && timing.estimated;
  const started = timing?.started ?? user?.at;
  if (!Number.isFinite(started) || started > now) return values;
  if (timing?.visible != null && timing.visible >= started && timing.visible <= now) {
    values.firstTokenLatencyMs = Math.round(timing.visible - started);
    values.firstTokenEstimated = true;
  }
  // A completed response freezes at generation end; a running average
  // includes thinking and tool time but only output already reported.
  const finished = end.finalReply ? end.completedAt ?? timing?.finished : end.type === "ERROR_MESSAGE" && end.done
    ? end.completedAt ?? end.at : null;
  if (!active && finished == null) return values;
  const elapsed = (active ? now : finished) - started;
  if (output > 0 && elapsed > 0) {
    values.turnOutputTokens = output;
    values.turnStartedAt = started;
    if (elapsed >= 1000) values.turnOutputSpeed = output * 1000 / elapsed;
  }
  return values;
}

async function findTranscript(dir) {
  let empty = null;
  for (const name of [FULL_LOG, COMPACT_LOG]) {
    const file = join(dir, ".system_generated", "logs", name);
    try {
      const info = await stat(file, { bigint: true });
      if (!info.isFile()) continue;
      const source = { file, size: Number(info.size), signature: signature(info) };
      if (info.size) return source;
      empty ??= source;
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
    }
  }
  return empty;
}

function signature(info) {
  return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":");
}

// A growing file can also be a rewrite of a previous step. Verify all
// committed bytes, without decoding or parsing that prefix again.
async function readTranscript(source, previous) {
  const handle = await open(source.file, "r");
  try {
    const block = Buffer.allocUnsafe(Math.min(256 * 1024, source.size));
    const cursor = previous?.file === source.file && source.size > previous.size ? previous.cursor : null;
    let hash = createHash("sha256");
    let offset = 0;
    if (cursor) {
      while (offset < cursor.offset) {
        const length = Math.min(block.length, cursor.offset - offset);
        const { bytesRead } = await handle.read(block, 0, length, offset);
        if (!bytesRead) return null;
        hash.update(block.subarray(0, bytesRead));
        offset += bytesRead;
      }
      if (hash.copy().digest("hex") !== cursor.digest) {
        hash = createHash("sha256");
        offset = 0;
      }
    }
    const parsed = await parseSuffix(handle, source, block, hash, offset, offset ? previous : null);
    if (!parsed || signature(await stat(source.file, { bigint: true })) !== source.signature) return null;
    return parsed;
  } finally {
    await handle.close();
  }
}

async function parseSuffix(handle, source, block, hash, offset, previous) {
  const byIndex = new Map();
  if (previous) for (const step of previous.steps) byIndex.set(step.index, step);
  let truncated = previous?.cursor.truncated ?? false;
  function parseLine(line) {
    if (!line.trim()) return;
    try {
      const step = normalizeStep(JSON.parse(line.replace(/^\uFEFF/, "")));
      if (step) {
        byIndex.set(step.index, step);
        return true;
      }
    } catch { /* A writer can leave a torn final line between scans. */ }
    truncated = true;
  }
  const decoder = new StringDecoder("utf8");
  let pending = "";
  let cursor = previous?.cursor ?? null;
  while (offset < source.size) {
    const length = Math.min(block.length, source.size - offset);
    const { bytesRead } = await handle.read(block, 0, length, offset);
    if (!bytesRead) return null;
    const bytes = block.subarray(0, bytesRead);
    const boundary = bytes.lastIndexOf(10) + 1;
    if (boundary) {
      const complete = bytes.subarray(0, boundary);
      hash.update(complete);
      const text = pending + decoder.write(complete);
      for (const line of text.split(/\r\n?|\n/)) parseLine(line);
      pending = "";
      cursor = { offset: offset + boundary, digest: hash.copy().digest("hex"), truncated };
    }
    const tail = bytes.subarray(boundary);
    hash.update(tail);
    pending += decoder.write(tail);
    offset += bytesRead;
  }
  // An incomplete row (even a split UTF-8 character) is reread from its
  // starting byte next time. Keep no raw conversation text in the cache.
  // A valid final row without a delimiter is visible, but not reusable.
  for (const line of (pending + decoder.end()).split(/\r\n?|\n/)) {
    if (parseLine(line)) cursor = null;
  }
  const steps = [...byIndex.values()].sort((a, b) => a.index - b.index);
  return { ...source, steps, truncated, cursor, turn: latestTurn(steps) };
}

async function summarySignature(path) {
  const [main, wal] = await Promise.all([
    stat(path, { bigint: true }),
    stat(path + "-wal", { bigint: true }).catch(error => {
      if (error.code !== "ENOENT") throw error;
      return null;
    }),
  ]);
  // An open WAL can be reused in place without an immediate mtime update
  // on Windows. Always read through SQLite when it contains frames.
  if (wal?.size) return null;
  return [main.dev, main.ino, main.size, main.mtimeNs, main.ctimeNs,
    wal?.ino, wal?.mtimeNs, wal?.ctimeNs].join(":");
}

async function readSummaries(path, cache) {
  try {
    const signature = await summarySignature(path);
    if (signature && cache?.signature === signature && performance.now() < cache.until) return cache;
    databaseModule ??= import("node:sqlite");
    const { DatabaseSync } = await databaseModule;
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const rows = db.prepare(
        "SELECT conversation_id, title, step_count, status, not_fully_idle, parent_conversation_id, last_user_input_step_index FROM conversation_summaries",
      ).all();
      const summaries = new Map(rows.map(row => [row.conversation_id, row]));
      const idle = rows.every(row => row.status === IDLE && row.not_fully_idle === 0);
      // Never retain the sqlite connection or rely indefinitely on a file
      // timestamp. Active tasks bypass the cache to pick up status changes.
      return { summaries, idle, signature: idle ? signature : null, until: performance.now() + 15_000 };
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

function localMidnight(time, daysAgo = 0) {
  const date = new Date(time);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - daysAgo);
  return +date;
}

function localHour(time) {
  // Remove just the within-hour offset so the two repeated hours at DST fall-back stay distinct.
  const date = new Date(time);
  return time - ((date.getMinutes() * 60 + date.getSeconds()) * 1000 + date.getMilliseconds());
}

function stableStepKey(step) {
  if (step.at === null) return null;
  return [step.index, step.type, step.at, step.model, step.input, step.cache, step.output].join("|");
}

function sameParents(previous, current) {
  if (previous === current) return true;
  if (previous.size !== current.size) return false;
  // A parent can link to a grandparent even if it has no transcript of its own.
  for (const [id, row] of current) {
    if (previous.get(id)?.parent_conversation_id !== row.parent_conversation_id) return false;
  }
  return true;
}

function addHour(hourTotals, hour, total, counts) {
  const bucket = hourTotals.get(hour) ?? { total: null, input: 0, cache: 0, output: 0 };
  if (total !== null) bucket.total = (bucket.total ?? 0) + total;
  // A missing field makes that component unknown for the hour, without discarding known counts.
  for (const field of ["input", "cache", "output"]) {
    bucket[field] = counts[field] === null || bucket[field] === null ? null : bucket[field] + counts[field];
  }
  hourTotals.set(hour, bucket);
}

function sumSteps(steps, ancestors) {
  const ancestorSteps = new Set();
  for (const inherited of ancestors) {
    for (const step of inherited) {
      const key = stableStepKey(step);
      if (key !== null) ancestorSteps.add(key);
    }
  }
  const dayTotals = new Map();
  const hourTotals = new Map();
  let total = null;
  for (const step of steps) {
    const { input, cache, output, at } = step;
    const hasCounts = input !== null || cache !== null || output !== null;
    if (!hasCounts && !(step.type === "PLANNER_RESPONSE" && step.done)) continue;
    if (ancestorSteps.size && ancestorSteps.has(stableStepKey(step))) continue;
    const count = (input ?? 0) + (cache ?? 0) + (output ?? 0);
    if (hasCounts) total = (total ?? 0) + count;
    if (at === null) continue;
    const day = localMidnight(at);
    if (hasCounts) dayTotals.set(day, (dayTotals.get(day) ?? 0) + count);
    addHour(hourTotals, localHour(at), hasCounts ? count : null, step);
  }
  return { dayTotals, hourTotals, total };
}

function accumulate(dayTotals, hourTotals, byId, summaries, timeZone) {
  let total = null;
  for (const [id, record] of byId) {
    const visited = new Set([id]);
    const ancestors = [];
    let parent = summaries.get(id)?.parent_conversation_id;
    while (parent && !visited.has(parent)) {
      visited.add(parent);
      const inherited = byId.get(parent)?.steps;
      if (inherited) ancestors.push(inherited);
      parent = summaries.get(parent)?.parent_conversation_id;
    }
    // A changed log invalidates its own totals and the branches inheriting its steps.
    const cached = record.totals;
    if (!cached || cached.timeZone !== timeZone || cached.ancestors.length !== ancestors.length
      || ancestors.some((steps, i) => steps !== cached.ancestors[i])) {
      record.totals = { timeZone, ancestors, ...sumSteps(record.steps, ancestors) };
    }
    const sums = record.totals;
    if (sums.total !== null) total = (total ?? 0) + sums.total;
    for (const [day, value] of sums.dayTotals) {
      dayTotals.set(day, (dayTotals.get(day) ?? 0) + value);
    }
    for (const [hour, value] of sums.hourTotals) addHour(hourTotals, hour, value.total, value);
  }
  return total;
}

export class SessionStore {
  #root;
  #summaries = new Map();
  #summaryCache;
  #byId = new Map();
  #dayTotals = new Map();
  #hours = Object.freeze([]);
  #revision = 0;
  #all = null;
  #timeZone;
  #refreshing;

  constructor(root = DEFAULT_ROOT) {
    this.#root = resolve(root);
  }

  refresh() {
    if (!this.#refreshing) {
      this.#refreshing = this.#read().finally(() => { this.#refreshing = null; });
    }
    return this.#refreshing;
  }

  async #read() {
    const summariesPath = join(dirname(this.#root), "conversation_summaries.db");
    const [foundDirectories, summaries] = await Promise.allSettled([
      readdir(this.#root, { withFileTypes: true }),
      readSummaries(summariesPath, this.#summaryCache),
    ]);
    const found = foundDirectories.status === "fulfilled";
    if (!found && foundDirectories.reason.code !== "ENOENT") {
      this.#summaryCache = null;
      return;
    }
    this.#summaryCache = summaries.status === "fulfilled" ? summaries.value : null;
    const nextSummaries = this.#summaryCache?.summaries ?? this.#summaries;
    const directories = found ? foundDirectories.value.filter(entry => entry.isDirectory()) : [];
    const current = new Map();
    // Limit concurrent reads so a first run against a large profile does not exhaust open handles.
    for (let offset = 0; offset < directories.length; offset += 16) {
      const batch = directories.slice(offset, offset + 16);
      await Promise.all(batch.map(async entry => {
        const id = entry.name;
        const previous = this.#byId.get(id);
        try {
          const source = await findTranscript(join(this.#root, id));
          if (!source) return;
          const unchanged = previous?.file === source.file && previous.signature === source.signature && !previous.retryRead;
          let record = unchanged ? previous : await readTranscript(source, previous) ?? previous;
          // A writer may briefly expose an empty file or a torn line during a rewrite.
          // Keep the last snapshot for one scan only, then honor a persistent truncation.
          if (record && previous && !previous.retryRead && record.steps.length < previous.steps.length
            && (record.truncated || !record.steps.length || nextSummaries.get(id)?.step_count > record.steps.length)) {
            record = { ...previous, truncated: true, retryRead: true };
          }
          if (record) current.set(id, record);
        } catch {
          if (previous) current.set(id, previous);
        }
      }));
    }
    // Unchanged transcripts reuse their record objects. Status and title changes
    // affect the current view, but don't require rebuilding all hourly buckets.
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const reuseTotals = timeZone === this.#timeZone && current.size === this.#byId.size
      && sameParents(this.#summaries, nextSummaries)
      && [...current].every(([id, record]) => this.#byId.get(id) === record);
    if (reuseTotals) {
      this.#summaries = nextSummaries;
      return false;
    }
    const dayTotals = new Map();
    const hourTotals = new Map();
    this.#all = accumulate(dayTotals, hourTotals, current, nextSummaries, timeZone);
    this.#timeZone = timeZone;
    this.#summaries = nextSummaries;
    this.#byId = current;
    this.#dayTotals = dayTotals;
    this.#hours = Object.freeze([...hourTotals].sort(([a], [b]) => a - b)
      .map(([time, bucket]) => Object.freeze({ time, ...bucket })));
    this.#revision++;
    return true;
  }

  get revision() { return this.#revision; }

  // A missing or unreadable summary database must not trigger idle backoff.
  get hasRunning() { return this.#summaryCache?.idle !== true; }

  allHours() { return this.#hours; }

  resolveTitle(title) {
    const wanted = cleanTitle(title);
    if (!wanted) return null;
    const matches = [...this.#summaries.values()].filter(row => cleanTitle(row.title) === wanted);
    return matches.length === 1 ? matches[0].conversation_id : null;
  }

  snapshot(conversationId, now = Date.now(), includeHistory = true) {
    const summary = this.#summaries.get(conversationId);
    const record = this.#byId.get(conversationId);
    const today = localMidnight(now);
    const startOfWeek = localMidnight(now, 6);
    const days = [...this.#dayTotals].filter(([day]) => day >= startOfWeek && day <= today);
    const session = sessionView(record, summary);
    if (session) {
      const directory = join(dirname(this.#root), "conversations");
      Object.assign(session, timingView(record, summary, directory, conversationId, now));
    }
    const snapshot = {
      session,
      totals: {
        today: this.#dayTotals.get(today) ?? null,
        week: days.length ? days.reduce((total, [, value]) => total + value, 0) : null,
        all: this.#all,
      },
    };
    if (includeHistory) {
      const startOfHistory = localMidnight(now, 29);
      const currentHour = localHour(now);
      const hours = this.#hours.filter(({ time }) => time >= startOfHistory && time <= currentHour);
      snapshot.history = hours.filter(({ total }) => total !== null).map(({ time, total }) => ({ time, total }));
      snapshot.stats = hours.filter(({ time }) => time >= startOfWeek);
    }
    return snapshot;
  }
}
