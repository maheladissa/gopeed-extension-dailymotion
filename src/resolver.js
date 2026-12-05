import { createCache } from './cache.js';
import { createMessageError, formatHttpError, mapDailymotionError } from './errors.js';
import { dedupeFileNames, formatDate, renderFilenameTemplate, sanitiseFileName } from './format.js';
import { buildQualityLabel, parseMasterM3u8, parseSubtitleM3u8, selectVariants } from './m3u8.js';
import { parseDailymotionUrl, stripUrlFragment } from './url.js';

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const VIDEO_CACHE_TTL_MS = 5 * 60 * 1000;
const PLAYLIST_CACHE_TTL_MS = 10 * 60 * 1000;
const PLAYLIST_CONCURRENCY = 4;

function hashString(input) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

/**
 * Builds request headers for Dailymotion API and CDN requests, merging incoming headers
 * from `ctx.req.extra.header` (or legacy `ctx.req.headers`) with defaults and user settings.
 */
export function buildRequestHeaders(req, settings = {}) {
  const merged = {
    'User-Agent': DEFAULT_USER_AGENT,
    Referer: 'https://www.dailymotion.com/',
    Origin: 'https://www.dailymotion.com',
  };

  const incoming = (req && req.extra && req.extra.header) || (req && req.headers) || {};
  const setCaseInsensitive = (target, key, val) => {
    if (val === undefined || val === null || val === '') {
      return;
    }
    const lower = key.toLowerCase();
    for (const existingKey of Object.keys(target)) {
      if (existingKey.toLowerCase() === lower) {
        delete target[existingKey];
      }
    }
    target[key] = String(val);
  };

  for (const [k, v] of Object.entries(incoming)) {
    setCaseInsensitive(merged, k, v);
  }

  if (typeof settings.userAgent === 'string' && settings.userAgent.trim()) {
    setCaseInsensitive(merged, 'User-Agent', settings.userAgent.trim());
  }

  // Merge cookies from incoming request and user setting, defaulting ff=off unless set
  const existingCookieKey = Object.keys(merged).find((k) => k.toLowerCase() === 'cookie');
  const cookieParts = [];
  if (existingCookieKey && merged[existingCookieKey]) {
    cookieParts.push(merged[existingCookieKey].trim().replace(/;+$/, ''));
  }
  if (typeof settings.cookie === 'string' && settings.cookie.trim()) {
    cookieParts.push(settings.cookie.trim().replace(/^Cookie:\s*/i, '').replace(/;+$/, ''));
  }
  let combinedCookie = cookieParts.filter(Boolean).join('; ');
  if (!/\bff=/i.test(combinedCookie)) {
    combinedCookie = combinedCookie ? `${combinedCookie}; ff=off` : 'ff=off';
  }
  setCaseInsensitive(merged, 'Cookie', combinedCookie);

  return merged;
}

