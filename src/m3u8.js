import { formatBitrate } from './format.js';
import { resolveRelativeUrl, stripUrlFragment } from './url.js';

/**
 * Parses an HLS attribute list (e.g. `BANDWIDTH=8241600,CODECS="mp4a.40.2,avc1.64002a",NAME="1080@60"`).
 * Keys are normalized to uppercase and surrounding quotes on values are stripped.
 */
export function parseHlsAttributes(attrLine) {
  const attrs = {};
  if (typeof attrLine !== 'string' || !attrLine.trim()) {
    return attrs;
  }

  let key = '';
  let val = '';
  let inKey = true;
  let inQuote = false;

  const flush = () => {
    const cleanKey = key.trim().toUpperCase();
    if (cleanKey) {
      let cleanVal = val.trim();
      if (cleanVal.length >= 2 && cleanVal.startsWith('"') && cleanVal.endsWith('"')) {
        cleanVal = cleanVal.slice(1, -1);
      }
      attrs[cleanKey] = cleanVal;
    }
    key = '';
    val = '';
    inKey = true;
  };

  for (let i = 0; i < attrLine.length; i++) {
    const ch = attrLine[i];
    if (inKey) {
      if (ch === '=') {
        inKey = false;
      } else {
        key += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuote = !inQuote;
      val += ch;
      continue;
    }
    if (ch === ',' && !inQuote) {
      flush();
      continue;
    }
    val += ch;
  }
  flush();
  return attrs;
}

/**
 * Maps an HLS CODECS string to a readable video codec name.
 */
export function formatCodecLabel(codecsStr) {
  if (typeof codecsStr !== 'string' || !codecsStr) {
    return '';
  }
  const lower = codecsStr.toLowerCase();
  if (lower.includes('avc1') || lower.includes('h264')) {
    return 'H.264';
  }
  if (lower.includes('hev1') || lower.includes('hvc1')) {
    return 'HEVC';
  }
  if (lower.includes('av01')) {
    return 'AV1';
  }
  if (lower.includes('vp09') || lower.includes('vp9')) {
    return 'VP9';
  }
  return '';
}

function resolveHlsContainerExt(streamFormats, tier, actualHeight, nameAttr) {
  if (!streamFormats || typeof streamFormats !== 'object') {
    return 'ts';
  }
  const candidate =
    streamFormats[String(tier)] ||
    streamFormats[String(actualHeight)] ||
    (nameAttr ? streamFormats[nameAttr] : '');
  if (typeof candidate === 'string' && /^(fmp4|mp4)$/i.test(candidate.trim())) {
    return 'mp4';
  }
  return 'ts';
}

/**
 * Parses a Dailymotion master `.m3u8` playlist into deduplicated video variants (both HLS and
 * progressive MP4 via `PROGRESSIVE-URI`) and subtitle tracks (`#EXT-X-MEDIA:TYPE=SUBTITLES`).
 */
export function parseMasterM3u8(manifestText, masterUrl, streamFormats = {}) {
  const lines = String(manifestText || '').split(/\r?\n/);
  const variantMap = new Map();
  const subtitleMap = new Map();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    if (line.startsWith('#EXT-X-MEDIA:')) {
      const attrs = parseHlsAttributes(line.slice('#EXT-X-MEDIA:'.length));
      if ((attrs.TYPE || '').toUpperCase() === 'SUBTITLES' && attrs.URI) {
        const baseLang = (attrs.LANGUAGE || attrs['ASSOC-LANGUAGE'] || 'und').trim();
        const isAuto =
          /-auto(?:\.|$)/i.test(attrs.URI) ||
          /transcribes-spoken-dialog/i.test(attrs.CHARACTERISTICS || '');
        let langKey = baseLang;
        if (isAuto && !langKey.endsWith('-auto') && subtitleMap.has(baseLang)) {
          langKey = `${baseLang}-auto`;
        } else if (subtitleMap.has(langKey)) {
          let suffix = 2;
          while (subtitleMap.has(`${baseLang}-${suffix}`)) {
            suffix++;
          }
          langKey = `${baseLang}-${suffix}`;
        }
        subtitleMap.set(langKey, {
          lang: langKey,
          name: attrs.NAME || baseLang,
          url: stripUrlFragment(resolveRelativeUrl(masterUrl, attrs.URI)),
        });
      }
      continue;
    }

    if (!line.startsWith('#EXT-X-STREAM-INF:')) {
      continue;
    }

    const attrs = parseHlsAttributes(line.slice('#EXT-X-STREAM-INF:'.length));

    let streamUri = '';
    for (let j = i + 1; j < lines.length; j++) {
      const nextLine = lines[j].trim();
      if (nextLine && !nextLine.startsWith('#')) {
        streamUri = nextLine;
        i = j;
        break;
      }
    }
    if (!streamUri) {
      continue;
    }

    const resMatch = (attrs.RESOLUTION || '').match(/^(\d+)x(\d+)$/i);
    const width = resMatch ? parseInt(resMatch[1], 10) : 0;
    const actualHeightFromRes = resMatch ? parseInt(resMatch[2], 10) : 0;

    const nameAttr = attrs.NAME || '';
    const nameMatch = nameAttr.match(/^(\d+)(?:@(\d+))?$/);
    const nameHeight = nameMatch ? parseInt(nameMatch[1], 10) : 0;
    const nameFps = nameMatch && nameMatch[2] ? parseInt(nameMatch[2], 10) : 0;

    const frameRate = attrs['FRAME-RATE'] ? Math.round(parseFloat(attrs['FRAME-RATE'])) : 0;
    const bandwidth = attrs.BANDWIDTH ? parseInt(attrs.BANDWIDTH, 10) || 0 : 0;
    const codec = formatCodecLabel(attrs.CODECS || '');

    const tier = nameHeight || actualHeightFromRes || 0;
    const actualHeight = actualHeightFromRes || nameHeight || 0;
    const urlHasHfr = /(_hfr_|@60)/i.test(streamUri);
    const rawFps = nameFps || frameRate || (urlHasHfr ? 60 : 30);
    const fps = rawFps > 30 ? rawFps : 30;

    const hlsUrl = stripUrlFragment(resolveRelativeUrl(masterUrl, streamUri));
    const hlsExt = resolveHlsContainerExt(streamFormats, tier, actualHeight, nameAttr);

    const hlsVariant = {
      tier,
      height: actualHeight,
      width,
      fps,
      bandwidth,
      codec,
      format: 'hls',
      ext: hlsExt,
      url: hlsUrl,
    };

    const hlsKey = `${tier}@${fps}:hls`;
    const existingHls = variantMap.get(hlsKey);
    if (!existingHls || hlsVariant.bandwidth > existingHls.bandwidth) {
      variantMap.set(hlsKey, hlsVariant);
    }

    if (attrs['PROGRESSIVE-URI']) {
      const mp4Url = stripUrlFragment(resolveRelativeUrl(masterUrl, attrs['PROGRESSIVE-URI']));
      const mp4Variant = {
        tier,
        height: actualHeight,
        width,
        fps,
        bandwidth,
        codec,
        format: 'mp4',
        ext: 'mp4',
        url: mp4Url,
      };
      const mp4Key = `${tier}@${fps}:mp4`;
      const existingMp4 = variantMap.get(mp4Key);
      if (!existingMp4 || mp4Variant.bandwidth > existingMp4.bandwidth) {
        variantMap.set(mp4Key, mp4Variant);
      }
    }
  }

  return {
    variants: Array.from(variantMap.values()),
    subtitles: Array.from(subtitleMap.values()),
  };
}

