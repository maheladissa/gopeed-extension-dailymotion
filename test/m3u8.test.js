import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildQualityLabel,
  parseHlsAttributes,
  parseMasterM3u8,
  parseSubtitleM3u8,
  selectVariants,
} from '../src/m3u8.js';

const SAMPLE_MASTER_M3U8 = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=8241600,CODECS="mp4a.40.2,avc1.64002a",RESOLUTION=1920x1080,NAME="1080@60",PROGRESSIVE-URI="https://vod.dmcdn.net/1080_hfr.mp4#cell=cf3",SUBTITLES="subtitles"
https://vod.dmcdn.net/1080_hfr.m3u8#cell=cf3
#EXT-X-STREAM-INF:BANDWIDTH=4200000,CODECS="mp4a.40.2,avc1.640028",RESOLUTION=1920x1080,NAME="1080",PROGRESSIVE-URI="https://vod.dmcdn.net/1080.mp4#cell=cf3",SUBTITLES="subtitles"
https://vod.dmcdn.net/1080.m3u8#cell=cf3
#EXT-X-STREAM-INF:BANDWIDTH=2100000,CODECS="mp4a.40.2,avc1.4d401f",RESOLUTION=1280x720,NAME="720",SUBTITLES="subtitles"
https://vod.dmcdn.net/720.m3u8#cell=cf3
#EXT-X-STREAM-INF:BANDWIDTH=460560,CODECS="mp4a.40.2,avc1.42001e",RESOLUTION=512x288,NAME="380",SUBTITLES="subtitles"
https://vod.dmcdn.net/380.m3u8#cell=cf3
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subtitles",LANGUAGE="en",NAME="English",URI="https://www.dailymotion.com/cdn/subtitle/en.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subtitles",ASSOC-LANGUAGE="fr",NAME="Français (auto)",CHARACTERISTICS="public.accessibility.transcribes-spoken-dialog",URI="https://www.dailymotion.com/cdn/subtitle/fr-auto.m3u8"
`;

test('parseHlsAttributes handles quoted commas correctly', () => {
  const attrs = parseHlsAttributes(
    'BANDWIDTH=8241600,CODECS="mp4a.40.2,avc1.64002a",RESOLUTION=1920x1080,NAME="1080@60"'
  );
  assert.equal(attrs.BANDWIDTH, '8241600');
  assert.equal(attrs.CODECS, 'mp4a.40.2,avc1.64002a');
  assert.equal(attrs.RESOLUTION, '1920x1080');
  assert.equal(attrs.NAME, '1080@60');
});

test('parseMasterM3u8 extracts 60fps, progressive MP4, HLS container ext, and subtitles', () => {
  const { variants, subtitles } = parseMasterM3u8(
    SAMPLE_MASTER_M3U8,
    'https://cdndirector.dailymotion.com/master.m3u8',
    { '1080': 'mpegts', '720': 'fmp4', '380': 'mpegts' }
  );

  assert.equal(subtitles.length, 2);
  assert.deepEqual(subtitles[0], {
    lang: 'en',
    name: 'English',
    url: 'https://www.dailymotion.com/cdn/subtitle/en.m3u8',
  });
  assert.equal(subtitles[1].lang, 'fr');

  const v1080p60Mp4 = variants.find((v) => v.tier === 1080 && v.fps === 60 && v.format === 'mp4');
  assert.ok(v1080p60Mp4);
  assert.equal(v1080p60Mp4.ext, 'mp4');
  assert.equal(v1080p60Mp4.url, 'https://vod.dmcdn.net/1080_hfr.mp4');
  assert.equal(v1080p60Mp4.codec, 'H.264');

  const v1080p60Hls = variants.find((v) => v.tier === 1080 && v.fps === 60 && v.format === 'hls');
  assert.ok(v1080p60Hls);
  assert.equal(v1080p60Hls.ext, 'ts');
  assert.equal(v1080p60Hls.url, 'https://vod.dmcdn.net/1080_hfr.m3u8');

  const v720Hls = variants.find((v) => v.tier === 720 && v.format === 'hls');
  assert.ok(v720Hls);
  assert.equal(v720Hls.ext, 'mp4'); // fmp4 in streamFormats

  const v380Hls = variants.find((v) => v.tier === 380 && v.format === 'hls');
  assert.ok(v380Hls);
  assert.equal(v380Hls.height, 288);
  assert.equal(v380Hls.tier, 380);
});

test('selectVariants respects preferFormat, 60fps target, 380p tier, and Show All Qualities', () => {
  const { variants } = parseMasterM3u8(
    SAMPLE_MASTER_M3U8,
    'https://cdndirector.dailymotion.com/master.m3u8',
    { '1080': 'mpegts', '720': 'mpegts', '380': 'mpegts' }
  );

  // Best with mp4 preference picks 1080p60 mp4
  const bestMp4 = selectVariants(variants, 'best', 'mp4');
  assert.equal(bestMp4.length, 1);
  assert.equal(bestMp4[0].tier, 1080);
  assert.equal(bestMp4[0].fps, 60);
  assert.equal(bestMp4[0].format, 'mp4');

  // Best with hls preference picks 1080p60 hls
  const bestHls = selectVariants(variants, 'best', 'hls');
  assert.equal(bestHls[0].format, 'hls');
  assert.equal(bestHls[0].ext, 'ts');

  // Selecting 380 matches tier 380 even though RESOLUTION is 512x288
  const p380 = selectVariants(variants, '380', 'mp4');
  assert.equal(p380[0].tier, 380);

  // Selecting all with both keeps MP4 + HLS entries
  const allBoth = selectVariants(variants, 'all', 'both');
  assert.equal(allBoth.length, 6);
  assert.equal(buildQualityLabel(allBoth[0], true), '1080p60 · 8.2 Mbps · H.264 · MP4');
  assert.equal(buildQualityLabel(allBoth[1], true), '1080p60 · 8.2 Mbps · H.264 · HLS');
  assert.equal(buildQualityLabel(allBoth[0], false), '1080p60');
});

test('parseSubtitleM3u8 extracts resolved VTT segment URL', () => {
  const subM3u8 = `#EXTM3U
#EXT-X-TARGETDURATION:97
#EXTINF:97.00000,
sub/track_en.vtt#cell=cf3
#EXT-X-ENDLIST`;

  assert.equal(
    parseSubtitleM3u8(subM3u8, 'https://static.dmcdn.net/cdn/sub/en.m3u8'),
    'https://static.dmcdn.net/cdn/sub/sub/track_en.vtt'
  );
});
