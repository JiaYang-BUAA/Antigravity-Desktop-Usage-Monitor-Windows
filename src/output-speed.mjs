import { join } from "node:path";

// Read just the scalar and nested protobuf fields used by the speed metric.
// Length-delimited fields are views into the metadata, not copies.
function fields(bytes, wanted) {
  if (!(bytes instanceof Uint8Array)) throw new Error("Missing metadata");
  const result = new Map();
  let position = 0;
  function varint() {
    let value = 0;
    for (let shift = 0; shift < 70 && position < bytes.length; shift += 7) {
      const byte = bytes[position++];
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
    throw new Error("Invalid varint");
  }
  while (position < bytes.length) {
    const tag = varint();
    const key = Math.floor(tag / 8);
    const wire = tag % 8;
    if (!key || key > 0x1fffffff) throw new Error("Invalid field number");
    if (wire === 0) {
      const value = varint();
      if (wanted.includes(key)) result.set(key, value);
    } else {
      const length = wire === 2 ? varint() : wire === 1 ? 8 : wire === 5 ? 4 : -1;
      if (length < 0 || length > bytes.length - position) throw new Error("Invalid field length");
      const end = position + length;
      if (wire === 2 && wanted.includes(key)) result.set(key, bytes.subarray(position, end));
      position = end;
    }
  }
  return result;
}

function timestampMs(bytes) {
  const timestamp = fields(bytes, [1, 2]);
  const seconds = timestamp.get(1);
  const nanos = timestamp.get(2) ?? 0;
  if (!Number.isSafeInteger(seconds) || !Number.isInteger(nanos) || nanos < 0 || nanos >= 1e9) return NaN;
  return seconds * 1000 + nanos / 1e6;
}

// Metadata times are sub-second. The mirror alone only reports created_at
// to the second, so its timestamps cannot measure a short generation.
function stepTimes(query, id, step) {
  if (!step || step.at === null) return null;
  try {
    const row = query.get(step.index);
    if (!row) return null;
    // CortexStepMetadata: 1 createdAt, 6 viewableAt, 7 finishedGeneratingAt,
    // 9 modelUsage, 20 source step. Never read the conversation payload.
    const metadata = fields(row.metadata, [1, 6, 7, 9, 20]);
    const source = metadata.get(20);
    if (source) {
      const origin = fields(source, [2, 4]);
      const cascade = origin.get(4);
      if (cascade?.length && Buffer.from(cascade).toString("utf8").toLowerCase() !== id.toLowerCase()) return null;
      if (origin.has(2) && origin.get(2) !== step.index) return null;
    }
    const started = timestampMs(metadata.get(1));
    if (Math.floor(started / 1000) !== Math.floor(step.at / 1000)) return null;
    if (step.type === "USER_INPUT") return { started };
    const visible = metadata.has(6) ? timestampMs(metadata.get(6)) : null;
    const finished = metadata.has(7) ? timestampMs(metadata.get(7)) : null;
    if ((visible !== null && !(visible >= started)) ||
        (finished !== null && (!(finished > started) || finished < visible))) return null;
    if (!step.done) return visible === null ? null : { visible };
    // ModelUsage: output_tokens, thinking_output_tokens, response_output_tokens.
    const usage = fields(metadata.get(9), [3, 9, 10]);
    const output = usage.get(3);
    if (!Number.isSafeInteger(output) || output !== step.output || finished === null) return null;
    const split = usage.has(9) || usage.has(10);
    const response = usage.get(10) ?? 0;
    const thinking = usage.get(9) ?? 0;
    if (split && (!Number.isSafeInteger(response) || !Number.isSafeInteger(thinking)
      || response + thinking !== output)) return null;
    // Older builds may not separate reasoning. In that case only the whole
    // step average is available. Do not mix total tokens with a visible span.
    const estimated = !split || visible === null;
    const tokens = estimated ? output : response;
    const elapsed = finished - (estimated ? started : visible);
    return { index: step.index, visible, finished, tokens, elapsed, estimated };
  } catch {
    return null;
  }
}

// Newest first. Divide sums, never average individual rates: a burst lasting
// a few milliseconds must not weigh as much as a multi-second response.
const windowSize = 5;
function recentRate(valid) {
  for (let start = 0; start < valid.length; start++) {
    const estimated = valid[start].estimated;
    let tokens = 0, elapsed = 0;
    for (const step of valid.slice(start, start + windowSize)) {
      if (step.estimated !== estimated) break;
      tokens += step.tokens;
      elapsed += step.elapsed;
    }
    if (elapsed >= 500 && Number.isSafeInteger(tokens)) {
      return {speed: tokens * 1000 / elapsed, estimated, rateIndex: valid[start].index};
    }
  }
  return {speed: null, estimated: false};
}

function openStepQuery(directory, id) {
  let db;
  try {
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    db = new DatabaseSync(join(directory, id + ".db"), { readOnly: true });
    const query = db.prepare("SELECT metadata FROM steps WHERE idx = ? AND length(metadata) <= 4194304");
    return {query, close: () => db.close()};
  } catch {
    db?.close();
    return null;
  }
}

// Historical model comparisons require the visible token split. Mixing
// whole-step legacy estimates here would bias models with more reasoning.
export function openVisibleReader(directory, id) {
  const reader = openStepQuery(directory, id);
  if (!reader) return null;
  const {query, close} = reader;
  function read(steps) {
    let tokens = 0, elapsed = 0, count = 0;
    for (const step of steps) {
      const sample = stepTimes(query, id, step);
      if (!sample || sample.estimated || !(sample.tokens > 0 && sample.elapsed > 0)) continue;
      tokens += sample.tokens;
      elapsed += sample.elapsed;
      count++;
    }
    return {tokens, elapsed, count};
  }
  return {read, close};
}

// Only read the visible turn's timing metadata. A missing latest row is
// retried, but must not move the turn's end time back to a previous step.
export function readTurnTimes(directory, id, { user, first, last, recent }) {
  const reader = openStepQuery(directory, id);
  if (!reader) return null;
  try {
    const {query} = reader;
    const input = stepTimes(query, id, user);
    const earliest = stepTimes(query, id, first);
    const samples = [];
    let latest;
    for (const step of recent) {
      const sample = step === first ? earliest : stepTimes(query, id, step);
      if (step === last) latest = sample;
      if (!(sample?.tokens > 0 && sample.elapsed > 0)) continue;
      samples.push(sample);
      if (samples.length === windowSize) break;
    }
    return {
      started: input?.started ?? user?.at ?? null,
      visible: earliest?.visible ?? null,
      finished: latest?.finished ?? null,
      ...recentRate(samples),
      retry: Boolean((first && !earliest) || (last && !latest)),
    };
  } catch {
    return null;
  } finally {
    reader.close();
  }
}
