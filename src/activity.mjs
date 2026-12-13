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
  // Older builds stored only a translated excerpt ending in an ellipsis.
  // Keep the original post visible until the next successful full translation.
  const excerpt = Buffer.byteLength(post.text) > maxTranslationBytes &&
    typeof value.textZh === 'string' && value.textZh.endsWith('…') && !post.text.endsWith('…');
  if (!excerpt && typeof value.textZh === 'string' && value.textZh.trim() && value.textZh.length <= maxFeedBytes) {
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
    const body = decodeEntities(description.replace(/<br\b[^>]*>/gi, '\n')
      .replace(/<\/(?:p|div|li)>/gi, '\n\n').replace(/<[^>]+>/g, ''));
    const text = (body.trim() || feedField(item, 'title')).replace(/\r\n?/g, '\n')
      .replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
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

function translationParts(text) {
  const parts = [];
  // Keep hard breaks and links out of the translation service. Prefer whole
  // sentences and words. The provider's limit is in UTF-8 bytes.
  for (let line of text.split(/(\n+|https?:\/\/\S+)/gi)) {
    if (!line) continue;
    if (/^(?:\n|https?:\/\/)/i.test(line)) { parts.push(line); continue; }
    while (line) {
      let bytes = 0, end = 0, sentence = 0, word = 0;
      for (const char of line) {
        bytes += Buffer.byteLength(char);
        if (bytes > maxTranslationBytes) break;
        end += char.length;
        if (/\s/.test(char)) word = end;
        if (/[.!?。！？]/.test(char) && /\s/.test(line[end])) sentence = end;
      }
      const boundary = end === line.length ? end : sentence || word || end;
      const chunk = line.slice(0, boundary);
      line = line.slice(boundary);
      if (!/[a-z]/i.test(chunk)) { parts.push(chunk); continue; }
      const phrase = chunk.trim();
      const offset = chunk.indexOf(phrase);
      parts.push(chunk.slice(0, offset), {phrase}, chunk.slice(offset + phrase.length));
    }
  }
  return parts;
}

async function translatePhrase(phrase, signal) {
  const params = new URLSearchParams({ q: phrase, langpair: 'en|zh-CN' });
  const response = await fetch(translationUrl + '?' + params, {
    credentials: 'omit',
    redirect: 'error',
    signal,
  });
  if (!response.ok) return null;
  const result = await response.json();
  const translated = result.responseData?.translatedText;
  if (Number(result.responseStatus) !== 200 || typeof translated !== 'string' || !translated.trim() || translated.length > maxFeedBytes) {
    return null;
  }
  return /\p{Script=Han}/u.test(translated) ? decodeEntities(translated).trim().replaceAll('配额', '额度') : phrase;
}

export async function translateMohanPost(text) {
  if (!text || Buffer.byteLength(text) > maxFeedBytes) return null;
  const parts = translationParts(text);
  const phrases = [...new Set(parts.filter(part => part.phrase).map(part => part.phrase))];
  // Bound network work even for malformed feeds. A failed batch must not
  // replace the original text with a partial translation in the disk cache.
  if (!phrases.length || phrases.length > 64) return null;
  const signal = AbortSignal.timeout(10000);
  const translations = new Map();
  try {
    for (let i = 0; i < phrases.length; i += 2) {
      const batch = phrases.slice(i, i + 2);
      const results = await Promise.all(batch.map(phrase => translatePhrase(phrase, signal)));
      if (results.some(value => !value)) return null;
      batch.forEach((phrase, index) => translations.set(phrase, results[index]));
    }
  } catch { return null; }
  const result = parts.map(part => translations.get(part.phrase) ?? part).join('');
  return result !== text && result.length <= maxFeedBytes ? result : null;
}
