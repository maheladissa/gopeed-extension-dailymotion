import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveDailymotion } from '../src/resolver.js';

function makeResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return typeof body === 'string' ? JSON.parse(body) : body;
    },
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

function makeMemoryStorage() {
  const map = new Map();
  return {
    async get(k) {
      return map.has(k) ? map.get(k) : null;
    },
    async set(k, v) {
      map.set(k, v);
    },
  };
}

test('resolveDailymotion returns null for non-video Dailymotion URLs', async () => {
  const res = await resolveDailymotion('https://www.dailymotion.com/search/news/videos');
  assert.equal(res, null);
});

test('resolveDailymotion resolves single video with progressive MP4, subtitles, thumbnail, extra.header, and storage cache', async () => {
  const calls = [];
  const masterM3u8 = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=6000000,CODECS="mp4a.40.2,avc1.64002a",RESOLUTION=1920x1080,NAME="1080@60",PROGRESSIVE-URI="https://cdn.dmcdn.net/1080_60.mp4#cell=cf3"
https://cdn.dmcdn.net/1080_60.m3u8#cell=cf3
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",LANGUAGE="en",NAME="English",URI="https://www.dailymotion.com/cdn/sub/en.m3u8"`;

  const fetchMock = async (url, init) => {
    calls.push({ url, headers: init.headers });
    if (url.includes('/player/metadata/video/')) {
      return makeResponse({
        id: 'x8abcde',
        title: 'Demo Video.',
        mode: 'vod',
        created_time: 1700000000,
        owner: { screenname: 'Tester' },
        stream_formats: { '1080': 'mpegts' },
        thumbnails: { '240': 'https://s1.dmcdn.net/240.jpg', '1080': 'https://s1.dmcdn.net/1080.jpg' },
        subtitles: { enable: false, data: [] },
        qualities: {
          auto: [{ type: 'application/x-mpegURL', url: 'https://cdndirector.dmcdn.net/master.m3u8' }],
        },
      });
    }
    if (url.includes('master.m3u8')) {
      return makeResponse(masterM3u8);
    }
    if (url.includes('/cdn/sub/en.m3u8')) {
      return makeResponse('#EXTM3U\n#EXTINF:10,\nhttps://static.dmcdn.net/en.vtt\n#EXT-X-ENDLIST');
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  const storage = makeMemoryStorage();
  const env = {
    fetch: fetchMock,
    storage,
    req: {
      url: 'https://www.dailymotion.com/video/x8abcde',
      extra: { header: { 'X-Custom': 'yes' } },
    },
    settings: {
      quality: 'best',
      preferFormat: 'mp4',
      filenameTemplate: '{title} [{id}] [{quality}]',
      downloadSubtitles: 'en',
      downloadThumbnail: true,
      cookie: 'sid=abc',
      userAgent: 'CustomUA/1.0',
    },
  };

  const first = await resolveDailymotion('https://www.dailymotion.com/video/x8abcde', env);
  assert.equal(first.name, 'Demo Video'); // trailing dot stripped
  assert.equal(first.files.length, 3);
  assert.equal(first.files[0].name, 'Demo Video [x8abcde] [1080p60].mp4');
  assert.equal(first.files[0].req.url, 'https://cdn.dmcdn.net/1080_60.mp4');
  assert.equal(first.files[0].req.extra.header['User-Agent'], 'CustomUA/1.0');
  assert.equal(first.files[0].req.extra.header['X-Custom'], 'yes');
  assert.match(first.files[0].req.extra.header.Cookie, /sid=abc/);
  assert.match(first.files[0].req.extra.header.Cookie, /ff=off/);
  assert.equal(first.files[1].name, 'Demo Video [x8abcde] [1080p60].en.vtt');
  assert.equal(first.files[1].req.url, 'https://static.dmcdn.net/en.vtt');
  assert.equal(first.files[2].name, 'Demo Video [x8abcde] [1080p60].jpg');
  assert.equal(first.files[2].req.url, 'https://s1.dmcdn.net/1080.jpg');

  const fetchCountAfterFirst = calls.length;
  // Second call hits storage cache for metadata + master m3u8
  const second = await resolveDailymotion('https://www.dailymotion.com/video/x8abcde', env);
  assert.equal(second.files[0].req.url, first.files[0].req.url);
  assert.equal(calls.length, fetchCountAfterFirst + 1); // only subtitle m3u8 fetched if not cached
});

test('resolveDailymotion uses .ts extension for mpegts HLS when progressive MP4 is absent and omits single-file folder name', async () => {
  const fetchMock = async (url) => {
    if (url.includes('/player/metadata/video/')) {
      return makeResponse({
        id: 'x9hls',
        title: 'HLS Only',
        mode: 'vod',
        stream_formats: { '720': 'mpegts' },
        qualities: {
          auto: [{ type: 'application/x-mpegURL', url: 'https://cdndirector.dmcdn.net/hls.m3u8' }],
        },
      });
    }
    return makeResponse(
      '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720,NAME="720"\nhttps://vod.dmcdn.net/720.m3u8\n'
    );
  };

  const res = await resolveDailymotion('https://dai.ly/x9hls', {
    fetch: fetchMock,
    settings: { quality: 'best', preferFormat: 'mp4' },
  });

  assert.equal(res.name, '');
  assert.equal(res.files.length, 1);
  assert.equal(res.files[0].name, 'HLS Only [720p].ts');
});

test('resolveDailymotion resolves playlists, respects playlistLimit, and skips unavailable items', async () => {
  const fetchMock = async (url) => {
    if (url.includes('/playlist/xv4bw?')) {
      return makeResponse({ id: 'xv4bw', name: 'Sport Highlights', videos_total: 3 });
    }
    if (url.includes('/playlist/xv4bw/videos')) {
      return makeResponse({
        page: 1,
        has_more: false,
        list: [{ id: 'xvid1' }, { id: 'xvid2' }],
      });
    }
    if (url.includes('/video/xvid1')) {
      return makeResponse({
        id: 'xvid1',
        title: 'Clip One',
        mode: 'vod',
        qualities: {
          '720': [{ type: 'video/mp4', url: 'https://vod.dmcdn.net/clip1.mp4' }],
        },
      });
    }
    if (url.includes('/video/xvid2')) {
      return makeResponse({
        error: { code: 'DM007', title: 'Geo-blocked' },
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const res = await resolveDailymotion('https://www.dailymotion.com/playlist/xv4bw', {
    fetch: fetchMock,
    settings: { playlistLimit: 2, quality: 'all' },
  });

  assert.equal(res.name, 'Sport Highlights');
  assert.equal(res.files.length, 1);
  assert.equal(res.files[0].name, 'Clip One [720p].mp4');
});
