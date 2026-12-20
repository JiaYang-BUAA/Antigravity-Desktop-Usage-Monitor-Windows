import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { setImmediate as yieldTurn } from "node:timers/promises";
import { readTurnTimes, openVisibleReader } from "./output-speed.mjs";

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
    startedAt: first.at,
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
  const session = {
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
  return { session, last, usage, intervals: withDuration.map(t => [t.startedAt, t.completedAt]) };
}

function sessionView(record, summary) {
  if (!record?.steps.length) return null;
  const activeInput = summary && (summary.status !== IDLE || summary.not_fully_idle)
    ? summary.last_user_input_step_index ?? -1 : null;
  const partial = record.truncated || summary?.step_count > record.steps.at(-1).index + 1;
  // A status change can finish a turn even if no more transcript bytes arrive.
  if (!record.view || record.view.activeInput !== activeInput || record.view.partial !== partial) {
    record.view = { activeInput, partial, ...summarizeSession(record.steps, activeInput, partial) };
  }
  return { ...record.view.session };
}

function latestTurn(steps) {
  const start = steps.findLastIndex(step => step.type === "USER_INPUT");
  const user = steps[start];
  const events = steps.slice(start + 1);
  const first = events.find(step => step.type === "PLANNER_RESPONSE");
  // Keep a bounded lookback for short calls and delayed metadata. A model
  // change inside the turn starts a separate speed window, even mid-call.
  const recent = [];
  let model;
  for (let i = events.length - 1; i >= 0 && recent.length < 10; i--) {
    const step = events[i];
    if (step.type !== "PLANNER_RESPONSE") continue;
    if (model === undefined) model = step.model;
    if (step.model !== model) break;
    if (step.done) recent.push(step);
    if (!user) break;
  }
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
  return { user, first: contiguous ? first : null, last: recent[0], recent, model, end, output };
}

function waitingForPrompt({user, end}, summary, active) {
  const latestInput = summary?.last_user_input_step_index ?? -1;
  return (user && !user.done) || latestInput > (user?.index ?? -1)
    || (active && latestInput < 0 && (summary.step_count > end.index + 1 || end.finalReply));
}

