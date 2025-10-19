#!/usr/bin/env node

/**
 * Download media for existing bookmark markdown files
 *
 * This script reads markdown files, extracts tweet IDs from the frontmatter,
 * and downloads media for each tweet using gallery-dl.
 *
 * Usage:
 *   node download-media.js [options]
 *   node download-media.js --file path/to/tweet.md  (single file)
 *   node download-media.js --limit 50               (first 50 newest)
 */

import { spawn } from 'child_process';
import { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Parse arguments
const args = process.argv.slice(2);
const config = {
  browser: 'chrome',
  bookmarksDir: './x-bookmarks',
  limit: null,
  singleFile: null,
};

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--browser' && args[i + 1]) {
    config.browser = args[++i];
  } else if (args[i] === '--limit' && args[i + 1]) {
    config.limit = parseInt(args[++i]);
  } else if (args[i] === '--file' && args[i + 1]) {
    config.singleFile = args[++i];
  } else if (args[i] === '--dir' && args[i + 1]) {
    config.bookmarksDir = args[++i];
  }
}

/**
 * Extract tweet ID and username from markdown frontmatter
 */
async function extractTweetInfo(filepath) {
  try {
    const content = await fs.readFile(filepath, 'utf-8');

    // Extract tweet_id from frontmatter
    const tweetIdMatch = content.match(/tweet_id:\s*(\d+)/);
    const usernameMatch = content.match(/username:\s*(\w+)/);

    if (!tweetIdMatch || !usernameMatch) {
      return null;
    }

    const tweetId = tweetIdMatch[1];
    const username = usernameMatch[1];
    const url = `https://x.com/${username}/status/${tweetId}`;

    return { tweetId, username, url };
  } catch (error) {
    console.error(`Error reading ${filepath}:`, error.message);
    return null;
  }
}

/**
 * Download media for a single tweet with custom naming
 */
