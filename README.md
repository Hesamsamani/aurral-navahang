# Navahang, an Aurral plugin

An [Aurral](https://github.com/lklynet/aurral) download source for [navahang.com](https://www.navahang.com), a Persian music archive. It finds a song with the site's own search and downloads the high quality file the site offers on each song page: a **320 kbps MP3**. Made for Persian music that Soulseek, torrents and YouTube often do not carry well.

This is an independent tool. It is not made by, or connected to, Navahang.

## Install

Needs an Aurral with plugins (3.x).

1. In **Settings > Plugins**, select **Install from link**, paste `https://github.com/Hesamsamani/aurral-navahang` and select **Check**.
2. Install **Navahang**, open it, press **Test**, then turn it on.

Or copy `manifest.json` and `index.js` into `/config/plugins/navahang/` and open **Settings > Plugins**.

## How it works

- **Search:** for each missing song it calls the site's search (`/main-search.php`), tries `artist title`, then the title alone, then the artist alone, and keeps only results whose song name and artist both match. Names are compared loosely, because Persian names are written in Latin letters in many ways (Mikham, Mikhaam). At most three small requests per song.
- **Manual Search with a link:** pick the plugin, paste a `navahang.com/mp3/...` song link and search.
- **Download:** it reads the song page, takes the `hq` link (or the `lq` file if you switch on "Use the low quality file"), checks that the result really is an MP3, strips the site's own tags and cover image with `ffmpeg -c copy` (no re-encoding) and writes clean title and artist tags. Aurral then checks and files the song like any other source.
- The plugin starts at priority 18. Change it in **Settings > Plugins**.

## Please be polite

It never crawls the site: one search and one download per song you ask for, with a user-agent that names the plugin. Use it only for music you have the right to download, and respect the site's [terms](https://www.navahang.com/terms/) and the artists' rights.

## Privacy

The plugin talks only to navahang.com and its audio server `aud.navahang.net`. It sends the artist and title of the song it looks for.

## License

MIT
