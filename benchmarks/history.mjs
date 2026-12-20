// Deterministic local workload. Never point this at a real Antigravity profile.
import { DatabaseSync } from "node:sqlite";
import { join, resolve } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { SessionStore } from "../src/sessions.mjs";

const day = 86400000;
const epoch = Date.UTC(2026, 0, 1);
const [mode, folder] = process.argv.slice(2);
if (!folder || !["make", "measure", "charts"].includes(mode)) throw Error("Pass make, measure or charts and a synthetic data directory");
const base = resolve(folder);
const marker = join(base,"synthetic-v1");
const conversations = join(base, "conversations");
const root = join(base, "brain");

function int(n) {
  const bytes = [];
  while (n >= 128) {
    bytes.push(128 + n % 128);
    n = Math.floor(n / 128);
  }
  return [...bytes,n];
}
function field(key, bytes) {
  return [...int(key * 8 + 2), ...int(bytes.length), ...bytes];
}
const stamp = s => [8, ...int(s)];

async function generate() {
  await mkdir(base);
  await mkdir(conversations);
  for (let j=0; j<64; j++) {
    const id = "synthetic-" + j;
    const path = join(root,id,".system_generated","logs");
    await mkdir(path,{recursive:true});
    const db = new DatabaseSync(join(conversations,id+".db"));
    const log = [];
    try {
      db.exec("CREATE TABLE steps (idx INTEGER PRIMARY KEY, metadata BLOB); BEGIN");
      const add = db.prepare("INSERT INTO steps VALUES (?,?)");
      const length = j % 8 === 0 ? 256 : j % 4 === 0 ? 85 : 23;
      for(let i=0;i<length;i++) {
        const model = (i+j)%5 === 0 ? "model-b" : "model-a";
        const s = (epoch + (j%30)*day)/1000 + i*60;
        const response = 30+(i*7+j)%100;
        const duration = 2+i%3;
        const row = {step_index:i,status:"DONE",type:"PLANNER_RESPONSE",model,
          created_at:new Date(s*1000).toISOString(),input_tokens:400+i,cache_read_tokens:10000+j,
          output_tokens:response+21};
        log.push(JSON.stringify(row));
        const split = i%43 === 42 ? [] : [72,21,80,...int(response)];
        add.run(i,Buffer.from([...field(1,stamp(s)), ...field(6,stamp(s+1)),
          ...field(7,stamp(s+duration)), ...field(9,[24,...int(response+21),...split]),
          ...field(20,field(4,Buffer.from(id))), ...field(25,new Array(320).fill(0))]));
      }
      db.exec("COMMIT");
    } finally { db.close(); }
    await writeFile(join(path,"transcript_full.jsonl"),log.join("\n")+"\n");
  }
  await writeFile(marker,"synthetic");
}

async function measure() {
  if (await readFile(marker,"utf8") !== "synthetic") throw Error("Expected synthetic data");
  const store = new SessionStore(root);
  await store.refresh();
  const result = [];
  const end = epoch+30*day;
  const digest = createHash("sha256");
  if (mode === "charts") {
    for(let pass=0;pass<12;pass++) for(const days of [1,7,14,21,30,90]) {
      const {rows,hours} = store.breakdown(end-days*day,end);
      digest.update(JSON.stringify([rows,hours]));
    }
  } else {
    for (const days of [7,30,90,30,7,30]) {
      const start = end-days*day;
      const {rows,hours} = store.breakdown(start,end);
      digest.update(JSON.stringify([rows,hours]));
      for(const model of ["model-a","model-b"]) {
        const {speed,count} = await store.modelSpeed(model,start,end);
        result.push([days,model,speed,count]);
      }
    }
  }
  console.log(JSON.stringify([result,digest.digest("hex")]));
}
if(mode === "make") await generate();
else await measure();
