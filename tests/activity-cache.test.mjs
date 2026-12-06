import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadState, saveState } from '../src/state.mjs';

test('restores the last public post and its translation across restarts without a network request', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ag-activity-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const data = await loadState(directory);
  assert.equal(data.activityPost, null);
  const post = {id:'123456789012', postedAt:Date.now(), text:'Public post', textZh:'公开动态'};
  await saveState(directory, {...data, activityPost:post});
  assert.deepEqual((await loadState(directory)).activityPost, post);
  await saveState(directory, {...data, settings:{language:'zh'}, activityPost:{...post, id:'invalid'}});
  const restored = await loadState(directory);
  assert.equal(restored.activityPost, null);
  assert.deepEqual(restored.settings, {language:'zh'});
});
