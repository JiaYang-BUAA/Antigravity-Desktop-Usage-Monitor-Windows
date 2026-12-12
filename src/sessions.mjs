import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { readOutputSpeed } from "./output-speed.mjs";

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

async function findTranscript(dir) {
  let empty = null;
  for (const name of [FULL_LOG, COMPACT_LOG]) {
    const file = join(dir, ".system_generated", "logs", name);
    try {
      const info = await stat(file);
      if (!info.isFile()) continue;
      const source = { file, signature: signature(info) };
      if (info.size) return source;
      empty ??= source;
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
    }
  }
  return empty;
}

function signature(info) {
  return [info.ino, info.size, info.mtimeMs, info.ctimeMs].join(":");
}

async function readTranscript(source) {
  const stream = createReadStream(source.file, { encoding: "utf8" });
  const input = createInterface({ input: stream, crlfDelay: Infinity });
  const byIndex = new Map();
  let truncated = false;
  for await (const line of input) {
    if (line.trim().length === 0) continue;
    try {
      const step = normalizeStep(JSON.parse(line.replace(/^\uFEFF/, "")));
      if (step) byIndex.set(step.index, step);
      else truncated = true;
    } catch {
      truncated = true;
    }
  }
  if (signature(await stat(source.file)) !== source.signature) return null;
  const steps = [...byIndex.values()].sort((a, b) => a.index - b.index);
  const lastPlanner = steps.findLast(step => step.type === "PLANNER_RESPONSE" && step.done);
  return { ...source, steps, truncated, lastPlanner };
}

async function readSummaries(path) {
  try {
    await stat(path);
    databaseModule ??= import("node:sqlite");
    const { DatabaseSync } = await databaseModule;
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const rows = db.prepare(
        "SELECT conversation_id, title, step_count, status, not_fully_idle, parent_conversation_id, last_user_input_step_index FROM conversation_summaries",
      ).all();
      return new Map(rows.map(row => [row.conversation_id, row]));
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
  #byId = new Map();
  #dayTotals = new Map();
  #hourTotals = new Map();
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
      readSummaries(summariesPath),
    ]);
    const found = foundDirectories.status === "fulfilled";
    if (!found && foundDirectories.reason.code !== "ENOENT") return;
    const nextSummaries = summaries.status === "fulfilled" && summaries.value !== null
      ? summaries.value : this.#summaries;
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
          let record = unchanged ? previous : await readTranscript(source) ?? previous;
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
    this.#hourTotals = hourTotals;
    return true;
  }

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
      const step = record.lastPlanner;
      // Each record is replaced when its transcript changes. Retry missing or delayed
      // SQLite metadata while the conversation is visible without polling the whole DB.
      if (step?.output > 0 && step.at !== null && record.speed == null &&
        (!record.retrySpeedAt || now >= record.retrySpeedAt || record.retrySpeedAt > now + 5000)) {
        const directory = join(dirname(this.#root), "conversations");
        record.speed = readOutputSpeed(directory, conversationId, step);
        record.retrySpeedAt = now + 5000;
      }
      session.lastOutputSpeed = record.speed ?? null;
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
      const hours = [...this.#hourTotals]
        .filter(([time]) => time >= startOfHistory && time <= currentHour)
        .sort(([a], [b]) => a - b);
      snapshot.history = hours.filter(([, bucket]) => bucket.total !== null)
        .map(([time, { total }]) => ({ time, total }));
      snapshot.stats = hours.filter(([time]) => time >= startOfWeek)
        .map(([time, bucket]) => ({ time, ...bucket }));
    }
    return snapshot;
  }
}
