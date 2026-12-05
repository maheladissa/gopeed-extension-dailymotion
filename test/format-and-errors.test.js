import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dedupeFileNames,
  formatBitrate,
  formatDate,
  renderFilenameTemplate,
  sanitiseFileName,
} from '../src/format.js';
import { mapDailymotionError } from '../src/errors.js';
import { createCache } from '../src/cache.js';

test('sanitiseFileName strips disallowed chars and trailing dots/spaces', () => {
  assert.equal(sanitiseFileName('  Hello: World? / Test...  '), 'Hello_ World_ _ Test');
  assert.equal(sanitiseFileName('...'), 'dailymotion_video');
  assert.equal(sanitiseFileName('', 'fallback_id'), 'fallback_id');
});

test('formatBitrate, formatDate, renderFilenameTemplate, and dedupeFileNames work as expected', () => {
  assert.equal(formatBitrate(8241600), '8.2 Mbps');
  assert.equal(formatBitrate(460560), '461 kbps');
  assert.equal(formatDate(1648383669), '2022-03-27');

  assert.equal(
    renderFilenameTemplate('{date} - {owner} - {title} [{id}] [{quality}]', {
      title: 'My Video',
      id: 'x89eyek',
      quality: '1080p60',
      owner: 'CNEWS',
      date: '2022-03-27',
    }),
    '2022-03-27 - CNEWS - My Video [x89eyek] [1080p60]'
  );

  const deduped = dedupeFileNames([
    { name: 'Video.mp4' },
    { name: 'video.mp4' },
    { name: 'Video.en.vtt' },
  ]);
  assert.deepEqual(
    deduped.map((f) => f.name),
    ['Video.mp4', 'video (2).mp4', 'Video.en.vtt']
  );
});

test('mapDailymotionError translates Dailymotion error codes and flags cleanly', () => {
  assert.match(
    mapDailymotionError({ error: { code: 'DM007', title: 'Country blocked' } }),
    /geo-blocked/i
  );
  assert.match(
    mapDailymotionError({ is_password_protected: true }),
    /password-protected/i
  );
  assert.match(
    mapDailymotionError({ error: { error_data: { reason: 'explicit' } } }),
    /age-restricted/i
  );
  assert.match(
    mapDailymotionError({ error: { code: 'DM005', error_data: { reason: 'private' } } }),
    /private/i
  );
  assert.match(
    mapDailymotionError({ error: { code: '404', type: 'not_found' } }),
    /deleted or does not exist/i
  );
  assert.match(mapDailymotionError({ mode: 'live' }), /Live streams are not supported/i);
  assert.equal(mapDailymotionError({ mode: 'vod', title: 'Ok' }), null);
});

test('createCache persists entries with TTL expiration and LRU-like maxEntries cap', async () => {
  const mem = new Map();
  let fakeNow = 1000;
  const storage = {
    async get(k) {
      return mem.has(k) ? mem.get(k) : null;
    },
    async set(k, v) {
      mem.set(k, v);
    },
  };

  const cache = createCache(storage, { maxEntries: 2, now: () => fakeNow });
  await cache.set('a', { v: 1 }, 5000);
  fakeNow = 1010;
  await cache.set('b', { v: 2 }, 5000);
  assert.deepEqual(await cache.get('a'), { v: 1 });

  // Adding a 3rd entry evicts oldest ('a')
  fakeNow = 1020;
  await cache.set('c', { v: 3 }, 5000);
  assert.equal(await cache.get('a'), null);
  assert.deepEqual(await cache.get('b'), { v: 2 });
  assert.deepEqual(await cache.get('c'), { v: 3 });

  // Advance past TTL
  fakeNow = 7000;
  assert.equal(await cache.get('b'), null);
});