async function downloadMedia(bookmarksDir, baseFilename, tweetInfo) {
  const mediaDir = path.join(bookmarksDir, 'media');
  await fs.mkdir(mediaDir, { recursive: true });

  // Check if media already exists for this tweet
  try {
    const existingFiles = await fs.readdir(mediaDir);
    const tweetMediaFiles = existingFiles.filter(f => f.startsWith(baseFilename));
    if (tweetMediaFiles.length > 0) {
      return { status: 'skipped', reason: 'already exists', count: tweetMediaFiles.length };
    }
  } catch {
    // Directory doesn't exist yet
  }

  // Download to temp directory first
  const tempDir = path.join(bookmarksDir, '.temp-media');
  await fs.mkdir(tempDir, { recursive: true });

  return new Promise((resolve) => {
    const proc = spawn('gallery-dl', [
      '--cookies-from-browser', config.browser,
      '--destination', tempDir,
      '--no-skip',
      tweetInfo.url
    ], {
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let stderr = '';

    proc.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    proc.on('close', async (code) => {
      // Check what happened
      if (stderr.includes('Dmcaed') || stderr.includes('Media unavailable')) {
        await fs.rm(tempDir, { recursive: true, force: true });
        resolve({ status: 'dmca' });
        return;
      }

      if (code === 0) {
        // Find downloaded files and rename them
        try {
          const downloadedFiles = await findMediaFiles(tempDir);

          if (downloadedFiles.length === 0) {
            await fs.rm(tempDir, { recursive: true, force: true });
            resolve({ status: 'no-media' });
            return;
          }

          // Deterministic ordering for numbering
          downloadedFiles.sort((a, b) => a.localeCompare(b));

          const renamedFiles = [];
          for (let i = 0; i < downloadedFiles.length; i++) {
            const sourcePath = path.join(tempDir, downloadedFiles[i]);
            const ext = path.extname(downloadedFiles[i]);
            const newFilename = `${baseFilename}_${i + 1}${ext}`;
            const targetPath = path.join(mediaDir, newFilename);

            await fs.rename(sourcePath, targetPath);
            renamedFiles.push(newFilename);
          }

          // Clean up temp directory
          await fs.rm(tempDir, { recursive: true, force: true });

          resolve({ status: 'success', count: renamedFiles.length, files: renamedFiles });
        } catch (error) {
          await fs.rm(tempDir, { recursive: true, force: true });
          resolve({ status: 'error', reason: error.message });
        }
      } else {
        await fs.rm(tempDir, { recursive: true, force: true });
        resolve({ status: 'error', reason: stderr.substring(0, 100) });
      }
    });

    proc.on('error', async (err) => {
      await fs.rm(tempDir, { recursive: true, force: true });
      resolve({ status: 'error', reason: err.message });
    });
  });
}

/**
 * Find all media files recursively in media directory
 */
async function findMediaFiles(mediaDir) {
  const files = [];

  async function scan(currentDir) {
    try {
      const entries = await fs.readdir(currentDir, { withFileTypes: true });

      for (const entry of entries) {
        const fullPath = path.join(currentDir, entry.name);

        if (entry.isDirectory()) {
          await scan(fullPath);
        } else if (entry.isFile() && !entry.name.startsWith('.')) {
          // Store relative path from media dir
          const relativePath = path.relative(mediaDir, fullPath);
          files.push(relativePath);
        }
      }
    } catch {
      // Ignore errors
    }
  }

  await scan(mediaDir);
  return files;
}

/**
 * Update markdown file with media references
 */
async function updateMarkdownWithMedia(filepath, mediaFiles) {
  try {
    let content = await fs.readFile(filepath, 'utf-8');

    if (!mediaFiles || mediaFiles.length === 0) return;

    // Deterministic ordering
    mediaFiles = [...mediaFiles].sort((a, b) => a.localeCompare(b));

    // Locate footer marker (exporter writes: "---\n\n" then footer line)
    let footerIndex = content.lastIndexOf('\n---\n\n*Bookmarked from');
    if (footerIndex === -1) footerIndex = content.indexOf('---\n\n*Bookmarked from');
    if (footerIndex === -1) return;

    // Build Obsidian embed block (no heading)
    let embeds = '';
    for (const file of mediaFiles) {
      const ext = path.extname(file).toLowerCase();
      if ([ '.jpg', '.jpeg', '.png', '.gif', '.webp', '.mp4', '.mov', '.webm' ].includes(ext)) {
        embeds += `![[media/${file}]]\n`;
      }
    }
    if (!embeds) return;

    // Clean pre-footer content: remove any heading/author lines and legacy media sections/links
    let before = content.substring(0, footerIndex);

    // Strip legacy "## Media" section entirely if present
    const mediaStart = before.indexOf('## Media');
    if (mediaStart !== -1) {
      before = before.substring(0, mediaStart);
    }

    // Remove legacy image/video link lines
    before = before.replace(/^(?:!\[[^\]]*\]\(media\/[^)]+\)|\[Video\]\(media\/[^)]+\))\s*\n/gm, '');

    // Remove duplicated author heading/subheading lines
    before = before.replace(/^#\s+Tweet by\s+@\S+\s*\n/gm, '');
    before = before.replace(/^\*\*[^*]+\*\*\s*\(\[@[^\]]+\]\([^\)]+\)\)\s*\n/gm, '');

    // Ensure a blank line before embeds if missing
    if (!before.endsWith('\n\n')) before += '\n';

    const newContent = before + embeds + content.substring(footerIndex);
    await fs.writeFile(filepath, newContent, 'utf-8');
  } catch (error) {
    console.error(`Error updating markdown: ${error.message}`);
  }
}

/**
 * Find all markdown files recursively
 */
async function findMarkdownFiles(dir) {
  const files = [];

  async function scan(currentDir) {
    const entries = await fs.readdir(currentDir, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);

      if (entry.isDirectory() && entry.name !== 'media') {
        await scan(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        files.push(fullPath);
      }
    }
  }

  await scan(dir);
  return files;
}

/**
 * Process a single markdown file
 */
