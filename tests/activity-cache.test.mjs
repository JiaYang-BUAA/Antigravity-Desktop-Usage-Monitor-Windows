import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadState, saveState } from '../src/state.mjs';
import { cachedMohanPost, latestMohanPost, translateMohanPost } from '../src/activity.mjs';

test('post extraction keeps paragraphs and line breaks without quoted posts or markup', () => {
  const post = latestMohanPost(`<item><link>https://teapawt.org/_mohansolo/status/123456789012</link>
    <pubDate>Mon, 30 Nov 2026 11:00:00 GMT</pubDate>
    <description><![CDATA[<p>First<br/>Second &amp; last</p>
    <p>Next <b>part</b>.</p><blockquote>quoted</blockquote>]]></description></item>`);
  assert.equal(post.text,'First\nSecond & last\n\nNext part.');
});

test('legacy excerpt cache is eligible for full translation, full articles remain cached', () => {
  const post = {id:'123456789012', postedAt:Date.now(), text:'en '.repeat(180)};
  assert.deepEqual(cachedMohanPost({...post, textZh:'之前截断的文本…'}), post);
  assert.equal(cachedMohanPost({...post, textZh:'全文\n\n完'}).textZh, '全文\n\n完');
});

test('translation respects UTF-8 boundaries, keeps links and paragraphs, and deduplicates phrases', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url,options) => {
    const q = new URL(url).searchParams.get('q');
    calls.push(q);
    assert.equal(options.credentials,'omit');
    return Response.json({responseStatus:200,responseData:{translatedText:'配额' + calls.length}});
  });
  const long = 'a' + '🌱'.repeat(125) + 'b';
  const result = await translateMohanPost('Quota\n\n' + long + '\nQuota https://example.org/path');
  assert.equal(result,'额度1\n\n额度2额度3\n额度1 https://example.org/path');
  assert.equal(calls[0],'Quota');
  assert.equal(calls.slice(1).join(''),long);
  assert.ok(calls.every(text => Buffer.byteLength(text) <= 500));
});

test('a failed translation never caches a partial post', async t => {
  t.mock.method(globalThis, 'fetch', async url => new URL(url).searchParams.get('q') === 'one'
    ? Response.json({responseStatus:200,responseData:{translatedText:'一'}})
    : new Response(null,{status:429}));
  assert.equal(await translateMohanPost('one\ntwo'),null);
});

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