function collectDirectQualityVariants(qualities = {}) {
  const variants = [];
  for (const [key, entries] of Object.entries(qualities)) {
    if (!Array.isArray(entries) || key === 'auto') {
      continue;
    }
    const keyMatch = key.match(/^(\d+)(?:@(\d+))?$/);
    const keyTier = keyMatch ? parseInt(keyMatch[1], 10) : 0;
    const keyFps = keyMatch && keyMatch[2] ? parseInt(keyMatch[2], 10) : 0;

    for (const item of entries) {
      if (!item || !item.url) {
        continue;
      }
      const type = String(item.type || '').toLowerCase();
      if (type === 'application/vnd.lumberjack.manifest') {
        continue;
      }
      if (type !== 'video/mp4' && type !== 'application/x-mpegurl') {
        continue;
      }
      const cleanUrl = stripUrlFragment(item.url);
      const urlMatch = cleanUrl.match(/\/H264-(\d+)x(\d+)(?:-(60))?\//i);
      const width = urlMatch ? parseInt(urlMatch[1], 10) : 0;
      const height = urlMatch ? parseInt(urlMatch[2], 10) : keyTier;
      const urlFps = urlMatch && urlMatch[3] ? parseInt(urlMatch[3], 10) : 0;
      const fps = keyFps || urlFps || (/(_hfr_|@60)/i.test(cleanUrl) ? 60 : 30);

      variants.push({
        tier: keyTier || height,
        height: height || keyTier,
        width,
        fps: fps > 30 ? fps : 30,
        bandwidth: (keyTier || height) * 1000,
        codec: urlMatch ? 'H.264' : '',
        format: type === 'video/mp4' ? 'mp4' : 'hls',
        ext: type === 'video/mp4' ? 'mp4' : 'ts',
        url: cleanUrl,
      });
    }
  }
  return variants;
}

function collectMetadataSubtitles(meta) {
  const data = meta && meta.subtitles && meta.subtitles.data;
  if (!data || Array.isArray(data) || typeof data !== 'object') {
    return [];
  }
  const tracks = [];
  for (const [lang, info] of Object.entries(data)) {
    if (!info || !Array.isArray(info.urls) || info.urls.length === 0) {
      continue;
    }
    const preferredUrl = info.urls.find((u) => /\.vtt(?:$|\?)/i.test(u)) || info.urls[0];
    if (preferredUrl) {
      tracks.push({
        lang,
        name: info.label || lang,
        url: stripUrlFragment(preferredUrl),
      });
    }
  }
  return tracks;
}

function filterSubtitles(tracks, settingValue) {
  if (!settingValue || settingValue === false) {
    return [];
  }
  const normalized = String(settingValue).trim().toLowerCase();
  if (!normalized || normalized === 'off' || normalized === 'false' || normalized === 'none') {
    return [];
  }
  if (normalized === 'all' || normalized === 'true' || normalized === '*') {
    return tracks;
  }

  const wanted = normalized
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (wanted.length === 0) {
    return [];
  }

  return tracks.filter((track) => {
    const langLower = String(track.lang || '').toLowerCase();
    return wanted.some((code) => langLower === code || langLower.startsWith(`${code}-`));
  });
}

function pickBestThumbnail(meta) {
  const sources = [meta && meta.posters, meta && meta.thumbnails];
  let bestUrl = null;
  let bestSize = -1;

  for (const map of sources) {
    if (!map || typeof map !== 'object' || Array.isArray(map)) {
      continue;
    }
    for (const [sizeKey, url] of Object.entries(map)) {
      if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
        continue;
      }
      const numSize = parseInt(sizeKey, 10) || 0;
      if (numSize > bestSize) {
        bestSize = numSize;
        bestUrl = url;
      }
    }
  }
  return bestUrl;
}

