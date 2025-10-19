# Twitter/X Bookmarks to Obsidian Exporter

Export your Twitter/X bookmarks to Obsidian-compatible markdown files with media downloads.

## Features

- ✅ Exports all your Twitter/X bookmarks
- ✅ Creates flat markdown files with YAML frontmatter
- ✅ Separate media downloader adds a Media section with links
- ✅ Single shared media directory with deterministic names (<base>_N.ext)
- ✅ Fast incremental updates with `npm run update`
- ✅ Includes author info, hashtags, and links
- ✅ Ready for Obsidian import

## Prerequisites

- [Node.js](https://nodejs.org/) (v14 or higher)
- [gallery-dl](https://github.com/mikf/gallery-dl) (already installed via Homebrew)
- A web browser with your Twitter login (Firefox, Chrome, or Safari)

## Setup

### 1. Configure gallery-dl Authentication

gallery-dl needs access to your Twitter cookies to fetch bookmarks. You have two options:

#### Option A: Use Browser Cookies (Recommended)

The script will automatically extract cookies from your browser. Just make sure you're logged into Twitter in that browser.

Default browser: Chrome (change with `--browser` flag)

#### Option B: Manual Configuration

Create a gallery-dl config file at `~/.config/gallery-dl/config.json`:

```json
{
  "extractor": {
    "twitter": {
      "cookies": ["firefox"]
    }
  }
}
```

Change `"firefox"` to `"chrome"`, `"safari"`, or `"edge"` as needed.

### 2. Test Authentication

Test if gallery-dl can access your bookmarks:

```bash
gallery-dl --cookies-from-browser chrome --dump-json --range 1 "https://twitter.com/i/bookmarks"
```

If you see JSON output with tweet data, you're good to go! If you see an authentication error, check that:
- You're logged into Twitter in your browser
- Your browser is not blocking cookie access
- Try a different browser with `--cookies-from-browser firefox` or `--cookies-from-browser safari`

## Usage

### Quick start (recommended)

```bash
npm run bookmarks      # export flat markdown files only
npm run download       # download media and update markdown with Media section
```

### Incremental updates (new-only)

```bash
npm run update
```

This will fetch the latest bookmarks, create markdown only for new items (until a known tweet_id is encountered), and immediately download media for just those new files.

### Options

```bash
# Export to a different output directory
node export-bookmarks.js --output-dir ~/Documents/MyVault/TwitterBookmarks

# Use a different browser for cookies (default: chrome)
node export-bookmarks.js --browser firefox

# Pass flags to npm scripts
npm run update -- --browser firefox --output-dir ~/Documents/MyVault/TwitterBookmarks
```

### Available npm scripts

```bash
npm run bookmarks   # export markdown (no media)
npm run download    # download media for existing markdown files
npm run update      # create only new markdown files and download their media
npm run flatten     # one-off: move nested markdown into flat x-bookmarks/
```

## Output Format

### Folder Structure

```
x-bookmarks/
├── 2025-10-11-00-41-1976810256987832517.md
├── 2025-10-10-11-32-1976611716415778895.md
├── ...
└── media/
    ├── 2025-10-11-00-41-1976810256987832517_1.jpg
    ├── 2025-10-10-11-32-1976611716415778895_1.mp4
    └── ...
```

### Markdown File Format

Each bookmark becomes a markdown file with YAML frontmatter and content. The Media section is added when you run the downloader.

```markdown
---
tweet_id: 1976810256987832517
author: Lookonchain
username: lookonchain
date: 2025-10-10 22:41:07
url: https://x.com/lookonchain/status/1976810256987832517
tags:
  - twitter
  - bookmark
---

# Tweet by @lookonchain

**Lookonchain** ([@lookonchain](https://x.com/lookonchain/status/1976810256987832517))

In the past 24 hours, 1,640,383 traders were liquidated for a total of $19.21B!

## Media

![Image](media/2025-10-11-00-41-1976810256987832517_1.jpg)

---

*Bookmarked from [X/Twitter](https://x.com/lookonchain/status/1976810256987832517)*
```

## Import to Obsidian

1. Run the export script (`npm run bookmarks`)
2. Run the media downloader (`npm run download`) or the updater (`npm run update`)
3. Copy or move `x-bookmarks` into your Obsidian vault
4. Open Obsidian and your bookmarks will appear with media inline

## Troubleshooting

### Authentication Failed

**Error**: `AuthRequired` or `Login required`

**Solutions**:
- Make sure you're logged into Twitter in your browser
- Try a different browser: `--browser chrome` or `--browser safari`
- Check that your browser allows cookie access
- Try logging out and back into Twitter

### No Bookmarks Found

**Possible causes**:
- You may not have any bookmarks saved
- Authentication may have failed silently
- Check the gallery-dl output for errors

### Media Download Issues

Sometimes X/Twitter rate-limits or blocks media. If downloads fail:
- Re-run `npm run download` later
- Use `--limit` to process a smaller set first: `node download-media.js --limit 50`
- Verify authentication under Prerequisites

## How It Works

1. **gallery-dl** fetches bookmark data from X/Twitter using your browser cookies
2. `export-bookmarks.js` creates flat markdown files (no media section)
3. `download-media.js` downloads media and updates markdown with a Media section
4. `update-bookmarks.js` creates only new markdown files (until first known tweet_id) and downloads their media

## Credits

- [gallery-dl](https://github.com/mikf/gallery-dl) - The amazing tool that makes this possible
- Built for Obsidian users who want to archive their Twitter bookmarks

## License

MIT
