/**
 * Sanitizes a string so it is safe for both filenames and Gopeed task group directory names.
 * Strips control chars, Windows-disallowed characters, and trailing dots/spaces.
 */
export function sanitiseFileName(name, fallback = 'dailymotion_video') {
  const safeFallback = (fallback || 'dailymotion_video')
    .replace(/[\x00-\x1f\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '') || 'dailymotion_video';

  if (typeof name !== 'string') {
    return safeFallback;
  }

  const cleaned = name
    .replace(/[\x00-\x1f\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .replace(/[. ]+$/g, '');

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return safeFallback;
  }
  return cleaned;
}

/**
 * Formats a bitrate in bits-per-second into a readable string (e.g. "8.2 Mbps" or "461 kbps").
 */
export function formatBitrate(bps) {
  if (typeof bps !== 'number' || !Number.isFinite(bps) || bps <= 0) {
    return '';
  }
  if (bps >= 1000000) {
    return `${(bps / 1000000).toFixed(1)} Mbps`;
  }
  return `${Math.round(bps / 1000)} kbps`;
}

/**
 * Formats a Unix epoch timestamp (in seconds) as UTC YYYY-MM-DD.
 */
export function formatDate(timestampSec) {
  if (typeof timestampSec !== 'number' || !Number.isFinite(timestampSec) || timestampSec <= 0) {
    return '';
  }
  const d = new Date(timestampSec * 1000);
  if (Number.isNaN(d.getTime())) {
    return '';
  }
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Renders a filename stem from a template and metadata variables.
 */
export function renderFilenameTemplate(template, vars = {}) {
  const tpl = typeof template === 'string' && template.trim() ? template : '{title} [{quality}]';
  const replacements = {
    title: vars.title || vars.id || 'dailymotion_video',
    id: vars.id || '',
    quality: vars.quality || '',
    owner: vars.owner || '',
    date: vars.date || '',
  };

  let rendered = tpl.replace(/\{(title|id|quality|owner|date)\}/g, (_, key) => replacements[key] || '');

  // Clean up empty brackets/parens left behind by missing optional variables
  rendered = rendered
    .replace(/\[\s*\]/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+-\s+-/g, ' -')
    .replace(/^\s*[-_]+\s*|\s*[-_]+\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return sanitiseFileName(rendered, vars.id || 'dailymotion_video');
}

/**
 * Ensures every file in `files` has a unique name (case-insensitive) by appending ` (2)`, ` (3)`, etc.
 */
export function dedupeFileNames(files) {
  const seen = new Map();
  return files.map((file) => {
    const originalName = file.name || 'file';
    const key = originalName.toLowerCase();
    const count = seen.get(key) || 0;
    seen.set(key, count + 1);

    if (count === 0) {
      return file;
    }

    const dotIndex = originalName.lastIndexOf('.');
    const stem = dotIndex > 0 ? originalName.slice(0, dotIndex) : originalName;
    const ext = dotIndex > 0 ? originalName.slice(dotIndex) : '';
    let candidate = `${stem} (${count + 1})${ext}`;
    while (seen.has(candidate.toLowerCase())) {
      const nextCount = (seen.get(key) || count + 1) + 1;
      seen.set(key, nextCount);
      candidate = `${stem} (${nextCount})${ext}`;
    }
    seen.set(candidate.toLowerCase(), 1);
    return {
      ...file,
      name: candidate,
    };
  });
}