async function processSingleFile(filepath) {
  console.log(`📥 Processing: ${path.basename(filepath)}\n`);

  const tweetInfo = await extractTweetInfo(filepath);
  if (!tweetInfo) {
    console.log('❌ Could not extract tweet info from markdown file\n');
    return false;
  }

  console.log(`   Tweet ID: ${tweetInfo.tweetId}`);
  console.log(`   Username: @${tweetInfo.username}`);
  console.log(`   URL: ${tweetInfo.url}\n`);

  const bookmarksDir = path.dirname(filepath);
  const baseFilename = path.basename(filepath, '.md');
  console.log('   Downloading media...');

  const result = await downloadMedia(bookmarksDir, baseFilename, tweetInfo);

  switch (result.status) {
    case 'success':
      console.log(`   ✅ Downloaded ${result.count} file(s)`);
      await updateMarkdownWithMedia(filepath, result.files);
      console.log(`   ✅ Updated markdown file with media references`);
      return true;
    case 'skipped':
      console.log(`   ⏭️  Already exists (${result.count} files)`);
      // Find existing files and update markdown if needed
      const mediaDir = path.join(bookmarksDir, 'media');
      const existingFiles = (await fs.readdir(mediaDir)).filter(f => f.startsWith(baseFilename)).sort((a, b) => a.localeCompare(b));
      await updateMarkdownWithMedia(filepath, existingFiles);
      console.log(`   ✅ Updated markdown file with media references`);
      return true;
    case 'no-media':
      console.log(`   ⚪ No media available`);
      return false;
    case 'dmca':
      console.log(`   ⚠️  DMCA / Media unavailable`);
      return false;
    case 'error':
      console.log(`   ❌ Error: ${result.reason}`);
      return false;
  }
}

/**
 * Main function
 */
async function main() {
  console.log('📥 Media Downloader for X/Twitter Bookmarks\n');

  // Single file mode
  if (config.singleFile) {
    const success = await processSingleFile(config.singleFile);
    process.exit(success ? 0 : 1);
  }

  // Batch mode
  console.log(`📂 Bookmarks directory: ${config.bookmarksDir}`);
  console.log(`🌐 Browser: ${config.browser}`);
  if (config.limit) {
    console.log(`⚠️  Limit: ${config.limit} files`);
  }
  console.log();

  // Find all markdown files
  console.log('🔍 Finding markdown files...');
  const mdFiles = await findMarkdownFiles(config.bookmarksDir);

  // Sort by filename (which includes date) in reverse order to get newest first
  mdFiles.sort((a, b) => {
    const nameA = path.basename(a);
    const nameB = path.basename(b);
    return nameB.localeCompare(nameA); // Reverse sort
  });

  const totalFiles = config.limit ? Math.min(mdFiles.length, config.limit) : mdFiles.length;
  console.log(`   Found ${mdFiles.length} markdown files`);
  if (config.limit) {
    console.log(`   Processing newest ${totalFiles} files`);
  } else {
    console.log(`   Processing all files (newest first)`);
  }
  console.log();

  // Process each file
  console.log('📥 Downloading media...\n');

  let processed = 0;
  let success = 0;
  let skipped = 0;
  let noMedia = 0;
  let dmca = 0;
  let errors = 0;

  for (const mdFile of mdFiles.slice(0, totalFiles)) {
    processed++;
    const filename = path.basename(mdFile);
    const baseFilename = path.basename(mdFile, '.md');

    process.stdout.write(`[${processed}/${totalFiles}] ${filename}... `);

    // Extract tweet info
    const tweetInfo = await extractTweetInfo(mdFile);
    if (!tweetInfo) {
      console.log('❌ No tweet info');
      errors++;
      continue;
    }

    // Download media
    const result = await downloadMedia(config.bookmarksDir, baseFilename, tweetInfo);

    switch (result.status) {
      case 'success':
        console.log(`✅ ${result.count} file(s)`);
        await updateMarkdownWithMedia(mdFile, result.files);
        success++;
        break;
      case 'skipped':
        console.log(`⏭️  Already exists (${result.count})`);
        skipped++;
        break;
      case 'no-media':
        console.log(`⚪ No media`);
        noMedia++;
        break;
      case 'dmca':
        console.log(`⚠️  DMCA`);
        dmca++;
        break;
      case 'error':
        console.log(`❌ Error`);
        errors++;
        break;
    }
  }

  console.log('\n' + '='.repeat(60));
  console.log('✨ Media download complete!\n');
  console.log(`   ✅ Success: ${success}`);
  console.log(`   ⏭️  Skipped (already exists): ${skipped}`);
  console.log(`   ⚪ No media: ${noMedia}`);
  console.log(`   ⚠️  DMCA: ${dmca}`);
  console.log(`   ❌ Errors: ${errors}`);
  console.log(`   📊 Total processed: ${processed}/${mdFiles.length}`);
  console.log('='.repeat(60) + '\n');
}

main().catch((error) => {
  console.error('\n❌ Fatal error:', error.message);
  process.exit(1);
});