function getSubtitleExt(url) {
  const pathPart = String(url || '').split(/[?#]/)[0].toLowerCase();
  if (pathPart.endsWith('.srt')) {
    return 'srt';
  }
  return 'vtt';
}

function buildFileEntry(name, url, headers) {
  return {
    name,
    req: {
      url,
      extra: {
        header: { ...headers },
      },
    },
  };
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workerCount = Math.min(concurrency, items.length);
  const runners = [];
  for (let i = 0; i < workerCount; i++) {
    runners.push(runWorker());
  }
  await Promise.all(runners);
  return results;
}

/**
 * Resolves a Dailymotion video or playlist URL into a Gopeed Resource object (`{ name, files }`).
 * Returns `null` when the URL is not a Dailymotion video/playlist page.
 */
export async function resolveDailymotion(rawUrl, env = {}) {
  const parsed = parseDailymotionUrl(rawUrl);
  if (!parsed) {
    return null;
  }

  const req = env.req || { url: rawUrl };
  const settings = env.settings || {};
  const logger = env.logger || { debug() {}, info() {}, warn() {}, error() {} };
  const fetchFn = env.fetch || globalThis.fetch;
  const cache = createCache(env.storage, { now: env.now });
  const headers = buildRequestHeaders(req, settings);
  const cookieFingerprint = hashString(headers.Cookie || '');

  async function fetchVideoMeta(targetInfo) {
    const lookupId = targetInfo.privateKey || targetInfo.id;
    const cacheKey = `video:${lookupId}:${targetInfo.key || ''}:${cookieFingerprint}`;
    const cached = await cache.get(cacheKey);
    if (cached) {
      logger.debug(`Cache hit for video ${lookupId}`);
      return cached;
    }

    const embedder = encodeURIComponent(rawUrl);
    const keyQuery =
      targetInfo.key && !targetInfo.privateKey ? `&key=${encodeURIComponent(targetInfo.key)}` : '';
    const metaUrl = `https://www.dailymotion.com/player/metadata/video/${encodeURIComponent(lookupId)}?embedder=${embedder}${keyQuery}`;

    logger.debug(`Fetching metadata: ${metaUrl}`);
    const metaResp = await fetchFn(metaUrl, { headers });
    if (!metaResp.ok) {
      throw createMessageError(formatHttpError(metaResp.status, 'Dailymotion metadata request'));
    }

    const meta = await metaResp.json();
    const dmError = mapDailymotionError(meta, lookupId);
    if (dmError) {
      throw createMessageError(dmError);
    }

    const qualities = meta.qualities || {};
    let masterText = null;
    let masterUrl = null;
    if (Array.isArray(qualities.auto)) {
      const hlsEntry = qualities.auto.find(
        (item) => item && item.type === 'application/x-mpegURL' && item.url
      );
      if (hlsEntry) {
        masterUrl = stripUrlFragment(hlsEntry.url);
        logger.debug(`Fetching master playlist: ${masterUrl}`);
        const m3u8Resp = await fetchFn(masterUrl, { headers });
        if (m3u8Resp.ok) {
          masterText = await m3u8Resp.text();
        } else {
          logger.warn(`Master playlist returned HTTP ${m3u8Resp.status} for ${lookupId}`);
        }
      }
    }

    const bundle = { meta, masterText, masterUrl };
    await cache.set(cacheKey, bundle, VIDEO_CACHE_TTL_MS);
    return bundle;
  }

  async function resolveSingleVideo(targetInfo, overrides = {}) {
    const { meta, masterText, masterUrl } = await fetchVideoMeta(targetInfo);

    const qualities = meta.qualities || {};
    const directVariants = collectDirectQualityVariants(qualities);
    let m3u8Parsed = { variants: [], subtitles: [] };

    if (masterText && masterUrl) {
      m3u8Parsed = parseMasterM3u8(masterText, masterUrl, meta.stream_formats || {});
    }

    let variants = [...directVariants, ...m3u8Parsed.variants];
    if (variants.length === 0 && masterUrl) {
      variants.push({
        tier: 0,
        height: 0,
        width: 0,
        fps: 30,
        bandwidth: 0,
        codec: '',
        format: 'hls',
        ext: 'ts',
        url: masterUrl,
      });
    }

    if (variants.length === 0) {
      if (meta.protected_delivery) {
        throw createMessageError('This Dailymotion video uses DRM/protected delivery and cannot be downloaded.');
      }
      throw createMessageError('No downloadable video streams found for this Dailymotion URL.');
    }

    const qualitySetting = overrides.quality || settings.quality || 'best';
    const preferFormatSetting = settings.preferFormat || 'mp4';
    const selected = selectVariants(variants, qualitySetting, preferFormatSetting);
    const useDetailedLabels =
      String(qualitySetting).toLowerCase() === 'all' ||
      (preferFormatSetting === 'both' && selected.length > 1);

    const videoId = meta.id || targetInfo.id;
    const rawTitle = meta.title || `dailymotion_${videoId}`;
    const safeTitle = sanitiseFileName(rawTitle, `dailymotion_${videoId}`);
    const ownerName = (meta.owner && (meta.owner.screenname || meta.owner.username)) || '';
    const dateStr = formatDate(meta.created_time);
    const template = settings.filenameTemplate || '{title} [{quality}]';

    const files = [];
    let primaryStem = '';

    for (const stream of selected) {
      const qualityLabel = buildQualityLabel(stream, useDetailedLabels);
      const stem = renderFilenameTemplate(template, {
        title: safeTitle,
        id: videoId,
        quality: qualityLabel,
        owner: ownerName,
        date: dateStr,
      });
      if (!primaryStem) {
        primaryStem = stem;
      }
      files.push(buildFileEntry(`${stem}.${stream.ext}`, stream.url, headers));
    }

    // Subtitles (metadata + master m3u8 tracks)
    const mergedSubs = new Map();
    for (const sub of [...collectMetadataSubtitles(meta), ...m3u8Parsed.subtitles]) {
      if (!mergedSubs.has(sub.lang)) {
        mergedSubs.set(sub.lang, sub);
      }
    }
    const wantedSubs = filterSubtitles(Array.from(mergedSubs.values()), settings.downloadSubtitles);
    for (const sub of wantedSubs) {
      let subUrl = sub.url;
      if (/\.m3u8(?:$|\?)/i.test(subUrl)) {
        try {
          const subResp = await fetchFn(subUrl, { headers });
          if (subResp.ok) {
            const resolvedSub = parseSubtitleM3u8(await subResp.text(), subUrl);
            if (resolvedSub) {
              subUrl = resolvedSub;
            }
          }
        } catch (err) {
          logger.warn(`Failed to resolve subtitle playlist (${sub.lang}): ${err.message}`);
        }
      }
      const subExt = getSubtitleExt(subUrl);
      const subLangSafe = sanitiseFileName(sub.lang, 'sub');
      files.push(buildFileEntry(`${primaryStem}.${subLangSafe}.${subExt}`, subUrl, headers));
    }

    // Thumbnail
    if (settings.downloadThumbnail === true || settings.downloadThumbnail === 'true') {
      const thumbUrl = pickBestThumbnail(meta);
      if (thumbUrl) {
        files.push(buildFileEntry(`${primaryStem}.jpg`, thumbUrl, headers));
      }
    }

    logger.info(
      `Resolved video ${videoId}: ${selected.length} stream(s), ${wantedSubs.length} subtitle(s)`
    );

    return {
      safeTitle,
      files,
    };
  }

  if (parsed.type === 'video') {
    const { safeTitle, files } = await resolveSingleVideo(parsed);
    const deduped = dedupeFileNames(files);
    return {
      name: deduped.length > 1 ? safeTitle : '',
      files: deduped,
    };
  }

  // Playlist resolution
  const rawLimit = Number(settings.playlistLimit);
  const playlistLimit =
    Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.floor(rawLimit) : 50;

  const plCacheKey = `playlist:${parsed.id}:${playlistLimit}`;
  let playlistData = await cache.get(plCacheKey);

  if (!playlistData) {
    const infoUrl = `https://api.dailymotion.com/playlist/${encodeURIComponent(parsed.id)}?fields=id,name,owner.screenname,videos_total`;
    logger.debug(`Fetching playlist info: ${infoUrl}`);
    const infoResp = await fetchFn(infoUrl, { headers });
    if (!infoResp.ok) {
      throw createMessageError(formatHttpError(infoResp.status, 'Dailymotion playlist request'));
    }
    const plInfo = await infoResp.json();
    if (plInfo.error) {
      throw createMessageError(mapDailymotionError(plInfo, parsed.id));
    }

    const items = [];
    let page = 1;
    let hasMore = true;

    while (hasMore && items.length < playlistLimit) {
      const pageSize = Math.min(100, playlistLimit - items.length);
      const videosUrl = `https://api.dailymotion.com/playlist/${encodeURIComponent(parsed.id)}/videos?fields=id,title,url,owner.screenname,created_time&limit=${pageSize}&page=${page}`;
      const listResp = await fetchFn(videosUrl, { headers });
      if (!listResp.ok) {
        throw createMessageError(formatHttpError(listResp.status, 'Dailymotion playlist videos request'));
      }
      const listJson = await listResp.json();
      if (listJson.error) {
        throw createMessageError(mapDailymotionError(listJson, parsed.id));
      }
      const list = Array.isArray(listJson.list) ? listJson.list : [];
      for (const entry of list) {
        if (entry && entry.id && items.length < playlistLimit) {
          items.push(entry);
        }
      }
      hasMore = Boolean(listJson.has_more) && list.length > 0;
      page += 1;
    }

    playlistData = {
      name: plInfo.name || `dailymotion_playlist_${parsed.id}`,
      items,
    };
    await cache.set(plCacheKey, playlistData, PLAYLIST_CACHE_TTL_MS);
  }

  if (!playlistData.items || playlistData.items.length === 0) {
    throw createMessageError(`Playlist ${parsed.id} contains no downloadable videos.`);
  }

  const playlistQuality =
    String(settings.quality || 'best').toLowerCase() === 'all' ? 'best' : settings.quality || 'best';

  let lastFailureMsg = '';
  const perVideoResults = await mapWithConcurrency(
    playlistData.items,
    PLAYLIST_CONCURRENCY,
    async (item) => {
      try {
        return await resolveSingleVideo(
          { type: 'video', id: item.id, key: null, privateKey: null },
          { quality: playlistQuality }
        );
      } catch (err) {
        lastFailureMsg = err && err.message ? err.message : String(err);
        logger.warn(`Skipping playlist video ${item.id}: ${lastFailureMsg}`);
        return null;
      }
    }
  );

  const collectedFiles = [];
  for (const res of perVideoResults) {
    if (res && Array.isArray(res.files)) {
      collectedFiles.push(...res.files);
    }
  }

  if (collectedFiles.length === 0) {
    throw createMessageError(
      lastFailureMsg || `Failed to resolve any videos in playlist ${parsed.id}.`
    );
  }

  const safePlaylistTitle = sanitiseFileName(
    playlistData.name,
    `dailymotion_playlist_${parsed.id}`
  );

  return {
    name: safePlaylistTitle,
    files: dedupeFileNames(collectedFiles),
  };
}
