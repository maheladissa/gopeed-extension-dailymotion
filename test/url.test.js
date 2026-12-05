import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDailymotionUrl, resolveRelativeUrl, stripUrlFragment } from '../src/url.js';

test('parseDailymotionUrl parses standard, embed, crawler, swf, and short dai.ly video URLs', () => {
  assert.deepEqual(parseDailymotionUrl('https://www.dailymotion.com/video/x89eyek'), {
    type: 'video',
    id: 'x89eyek',
    key: null,
    privateKey: null,
  });

  assert.deepEqual(
    parseDailymotionUrl('https://www.dailymotion.com/video/x5kesuj_office-christmas-party-review_news'),
    {
      type: 'video',
      id: 'x5kesuj',
      key: null,
      privateKey: null,
    }
  );

  assert.deepEqual(parseDailymotionUrl('https://www.dailymotion.com/embed/video/x8u4owg'), {
    type: 'video',
    id: 'x8u4owg',
    key: null,
    privateKey: null,
  });

  assert.deepEqual(parseDailymotionUrl('https://www.dailymotion.com/crawler/video/x8u4owg'), {
    type: 'video',
    id: 'x8u4owg',
    key: null,
    privateKey: null,
  });

  assert.deepEqual(parseDailymotionUrl('http://www.dailymotion.com/swf/video/x3n92nf'), {
    type: 'video',
    id: 'x3n92nf',
    key: null,
    privateKey: null,
  });

  assert.deepEqual(parseDailymotionUrl('http://www.dailymotion.com/swf/x3ss1m_trick_fun'), {
    type: 'video',
    id: 'x3ss1m',
    key: null,
    privateKey: null,
  });

  assert.deepEqual(parseDailymotionUrl('https://dai.ly/x94cnnk'), {
    type: 'video',
    id: 'x94cnnk',
    key: null,
    privateKey: null,
  });
});

test('parseDailymotionUrl extracts private video IDs and ?key= parameters', () => {
  assert.deepEqual(parseDailymotionUrl('https://www.dailymotion.com/video/k46oCapRs4iikoz9DWy'), {
    type: 'video',
    id: 'k46oCapRs4iikoz9DWy',
    key: null,
    privateKey: null,
  });

  assert.deepEqual(
    parseDailymotionUrl('https://geo.dailymotion.com/player/x86gw.html?video=k46oCapRs4iikoz9DWy'),
    {
      type: 'video',
      id: 'k46oCapRs4iikoz9DWy',
      key: null,
      privateKey: null,
    }
  );

  assert.deepEqual(
    parseDailymotionUrl('https://www.dailymotion.com/video/x8abcde?key=k123456789abc'),
    {
      type: 'video',
      id: 'x8abcde',
      key: 'k123456789abc',
      privateKey: 'k123456789abc',
    }
  );

  assert.deepEqual(parseDailymotionUrl('https://dai.ly/x8abcde?key=secretpass'), {
    type: 'video',
    id: 'x8abcde',
    key: 'secretpass',
    privateKey: null,
  });
});

test('parseDailymotionUrl parses playlist URLs and player playlist embeds', () => {
  assert.deepEqual(parseDailymotionUrl('https://www.dailymotion.com/playlist/xv4bw_nqtv_sport'), {
    type: 'playlist',
    id: 'xv4bw',
  });

  assert.deepEqual(
    parseDailymotionUrl('https://geo.dailymotion.com/player/xf7zn.html?playlist=x7wdsj'),
    {
      type: 'playlist',
      id: 'x7wdsj',
    }
  );
});

test('parseDailymotionUrl ignores non-video/non-playlist Dailymotion pages and external URLs', () => {
  assert.equal(parseDailymotionUrl('https://www.dailymotion.com/'), null);
  assert.equal(parseDailymotionUrl('https://www.dailymotion.com/us'), null);
  assert.equal(parseDailymotionUrl('https://www.dailymotion.com/search/cats/videos'), null);
  assert.equal(parseDailymotionUrl('https://www.dailymotion.com/user/nqtv'), null);
  assert.equal(parseDailymotionUrl('https://www.dailymotion.com/about'), null);
  assert.equal(parseDailymotionUrl('https://dai.ly/'), null);
  assert.equal(parseDailymotionUrl('https://example.com/video/x89eyek'), null);
  assert.equal(parseDailymotionUrl('not a url'), null);
});

test('resolveRelativeUrl and stripUrlFragment handle relative paths and #cell fragments', () => {
  assert.equal(
    stripUrlFragment('https://vod3.cf.dmcdn.net/sec2(abc)/video/519_3.m3u8#cell=cf3'),
    'https://vod3.cf.dmcdn.net/sec2(abc)/video/519_3.m3u8'
  );
  assert.equal(
    resolveRelativeUrl('https://cdn.example.com/a/b/master.m3u8?x=1', '../../frag(1)/seg.ts'),
    'https://cdn.example.com/frag(1)/seg.ts'
  );
  assert.equal(
    resolveRelativeUrl('https://cdn.example.com/a/b/master.m3u8', '/sub/track.vtt'),
    'https://cdn.example.com/sub/track.vtt'
  );
  assert.equal(
    resolveRelativeUrl('https://cdn.example.com/a/b/master.m3u8', '//static.example.com/v.mp4'),
    'https://static.example.com/v.mp4'
  );
});
