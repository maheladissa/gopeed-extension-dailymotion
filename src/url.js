/**
 * Strips any `#...` fragment from a URL (e.g. Dailymotion's `#cell=cf3`).
 */
export function stripUrlFragment(url) {
  if (typeof url !== 'string') {
    return '';
  }
  const hashIndex = url.indexOf('#');
  return hashIndex === -1 ? url : url.slice(0, hashIndex);
}

/**
 * Resolves a potentially relative URI against a base URL.
 */
export function resolveRelativeUrl(baseUrl, targetUrl) {
  if (!targetUrl) {
    return '';
  }
  if (/^https?:\/\//i.test(targetUrl)) {
    return targetUrl;
  }
  if (targetUrl.startsWith('//')) {
    const schemeMatch = typeof baseUrl === 'string' && baseUrl.match(/^(https?:)/i);
    return (schemeMatch ? schemeMatch[1] : 'https:') + targetUrl;
  }
  const originMatch = typeof baseUrl === 'string' && baseUrl.match(/^(https?:\/\/[^/?#]+)/i);
  const origin = originMatch ? originMatch[1] : 'https://www.dailymotion.com';
  if (targetUrl.startsWith('/')) {
    return origin + targetUrl;
  }
  const basePath = (baseUrl || origin + '/').split(/[?#]/)[0];
  const lastSlash = basePath.lastIndexOf('/');
  const prefix = lastSlash !== -1 ? basePath.slice(0, lastSlash + 1) : origin + '/';

  // Normalize `./` and `../` segments
  const combined = prefix + targetUrl;
  const protoMatch = combined.match(/^(https?:\/\/[^/]+)(\/.*)$/i);
  if (!protoMatch) {
    return combined;
  }
  const hostPrefix = protoMatch[1];
  const rawSegments = protoMatch[2].split('/');
  const resolved = [];
  for (const seg of rawSegments) {
    if (seg === '' || seg === '.') {
      continue;
    }
    if (seg === '..') {
      if (resolved.length > 0) {
        resolved.pop();
      }
    } else {
      resolved.push(seg);
    }
  }
  const trailingSlash = protoMatch[2].endsWith('/') ? '/' : '';
  return hostPrefix + '/' + resolved.join('/') + trailingSlash;
}

function parseQueryString(query) {
  const params = {};
  if (!query) {
    return params;
  }
  const cleaned = query.startsWith('?') ? query.slice(1) : query;
  if (!cleaned) {
    return params;
  }
  for (const part of cleaned.split('&')) {
    if (!part) {
      continue;
    }
    const eqIndex = part.indexOf('=');
    const rawKey = eqIndex === -1 ? part : part.slice(0, eqIndex);
    const rawVal = eqIndex === -1 ? '' : part.slice(eqIndex + 1);
    try {
      const key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
      const val = decodeURIComponent(rawVal.replace(/\+/g, ' '));
      if (key) {
        params[key] = val;
      }
    } catch {
      if (rawKey) {
        params[rawKey] = rawVal;
      }
    }
  }
  return params;
}

function parseBasicUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return null;
  }
  let input = rawUrl.trim();
  if (!input) {
    return null;
  }
  if (input.startsWith('//')) {
    input = 'https:' + input;
  }
  const match = input.match(/^(https?):\/\/([^/?#]+)(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i);
  if (!match) {
    return null;
  }
  const protocol = match[1].toLowerCase();
  const authority = match[2];
  const hostOnly = authority.replace(/^[^@]*@/, '').replace(/:\d+$/, '').toLowerCase();
  if (!hostOnly) {
    return null;
  }
  return {
    protocol,
    hostname: hostOnly,
    pathname: match[3] || '/',
    query: parseQueryString(match[4] || ''),
    hash: match[5] || '',
  };
}

function extractVideoKeyInfo(id, query) {
  const rawKey = query.key || query.secret || query.password || '';
  const key = rawKey.trim() || null;
  const privateKey = key && /^k[a-zA-Z0-9]{6,}$/.test(key) && /^x/i.test(id) ? key : null;
  return { key, privateKey };
}

/**
 * Parses a Dailymotion or dai.ly URL into a video or playlist descriptor.
 * Returns null for non-media pages (homepage, search, channel home, etc.).
 */
export function parseDailymotionUrl(rawUrl) {
  const parsed = parseBasicUrl(rawUrl);
  if (!parsed) {
    return null;
  }

  const { hostname, pathname, query } = parsed;
  const isDaiLy = hostname === 'dai.ly';
  const isDailymotion = /(?:^|\.)dailymotion\.[a-z]{2,3}$/i.test(hostname);

  if (!isDaiLy && !isDailymotion) {
    return null;
  }

  if (isDaiLy) {
    const shortMatch = pathname.match(/^\/([a-zA-Z0-9]+)(?:[_/?#]|$)/);
    if (!shortMatch) {
      return null;
    }
    const id = shortMatch[1];
    const { key, privateKey } = extractVideoKeyInfo(id, query);
    return { type: 'video', id, key, privateKey };
  }

  // 1. Playlist URLs: /playlist/x...
  const playlistMatch = pathname.match(/^\/playlist\/(x[a-zA-Z0-9]+)(?:[_/?#]|$)/i);
  if (playlistMatch) {
    return { type: 'playlist', id: playlistMatch[1] };
  }

  // 2. Video URLs: /video/<id>, /embed/video/<id>, /crawler/video/<id>, /swf/video/<id>, /swf/<id>
  const videoMatch =
    pathname.match(/^\/(?:(?:embed|crawler|swf)\/)?video\/([a-zA-Z0-9]+)(?:[_/?#]|$)/i) ||
    pathname.match(/^\/swf\/(?!video\/)([a-zA-Z0-9]+)(?:[_/?#]|$)/i);
  if (videoMatch) {
    const id = videoMatch[1];
    const { key, privateKey } = extractVideoKeyInfo(id, query);
    return { type: 'video', id, key, privateKey };
  }

  // 3. Embedded player URLs: /player.html?video=<id> or /player/<pid>.html?playlist=<id>
  if (/^\/player(?:\/[a-zA-Z0-9]+)?\.html$/i.test(pathname)) {
    if (query.video && /^[a-zA-Z0-9]+$/.test(query.video)) {
      const id = query.video;
      const { key, privateKey } = extractVideoKeyInfo(id, query);
      return { type: 'video', id, key, privateKey };
    }
    if (query.playlist && /^x[a-zA-Z0-9]+$/i.test(query.playlist)) {
      return { type: 'playlist', id: query.playlist };
    }
    return null;
  }

  // 4. All other paths (/, /search/..., /about, /user/..., etc.) are ignored
  return null;
}