/**
 * Formats a compact or detailed quality label for a variant.
 */
export function buildQualityLabel(variant, detailed = false) {
  const res = variant.tier || variant.height || 0;
  const compact = res > 0 ? (variant.fps > 30 ? `${res}p${variant.fps}` : `${res}p`) : 'auto';
  if (!detailed) {
    return compact;
  }
  const parts = [
    compact,
    formatBitrate(variant.bandwidth),
    variant.codec || '',
    variant.format ? variant.format.toUpperCase() : '',
  ].filter(Boolean);
  return parts.join(' · ');
}

function compareVariants(preferFormat) {
  return (a, b) => {
    if (b.tier !== a.tier) {
      return b.tier - a.tier;
    }
    if (b.height !== a.height) {
      return b.height - a.height;
    }
    if (b.fps !== a.fps) {
      return b.fps - a.fps;
    }
    if (a.format !== b.format) {
      if (preferFormat === 'hls') {
        return a.format === 'hls' ? -1 : 1;
      }
      return a.format === 'mp4' ? -1 : 1;
    }
    return (b.bandwidth || 0) - (a.bandwidth || 0);
  };
}

/**
 * Deduplicates and filters variants according to `preferFormat` (`mp4`, `hls`, `both`)
 * and `quality` (`best`, `all`, `1080p60`, `1080`, `720p60`, `720`, `480`, `380`, `240`).
 */