function timingView(record, summary, directory, id, now) {
  const { user, first, last, end, output } = record.turn;
  const active = Boolean(summary && (summary.status !== IDLE || summary.not_fully_idle));
  const values = {
    lastOutputSpeed: null, outputSpeedEstimated: false, turnOutputSpeed: null,
    firstTokenLatencyMs: null, firstTokenEstimated: false, speedRunning: active,
    turnOutputTokens: null, turnStartedAt: null,
  };
  // A newer user prompt can reach the summary before the JSONL mirror.
  // Never carry a previous turn's speed into the queued/new request.
  if (waitingForPrompt(record.turn, summary, active) || record.truncated || (!first && !last)) return values;
  if ((!record.timing || record.timing.retry) && (!record.retryAt || now >= record.retryAt || record.retryAt > now + 5000)) {
    record.timing = readTurnTimes(directory, id, record.turn);
    record.retryAt = now + 5000;
  }
  const timing = record.timing;
  if (timing?.speed != null && (!record.lastRate || timing.rateIndex > record.lastRate.index)) {
    record.lastRate = { speed: timing.speed, estimated: timing.estimated, index: timing.rateIndex,
      step: record.turn.recent.find(s => s.index === timing.rateIndex) };
  }
  values.lastOutputSpeed = record.lastRate?.speed ?? null;
  values.outputSpeedEstimated = record.lastRate?.estimated ?? false;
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
  const turn = latestTurn(steps);
  // Only a verified append can retain the same input object. Never carry a
  // cached speed through a rewritten log, a queued prompt or a model switch.
  const sameTurn = turn.user && turn.user === previous?.turn.user && turn.model === previous.turn.model
    && (!previous.lastRate || byIndex.get(previous.lastRate.index) === previous.lastRate.step);
  return { ...source, steps, truncated, cursor, turn, lastRate: sameTurn ? previous.lastRate : null };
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

// A workspace may contain several folders or no folder at all. Never send
// paths, opaque project identifiers or a guessed primary folder to the UI.
function projectName(uris) {
  if (typeof uris !== "string") return "";
  try {
    const paths = JSON.parse(uris);
    if (!Array.isArray(paths) || paths.length !== 1) return "";
    const uri = new URL(paths[0]);
    if (uri.protocol !== "file:") return "";
    const name = decodeURIComponent(uri.pathname.replace(/\/+$/, "").split("/").pop());
    return /[\\/:\x00-\x1f]/.test(name) ? "" : name.slice(0, 96);
  } catch { return ""; }
}

async function readSummaries(path, cache) {
  try {
    const signature = await summarySignature(path);
    if (signature && cache?.signature === signature && performance.now() < cache.until) return cache;
    databaseModule ??= import("node:sqlite");
    const { DatabaseSync } = await databaseModule;
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const schema = new Set(db.prepare("PRAGMA table_info(conversation_summaries)").all().map(r => r.name));
      const extra = ["nesting_depth", "agent_name", "workspace_uris", "last_modified_time", "battle_id"]
        .filter(key => schema.has(key)).map(key => ", " + key).join("");
      const rows = db.prepare("SELECT conversation_id, title, step_count, status, not_fully_idle, " +
        "parent_conversation_id, last_user_input_step_index" + extra + " FROM conversation_summaries").all();
      const summaries = new Map(rows.map(row => [row.conversation_id, row]));
      const children = new Map();
      for (const row of rows) {
        row.project = projectName(row.workspace_uris);
        delete row.workspace_uris;
        const parent = summaries.get(row.parent_conversation_id);
        // Forks can also carry parent_conversation_id. Explicit descending
        // agent links avoid counting those and make cycles impossible.
        row.child = Boolean(parent && !row.battle_id && cleanTitle(row.agent_name) &&
          Number.isSafeInteger(parent.nesting_depth) && parent.nesting_depth >= 0 &&
          row.nesting_depth === parent.nesting_depth + 1);
        if (!row.child) continue;
        const list = children.get(row.parent_conversation_id) ?? [];
        list.push(row.conversation_id);
        children.set(row.parent_conversation_id, list);
      }
      const idle = rows.every(row => row.status === IDLE && row.not_fully_idle === 0);
      // Never retain the sqlite connection or rely indefinitely on a file
      // timestamp. Active tasks bypass the cache to pick up status changes.
      return { summaries, children, idle, signature: idle ? signature : null, until: performance.now() + 15_000 };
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
  const ownSteps = ancestorSteps.size ? steps.filter(step => !ancestorSteps.has(stableStepKey(step))) : steps;
  const dayTotals = new Map();
  const hourTotals = new Map();
  let total = null;
  for (const step of ownSteps) {
    const { input, cache, output, at } = step;
    const hasCounts = input !== null || cache !== null || output !== null;
    if (!hasCounts && !(step.type === "PLANNER_RESPONSE" && step.done)) continue;
    const count = (input ?? 0) + (cache ?? 0) + (output ?? 0);
    if (hasCounts) total = (total ?? 0) + count;
    if (at === null) continue;
    const day = localMidnight(at);
    if (hasCounts) dayTotals.set(day, (dayTotals.get(day) ?? 0) + count);
    addHour(hourTotals, localHour(at), hasCounts ? count : null, step);
  }
  return { dayTotals, hourTotals, total, ownSteps };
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

function priorityIds(activeIds, records, before, summaries) {
  const ids = new Set(activeIds);
  const links = new Map();
  for (const [id, row] of summaries) {
    const old = before.get(id);
    if (!old || row.status !== IDLE || row.not_fully_idle !== 0 || row.status !== old.status ||
        row.not_fully_idle !== old.not_fully_idle || row.last_modified_time !== old.last_modified_time ||
        row.last_user_input_step_index !== old.last_user_input_step_index ||
        row.step_count !== old.step_count || row.parent_conversation_id !== old.parent_conversation_id) ids.add(id);
    if (row.parent_conversation_id) {
      const family = links.get(row.parent_conversation_id) ?? [];
      family.push(id);
      links.set(row.parent_conversation_id, family);
    }
  }
  for (const [id, record] of records) {
    if (record.retryRead || record.truncated || (before.has(id) && !summaries.has(id))) ids.add(id);
  }
  // New members are visited by Set iteration. Include the whole affected
  // family, even if the child append beats the parent status update.
  for (const id of ids) {
    const parent = summaries.get(id)?.parent_conversation_id;
    if (parent) ids.add(parent);
    for (const child of links.get(id) ?? []) ids.add(child);
  }
  // Unlike readdir, window and database IDs are not trusted filenames.
  return [...ids].filter(id => typeof id === "string" && /^[a-zA-Z0-9_-]{1,160}$/.test(id));
}

function unionDuration(spans) {
  if (!spans.length) return null;
  let end = -Infinity, total = 0;
  for (const [a, b] of spans.sort((l, r) => l[0] - r[0])) {
    total += Math.max(0, b - Math.max(a, end));
    end = Math.max(end, b);
  }
  return total;
}

function sumKnown(items, field) {
  let result = null;
  for (const item of items) {
    if (Number.isFinite(item[field])) result = (result ?? 0) + item[field];
  }
  return result;
}

function mergeUsage(items) {
  const input = sumKnown(items, "input"), cache = sumKnown(items, "cache");
  const complete = items.every(item => item.complete);
  return {input, cache, complete, output:sumKnown(items, "output"), tokens:sumKnown(items, "tokens"),
    cacheRate: complete && input > 0 ? cache / input * 100 : null};
}

// Agent transcripts usually begin with a SYSTEM_MESSAGE instead of a
// USER_INPUT. Use the first task event solely as the timing anchor.
function agentRecord(record) {
  if (record.totals.agent) return record.totals.agent;
  const steps = record.totals.ownSteps;
  if (!steps.length) return null;
  const first = steps[0];
  const anchor = first.type === "SYSTEM_MESSAGE" ? {...first, type:"USER_INPUT"} : first;
  const turn = latestTurn([anchor, ...steps.slice(1)]);
  return record.totals.agent = {
    turn, truncated:record.truncated, usage:summarizeUsage(steps),
    compactions:steps.filter(s => s.compacted).length,
    start:anchor.type === "USER_INPUT" && anchor.done ? anchor.at : null,
    gap:steps.length !== steps.at(-1).index - first.index + 1,
  };
}

function alignedAgents(parts, begin, end) {
  if (!Number.isFinite(begin) || !Number.isFinite(end) || end < begin) return null;
  const result = [];
  for (const item of parts) {
    if ((item.end !== null && item.end < begin) || (item.start !== null && item.start > end)) continue;
    // No explicit spawn call ID exists in the mirror. Don't attribute a
    // task that straddles two prompts or lacks a reliable boundary.
    if (item.start === null || item.end === null || item.start < begin || item.end > end ||
        item.start > item.end || item.partial) return null;
    result.push(item);
  }
  return result;
}

function agentGroups(id, record, session, children, records, summaries, directory, now) {
  const main = {...session};
  const ids = [...(children.get(id) ?? [])];
  if (!ids.length) return {main, children:null, count:0, combined:main};
  const parts = [];
  for (const childId of ids) {
    ids.push(...(children.get(childId) ?? []));
    const child = records.get(childId);
    const data = child && agentRecord(child);
    if (!data) continue;
    const status = summaries.get(childId);
    const {end} = data.turn;
    const running = status.status !== IDLE || Boolean(status.not_fully_idle);
    const finished = end.finalReply || (end.type === "ERROR_MESSAGE" && end.done);
    parts.push({
      id:childId, status, data, running, start:data.start,
      end:running ? now : finished ? end.completedAt ?? end.at : null,
      partial:child.truncated || data.gap || status.step_count > end.index + 1,
    });
  }
  const incomplete = parts.length !== ids.length || parts.some(p => p.partial);
  const usages = parts.map(p => p.data.usage);
  const childUsage = mergeUsage(usages);
  const combinedUsage = mergeUsage([record.view.usage, ...usages]);
  const compactions = sumKnown(parts.map(p => p.data), "compactions");
  const spans = parts.filter(p => !p.running && p.start !== null && p.end !== null && p.end >= p.start)
    .map(p => [p.start, p.end]);
  const {last} = record.view;
  const previous = !incomplete && last ? alignedAgents(parts, last.startedAt, last.completedAt) : null;
  const previousUsage = previous?.map(p => p.data.usage);
  const childLast = previousUsage?.length ? mergeUsage(previousUsage) : null;
  const combinedLast = previousUsage && last.tokens != null ? mergeUsage([last, ...previousUsage]) : null;
  const sub = {
    totalTokens:childUsage.tokens, inputTokens:childUsage.input, outputTokens:childUsage.output,
    cacheReadTokens:childUsage.cache, cacheRate:incomplete ? null : childUsage.cacheRate,
    lastTokens:childLast?.tokens ?? null, lastCacheRate:childLast?.cacheRate ?? null,
    lastCompletedAt:childLast ? last.completedAt : null, compactions,
    executionMs:unionDuration(spans), executionEstimated:spans.length > 0,
    partial:incomplete || !childUsage.complete, model:null,
    speedRunning:false, lastOutputSpeed:null, outputSpeedEstimated:false,
    turnOutputSpeed:null, turnOutputTokens:null, turnStartedAt:null,
    firstTokenLatencyMs:null, firstTokenEstimated:false,
  };
  const combined = {
    ...main, totalTokens:combinedUsage.tokens, inputTokens:combinedUsage.input, outputTokens:combinedUsage.output,
    cacheReadTokens:combinedUsage.cache, cacheRate:incomplete ? null : combinedUsage.cacheRate,
    lastTokens:combinedLast?.tokens ?? null, lastCacheRate:combinedLast?.cacheRate ?? null,
    compactions:main.compactions === null || compactions === null ? null : main.compactions + compactions,
    executionMs:unionDuration([...record.view.intervals, ...spans]),
    executionEstimated:main.executionEstimated || spans.length > 0,
    partial:main.partial || sub.partial,
  };
  const {user, end} = record.turn;
  const finish = main.speedRunning ? now : end.finalReply ? end.completedAt ?? record.timing?.finished ?? end.at :
    end.type === "ERROR_MESSAGE" && end.done ? end.completedAt ?? end.at : null;
  const waiting = record.truncated || waitingForPrompt(record.turn, summaries.get(id), main.speedRunning);
  const current = !incomplete && user && !waiting ? alignedAgents(parts, user.at, finish) : null;
  if (current === null) {
    combined.turnOutputTokens = combined.turnStartedAt = combined.turnOutputSpeed = null;
  } else if (current.length) {
    // Only inspect timing metadata for the newest relevant child, never
    // open every child's database on each poll or sum concurrent rates.
    const newest = current.reduce((a,b) => (a.data.turn.last?.at ?? a.start) > (b.data.turn.last?.at ?? b.start) ? a : b);
    const rate = timingView(newest.data, newest.status, directory, newest.id, now);
    sub.model = newest.data.turn.model ?? null;
    sub.lastOutputSpeed = rate.lastOutputSpeed;
    sub.outputSpeedEstimated = rate.outputSpeedEstimated;
    sub.firstTokenLatencyMs = rate.firstTokenLatencyMs;
    sub.firstTokenEstimated = rate.firstTokenEstimated;
    if (sub.lastOutputSpeed !== null && (main.lastOutputSpeed === null ||
        newest.data.lastRate?.step?.at > record.lastRate?.step?.at)) {
      combined.lastOutputSpeed = sub.lastOutputSpeed;
      combined.outputSpeedEstimated = sub.outputSpeedEstimated;
    }
    sub.speedRunning = current.some(p => p.running);
    const duration = unionDuration(current.map(p => [p.start, p.end]));
    const outputs = current.map(p => p.data.usage);
    const output = outputs.every(u => u.complete && u.output !== null) ? sumKnown(outputs, "output") : null;
    if (duration >= 1000 && output > 0) {
      sub.turnOutputTokens = output;
      sub.turnStartedAt = sub.speedRunning ? now - duration : null;
      sub.turnOutputSpeed = output * 1000 / duration;
    }
    if (main.turnStartedAt !== null && main.turnOutputTokens !== null && output !== null) {
      const elapsed = finish - main.turnStartedAt;
      combined.turnOutputTokens = main.turnOutputTokens + output;
      combined.turnOutputSpeed = elapsed >= 1000 ? combined.turnOutputTokens * 1000 / elapsed : null;
    } else {
      combined.turnOutputTokens = combined.turnStartedAt = combined.turnOutputSpeed = null;
    }
  }
  return {main, children:sub, combined, count:ids.length};
}

function calendarDay(time) {
  const date = new Date(time);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")].join("-");
}

// Reuse immutable normalized steps and the exact same inheritance filter
// as the global counters. Never persist per-conversation attribution.
function aggregateBreakdown(records, summaries, start, end) {
  const rows = [], hours = new Map();
  const models = new Map(), days = new Map();
  function add(target, input, cache, output) {
    target.total += (input ?? 0) + (cache ?? 0) + (output ?? 0);
    target.input = target.input === null || input === null ? null : target.input + input;
    target.cache = target.cache === null || cache === null ? null : target.cache + cache;
    target.output = target.output === null || output === null ? null : target.output + output;
  }
  for (const [id, record] of records) {
    const summary = summaries.get(id);
    const byDay = new Map();
    for (const step of record.totals.ownSteps) {
      const {at, input, cache, output} = step;
      if (at === null || at < start || at >= end) continue;
      if (input === null && cache === null && output === null) continue;
      // Only retain normalized names and date labels for this one aggregation.
      let model = models.get(step.model);
      if (model === undefined) {
        model = cleanTitle(step.model) || null;
        models.set(step.model, model);
      }
      const time = localHour(at);
      let day = days.get(time);
      if (day === undefined) {
        day = calendarDay(at);
        days.set(time, day);
      }
      const dayKey = day + "|" + (model ?? ""), hourKey = time + "|" + (model ?? "");
      let daily = byDay.get(dayKey);
      if (!daily) {
        daily = {day, id, title:cleanTitle(summary?.title).slice(0, 160), model,
          project:summary?.project ?? "", child:summary?.child === true, total:0, input:0, cache:0, output:0};
        byDay.set(dayKey, daily);
      }
      let hourly = hours.get(hourKey);
      if (!hourly) {
        hourly = {time, model, total:0, input:0, cache:0, output:0};
        hours.set(hourKey, hourly);
      }
      add(daily, input, cache, output);
      add(hourly, input, cache, output);
    }
    for (const row of byDay.values()) rows.push(Object.freeze(row));
  }
  return Object.freeze({
    rows: Object.freeze(rows.sort((a, b) => b.day.localeCompare(a.day) || b.total - a.total)),
    hours: Object.freeze([...hours.values()].sort((a,b) => a.time - b.time).map(Object.freeze)),
  });
}

// SQLite may reuse WAL frames before Windows publishes a new mtime.
// Only cache a stable, checkpointed file. A missing file, active journal
// or failed stat must fall back to a fresh reader. No handles are cached.
function speedStamp(file) {
  try {
    const options = {bigint:true, throwIfNoEntry:false};
    const main = statSync(file,options);
    if (!main || statSync(file + "-journal",options)) return null;
    const wal = statSync(file + "-wal",options);
    return wal?.size ? null : signature(main) + "/" + (wal ? signature(wal) : "");
  } catch {
    return null;
  }
}

export class SessionStore {
  #root;
  #summaries = new Map();
  #children = new Map();
  #summaryCache;
  #byId = new Map();
  #dayTotals = new Map();
  #hours = Object.freeze([]);
  #revision = 0;
  #breakdownRevision = 0;
  #breakdowns = new Map();
  #speedBatches = new WeakMap();
  #nextFullScan = 0;
  #all = null;
  #timeZone;
  #refreshing;

  constructor(root = DEFAULT_ROOT) {
    this.#root = resolve(root);
  }

  refresh({activeIds} = {}) {
    if (!this.#refreshing) {
      this.#refreshing = this.#read(activeIds).finally(() => { this.#refreshing = null; });
    }
    return this.#refreshing;
  }

  async #read(activeIds) {
    const summariesPath = join(dirname(this.#root), "conversation_summaries.db");
    const cache = await readSummaries(summariesPath, this.#summaryCache);
    const nextSummaries = cache?.summaries ?? this.#summaries;
    const now = performance.now();
    const full = !activeIds || !cache || !this.#summaryCache || now >= this.#nextFullScan;
    let ids;
    if (full) {
      try {
        ids = (await readdir(this.#root, { withFileTypes:true })).filter(e => e.isDirectory()).map(e => e.name);
      } catch (error) {
        if (error.code !== "ENOENT") {
          this.#summaryCache = null;
          return;
        }
        ids = [];
      }
      this.#nextFullScan = now + 30_000;
    } else {
      ids = priorityIds(activeIds, this.#byId, this.#summaries, nextSummaries);
    }
    const current = full ? new Map() : new Map(this.#byId);
    // Limit concurrent reads so a first run against a large profile does not exhaust open handles.
    for (let offset = 0; offset < ids.length; offset += 16) {
      const batch = ids.slice(offset, offset + 16);
      await Promise.all(batch.map(async id => {
        const previous = this.#byId.get(id);
        try {
          const source = await findTranscript(join(this.#root, id));
          if (!source) { current.delete(id); return; }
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
    if (!reuseTotals || (nextSummaries !== this.#summaries && [...nextSummaries].some(([id, row]) => {
      const old = this.#summaries.get(id);
      return old?.title !== row.title || old?.project !== row.project || old?.child !== row.child;
    }))) {
      this.#breakdownRevision++;
      this.#breakdowns.clear();
    }
    this.#summaryCache = cache;
    if (cache) this.#children = cache.children;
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
  get breakdownRevision() { return this.#breakdownRevision; }

  // A missing or unreadable summary database must not trigger idle backoff.
  get hasRunning() { return this.#summaryCache?.idle !== true; }

  allHours() { return this.#hours; }

  breakdown(start = -Infinity, end = Infinity) {
    const key = start + "/" + end;
    if (!this.#breakdowns.has(key)) {
      if (this.#breakdowns.size >= 4) this.#breakdowns.delete(this.#breakdowns.keys().next().value);
      this.#breakdowns.set(key, aggregateBreakdown(this.#byId, this.#summaries, start, end));
    }
    return this.#breakdowns.get(key);
  }

  // One read-only statement per conversation, never a transaction across
  // yields. The reader closes on success, cancellation and exceptions.
  async modelSpeed(model, start = -Infinity, end = Infinity, signal) {
    signal?.throwIfAborted();
    const wanted = cleanTitle(model);
    if (!wanted || !(start < end)) return {speed:null, count:0};
    const directory = join(dirname(this.#root), "conversations");
    const records = [...this.#byId].map(([id, record]) => [id, record.totals.ownSteps]);
    let tokens = 0, elapsed = 0, count = 0, inspected = 0;
    for (const [id, steps] of records) {
      const batch = [];
      let reader, stamp, cached;
      const file = join(directory, id + ".db");
      const pending = [];
      try {
        for (let i = 0; i < steps.length; i++) {
          const step = steps[i];
          if (step.type === "PLANNER_RESPONSE" && step.done && step.output > 0 &&
              step.at !== null && step.at >= start && step.at < end && cleanTitle(step.model) === wanted) {
            batch.push(step);
          }
          const flush = batch.length === 32 || (batch.length && i === steps.length - 1);
          if (++inspected < 2048 && !flush) continue;
          inspected = 0;
          await yieldTurn();
          signal?.throwIfAborted();
          if (!flush) continue;
          if (stamp === undefined) {
            stamp = speedStamp(file);
            const previous = this.#speedBatches.get(steps);
            if (stamp && previous?.stamp === stamp) cached = previous.batches;
            else if (previous) this.#speedBatches.delete(steps);
          }
          // Each immutable ownSteps array has unique indices. Exact index
          // lists also distinguish partial batches on custom date boundaries.
          const key = stamp && batch.map(item => item.index).join(",");
          let sample = cached?.get(key);
          if (!sample) {
            reader ??= openVisibleReader(directory, id);
            if (!reader) break;
            sample = reader.read(batch);
            // Never cache an incomplete result, e.g. a late metadata row.
            if (stamp && sample.count === batch.length && pending.length < 32) pending.push([key,sample]);
          }
          batch.length = 0;
          tokens += sample.tokens;
          elapsed += sample.elapsed;
          count += sample.count;
        }
      } finally {
        reader?.close();
      }
      if (pending.length && stamp === speedStamp(file)) {
        const batches = cached ?? new Map();
        for (const [key, sample] of pending) {
          if (batches.size >= 32) batches.delete(batches.keys().next().value);
          batches.set(key,sample);
        }
        this.#speedBatches.set(steps,{stamp,batches});
      }
    }
    signal?.throwIfAborted();
    return {speed:elapsed >= 500 && Number.isSafeInteger(tokens) ? tokens * 1000 / elapsed : null, count};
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
      const directory = join(dirname(this.#root), "conversations");
      Object.assign(session, timingView(record, summary, directory, conversationId, now));
      session.agents = agentGroups(conversationId, record, session, this.#children, this.#byId, this.#summaries, directory, now);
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
