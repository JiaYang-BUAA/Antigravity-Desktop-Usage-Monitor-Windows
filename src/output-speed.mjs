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

export function readOutputSpeed(directory, id, step) {
  let db;
  try {
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    db = new DatabaseSync(join(directory, id + ".db"), { readOnly: true });
    const row = db.prepare("SELECT metadata FROM steps WHERE idx = ? AND length(metadata) <= 4194304").get(step.index);
    if (!row) return null;
    // Step metadata: 1 createdAt, 7 finishedGeneratingAt, 9 modelUsage, 20 source step.
    const metadata = fields(row.metadata, [1, 7, 9, 20]);
    const source = metadata.get(20);
    if (source) {
      const origin = fields(source, [2, 4]);
      const cascade = origin.get(4);
      if (cascade?.length && Buffer.from(cascade).toString("utf8").toLowerCase() !== id.toLowerCase()) return null;
      if (origin.has(2) && origin.get(2) !== step.index) return null;
    }
    const output = fields(metadata.get(9), [3]).get(3);
    const started = timestampMs(metadata.get(1));
    const elapsed = timestampMs(metadata.get(7)) - started;
    // The JSONL mirror reports creation time to the second. Match both time and token count.
    if (output !== step.output || Math.floor(started / 1000) !== Math.floor(step.at / 1000) ||
        !(elapsed > 0)) return null;
    return output * 1000 / elapsed;
  } catch {
    return null;
  } finally {
    db?.close();
  }
}