export function selectVariants(variants, qualitySetting = 'best', preferFormatSetting = 'mp4') {
  if (!Array.isArray(variants) || variants.length === 0) {
    return [];
  }

  const preferFormat =
    preferFormatSetting === 'hls' || preferFormatSetting === 'both' ? preferFormatSetting : 'mp4';

  // Deduplicate exact (tier, fps, format) entries first
  const dedupedByKey = new Map();
  for (const v of variants) {
    const key = `${v.tier}@${v.fps}:${v.format}`;
    const prev = dedupedByKey.get(key);
    if (!prev || (v.bandwidth || 0) > (prev.bandwidth || 0)) {
      dedupedByKey.set(key, v);
    }
  }

  let filtered;
  if (preferFormat === 'both') {
    filtered = Array.from(dedupedByKey.values());
  } else {
    const byTierFps = new Map();
    for (const v of dedupedByKey.values()) {
      const groupKey = `${v.tier}@${v.fps}`;
      const existing = byTierFps.get(groupKey);
      if (!existing) {
        byTierFps.set(groupKey, v);
      } else if (v.format === preferFormat && existing.format !== preferFormat) {
        byTierFps.set(groupKey, v);
      } else if (v.format === existing.format && (v.bandwidth || 0) > (existing.bandwidth || 0)) {
        byTierFps.set(groupKey, v);
      }
    }
    filtered = Array.from(byTierFps.values());
  }

  filtered.sort(compareVariants(preferFormat));

  const quality = String(qualitySetting || 'best').trim().toLowerCase();
  if (quality === 'all') {
    return filtered;
  }
  if (!quality || quality === 'best') {
    return [filtered[0]];
  }

  const targetMatch = quality.match(/^(\d+)(?:p(\d+))?$/);
  if (!targetMatch) {
    return [filtered[0]];
  }

  const targetTier = parseInt(targetMatch[1], 10);
  const targetFps = targetMatch[2] ? parseInt(targetMatch[2], 10) : 0;

  if (targetFps > 0) {
    const exactBoth = filtered.find(
      (v) => (v.tier === targetTier || v.height === targetTier) && v.fps === targetFps
    );
    if (exactBoth) {
      return [exactBoth];
    }
  }

  const exactTier = filtered.find((v) => v.tier === targetTier || v.height === targetTier);
  if (exactTier) {
    return [exactTier];
  }

  const fallback = filtered.find((v) => (v.tier || v.height) <= targetTier);
  return [fallback || filtered[0]];
}

/**
 * Extracts the first media segment URL (e.g. `.vtt` or `.srt`) from a subtitle `.m3u8` playlist.
 */
export function parseSubtitleM3u8(m3u8Text, m3u8Url) {
  const lines = String(m3u8Text || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line && !line.startsWith('#')) {
      return stripUrlFragment(resolveRelativeUrl(m3u8Url, line));
    }
  }
  return null;
}
