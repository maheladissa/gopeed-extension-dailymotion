# gopeed-extension-dailymotion

[Gopeed](https://github.com/GopeedLab/gopeed) v2 extension for downloading Dailymotion videos and playlists.

## Installation

1. Open **Gopeed** and navigate to the **Extensions** page.
2. Paste the repository URL into the install field and click **Install**:
   ```
   https://github.com/maheladissa/gopeed-extension-dailymotion
   ```

## Features

- **Direct MP4 & HLS fallback**: Uses progressive `PROGRESSIVE-URI` MP4 links from the master playlist when available for faster multi-connection downloads, falling back to native HLS (`.ts` for MPEG-TS or `.mp4` for fMP4).
- **60fps & Quality Selection**: Distinguishes `1080p60` / `720p60` from 30fps streams and displays bitrate, codec, and container format in **Show All Qualities**.
- **Playlists**: Resolves `dailymotion.com/playlist/<id>` and player playlist URLs up to the configured `playlistLimit`.
- **Subtitles & Thumbnails**: Optionally downloads `.vtt`/`.srt` subtitle tracks (including HLS subtitle playlists) and highest-resolution thumbnails.
- **Private Video Keys & Non-Video Filtering**: Supports `k...` private video IDs and `?key=...` links while ignoring non-media Dailymotion pages.
- **Caching & Clear Errors**: Caches resolved metadata with `gopeed.storage` and maps geo-blocked, private, deleted, password-protected, age-restricted, and live-stream errors to clear messages.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `quality` | `best` | `best`, `all`, `1080p60`, `1080`, `720p60`, `720`, `480`, `380`, `240` |
| `preferFormat` | `mp4` | `mp4` (Direct MP4 with HLS fallback), `hls`, or `both` |
| `filenameTemplate` | `{title} [{quality}]` | Variables: `{title}`, `{id}`, `{quality}`, `{owner}`, `{date}` |
| `downloadSubtitles` | `off` | `off`, `all`, or comma-separated language codes (e.g. `en,fr,es`) |
| `downloadThumbnail` | `false` | Save highest-resolution poster/thumbnail `.jpg` |
| `playlistLimit` | `50` | Maximum number of videos to resolve per playlist |
| `cookie` | `""` | Optional Dailymotion `Cookie` header |
| `userAgent` | `""` | Optional `User-Agent` override |

## Development

```bash
npm install
npm test
npm run build
```

### Local Installation (Gopeed Desktop)

1. Run `npm run build` so `dist/index.js` is up to date.
2. Open Gopeed -> **Extensions** -> click the install button **5 times in a row** to enable developer mode.
3. Select this project directory in the folder picker.
4. Logs are written to `logs/extension.log` inside the Gopeed installation directory.

## License

[MIT](LICENSE)

---

<div align="center">

[![Built with Antigravity](https://img.shields.io/badge/Built_with-Antigravity-4285F4?style=for-the-badge&logo=googlegemini&logoColor=white)](https://antigravity.google)

</div>

