const feedUrl = 'https://teapawt.org/_mohansolo/rss';
const translationUrl = 'https://api.mymemory.translated.net/get';
const maxFeedBytes = 128 * 1024;
const maxTranslationBytes = 500;
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function cachedMohanPost(value) {
  if (typeof value?.id !== 'string' || !/^\d{10,22}$/.test(value.id) ||
      !Number.isSafeInteger(value.postedAt) || value.postedAt <= 0 || value.postedAt > Date.now() + 60_000 ||
      typeof value.text !== 'string' || !value.text.trim() || value.text.length > maxFeedBytes) return null;
  const post = { id: value.id, postedAt: value.postedAt, text: value.text };
  if (typeof value.textZh === 'string' && value.textZh.trim() && value.textZh.length <= maxFeedBytes) {
    post.textZh = value.textZh;
  }
  return post;
}

function decodeEntities(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, key) => {
    if (!key.startsWith('#')) return entities[key.toLowerCase()];
    const point = key[1].toLowerCase() === 'x' ? Number.parseInt(key.slice(2), 16) : Number(key.slice(1));
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity;
  });
}

function feedField(item, name) {
  const value = item.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1].trim() ?? '';
  if (value.startsWith('<![CDATA[') && value.endsWith(']]>')) return value.slice(9, -3);
  return decodeEntities(value);
}

export function latestMohanPost(xml) {
  let latest = null;
  for (const [, item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const link = feedField(item, 'link');
    const id = /^https:\/\/teapawt\.org\/_mohansolo\/status\/(\d{10,22})$/.exec(link)?.[1];
    const postedAt = Date.parse(feedField(item, 'pubDate'));
    const description = feedField(item, 'description').split(/<hr\b[^>]*>|<blockquote\b/i, 1)[0];
    const body = decodeEntities(description.replace(/<[^>]+>/g, ' '));
    const text = (body.trim() || feedField(item, 'title')).replace(/\s+/g, ' ').trim();
    if (!id || !text || !Number.isFinite(postedAt)) continue;
    if (!latest || postedAt > latest.postedAt) {
      latest = { id, postedAt, text };
    }
  }
  return latest;
}

export async function readMohanActivity() {
  const response = await fetch(feedUrl, {
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
    headers: { accept: 'application/rss+xml' },
  });
  if (!response.ok || !response.body) throw new Error('Public RSS unavailable');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxFeedBytes) throw new Error('Public RSS exceeds size limit');
    chunks.push(chunk);
  }
  const latest = latestMohanPost(Buffer.concat(chunks, size).toString('utf8'));
  if (!latest) throw new Error('No matching posts in public RSS');
  return latest;
}

export async function translateMohanPost(text) {
  const source = Buffer.from(text);
  const truncated = source.length > maxTranslationBytes;
  const excerpt = truncated
    ? source.subarray(0, maxTranslationBytes).toString('utf8').replace(/\uFFFD$/, '').trimEnd()
    : text;
  const params = new URLSearchParams({ q: excerpt, langpair: 'en|zh-CN' });
  const response = await fetch(translationUrl + '?' + params, {
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) return null;
  const result = await response.json();
  const translated = result.responseData?.translatedText;
  if (Number(result.responseStatus) !== 200 || typeof translated !== 'string' || !/\p{Script=Han}/u.test(translated)) {
    return null;
  }
  const normalized = decodeEntities(translated).trim().replaceAll('配额', '额度');
  return truncated && !normalized.endsWith('…') ? normalized + '…' : normalized;
}
