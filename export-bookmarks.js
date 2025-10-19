#!/usr/bin/env node

/**
 * Twitter/X Bookmarks to Obsidian Exporter
 *
 * Exports your Twitter bookmarks to Obsidian-compatible markdown files
 * with downloaded media using gallery-dl.
 *
 * Setup:
 *   1. Make sure you're logged into X/Twitter in Chrome
 *   2. Run: node export-bookmarks.js
 *
 * Options:
 *   --browser <name>    Browser to use (chrome, firefox, safari, edge) - default: chrome
 *   --output-dir <path> Output directory - default: ./x-bookmarks
 */

import { spawn } from 'child_process';
import { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Parse command line arguments
const args = process.argv.slice(2);
const config = {
  browser: 'chrome',
  outputDir: './x-bookmarks',
};

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--browser' && args[i + 1]) {
    config.browser = args[++i];
  } else if (args[i] === '--output-dir' && args[i + 1]) {
    config.outputDir = args[++i];
  }
}

/**
 * Execute a command and stream output with progress
 */
function execCommandWithProgress(command, args = [], options = {}) {
  return new Promise((resolve, reject) => {
    console.log(`   Running: ${command} ${args.filter(a => !a.includes('password')).join(' ')}`);

    const proc = spawn(command, args, {
      ...options,
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';
    let lastProgress = Date.now();

    proc.stdout.on('data', (data) => {
      stdout += data.toString();
      // Show progress indicator every 2 seconds
      const now = Date.now();
      if (now - lastProgress > 2000) {
        process.stdout.write('.');
        lastProgress = now;
      }
    });

    proc.stderr.on('data', (data) => {
      const text = data.toString();
      stderr += text;

      // Count warnings to show progress
      if (text.includes('[twitter][warning]')) {
        process.stdout.write('.');
      }

      // Show progress dots every 2 seconds
      const now = Date.now();
      if (now - lastProgress > 2000) {
        process.stdout.write('.');
        lastProgress = now;
      }
    });

    proc.on('close', (code) => {
      console.log(''); // New line after progress dots
      resolve({ code, stdout, stderr });
    });

    proc.on('error', (err) => {
      console.log(''); // New line after progress dots
      reject(err);
    });
  });
}

/**
 * Fetch bookmarks from Twitter using gallery-dl
 */
async function fetchBookmarks() {
  console.log('🔍 Fetching bookmarks from X/Twitter...');
  console.log(`   Using ${config.browser} browser cookies for authentication`);
  console.log('   This may take 1-2 minutes for large bookmark collections...');
  console.log('   (Each dot = progress)\n');

  const result = await execCommandWithProgress('gallery-dl', [
    '--cookies-from-browser', config.browser,
    '--dump-json',
    '--simulate',  // Don't download media, just get metadata
    'https://x.com/i/bookmarks'
  ]);

  if (result.stderr.includes('AuthenticationError') || result.stderr.includes('Login required') || result.stderr.includes('AuthRequired')) {
    console.error('\n❌ Authentication failed!');
    console.error('   Please make sure:');
    console.error(`   - You are logged into X/Twitter in ${config.browser}`);
    console.error(`   - ${config.browser} is not in private/incognito mode`);
    console.error('   - Try closing and reopening your browser');
    console.error('   - Or try a different browser with --browser flag');
    console.error('\n   Example: node export-bookmarks.js --browser firefox\n');
    process.exit(1);
  }

  // Parse JSON output line by line
  const bookmarks = [];
  const tweetMap = new Map(); // Use Map to deduplicate by tweet_id
  const lines = result.stdout.trim().split('\n');

  console.log('   Parsing bookmark data...');

  // gallery-dl outputs a JSON array, parse the whole thing
  // IMPORTANT: Use a custom JSON parser to handle large tweet IDs as strings
  try {
    const fullOutput = result.stdout.trim();
    // Replace large numbers (tweet IDs) with quoted strings to preserve precision
    const fixedOutput = fullOutput.replace(/"tweet_id":\s*(\d{15,})/g, '"tweet_id":"$1"');
    const jsonData = JSON.parse(fixedOutput);

    if (Array.isArray(jsonData)) {
      for (const item of jsonData) {
        // Each item is like [2, {...tweet data}] or [3, "url", {...media data}]
        if (Array.isArray(item) && item.length >= 2) {
          const type = item[0];
          const data = item[1];

          // Type 2 = tweet metadata (has tweet_id and content)
          if (type === 2 && typeof data === 'object' && data.tweet_id) {
            // Convert tweet_id to string if it's still a number
            data.tweet_id = String(data.tweet_id);

            if (!tweetMap.has(data.tweet_id)) {
              tweetMap.set(data.tweet_id, data);
            }
          }
        }
      }
    }
  } catch (e) {
    console.error('   Error parsing JSON:', e.message);
    console.log('   First 200 chars of output:', result.stdout.substring(0, 200));
  }

  // Convert map to array
  for (const tweet of tweetMap.values()) {
    bookmarks.push(tweet);
  }

  console.log(`\n✅ Found ${bookmarks.length} bookmarks!\n`);

  // Debug: show first bookmark structure
  if (bookmarks.length > 0) {
    console.log('   [DEBUG] First bookmark sample:');
    const first = bookmarks[0];
    console.log(`   - tweet_id: ${first.tweet_id}`);
    console.log(`   - user.name: ${first.user?.name}`);
    console.log(`   - user.nick: ${first.user?.nick}`);
    console.log(`   - date: ${first.date}`);
    console.log(`   - content: ${first.content?.substring(0, 50)}...`);
    console.log('');
  }

  return bookmarks;
}

/**
 * Format date for YAML frontmatter
 */
function formatDate(dateStr) {
  try {
    const dt = new Date(dateStr);
    return dt.toISOString().replace('T', ' ').substring(0, 19);
  } catch {
    return dateStr;
  }
}

/**
 * Create markdown file for a single tweet
 */
async function createMarkdownFile(tweet, outputDir) {
  try {
    // Extract tweet metadata - user object has 'name' (username) and 'nick' (display name)
    const tweetId = tweet.tweet_id || tweet.id || 'unknown';
    const user = tweet.user || tweet.author || {};
    const authorDisplayName = user.nick || user.name || 'Unknown';
    const authorUsername = user.name || user.nick || 'unknown';
    const dateStr = tweet.date || '';
    const content = tweet.content || tweet.text || '';
    const url = `https://x.com/${authorUsername}/status/${tweetId}`;

    // Debug log
    if (tweetId === 'unknown' || authorUsername === 'unknown') {
      console.log(`   [DEBUG] Issue with tweet: id=${tweetId}, username=${authorUsername}`);
      console.log(`   [DEBUG] Tweet object keys:`, Object.keys(tweet));
      console.log(`   [DEBUG] User object:`, user);
    }

    // Parse date for filename
    let timestamp;
    try {
      const dt = new Date(dateStr);
      const year = dt.getFullYear();
      const month = String(dt.getMonth() + 1).padStart(2, '0');
      const day = String(dt.getDate()).padStart(2, '0');
      const hours = String(dt.getHours()).padStart(2, '0');
      const minutes = String(dt.getMinutes()).padStart(2, '0');

      timestamp = `${year}-${month}-${day}-${hours}-${minutes}`;
    } catch {
      timestamp = 'undated';
    }

    // Create filename (flat structure)
    const filename = `${timestamp}-${tweetId}.md`;
    const filepath = path.join(outputDir, filename);

    // Build YAML frontmatter
    const frontmatter = {
      tweet_id: tweetId,
      author: authorDisplayName,
      username: authorUsername,
      date: formatDate(dateStr),
      url: url,
      tags: ['twitter', 'bookmark']
    };

    // Add hashtags as tags
    const hashtags = tweet.hashtags || [];
    if (hashtags.length > 0) {
      frontmatter.hashtags = hashtags;
    }

    // Build markdown content
    let mdContent = '---\n';
    for (const [key, value] of Object.entries(frontmatter)) {
      if (Array.isArray(value)) {
        mdContent += `${key}:\n`;
        for (const item of value) {
          mdContent += `  - ${item}\n`;
        }
      } else {
        mdContent += `${key}: ${value}\n`;
      }
    }
    mdContent += '---\n\n';

    // Add author info
    mdContent += `# Tweet by @${authorUsername}\n\n`;
    mdContent += `**${authorDisplayName}** ([@${authorUsername}](${url}))\n\n`;

    // Add content
    mdContent += `${content}\n\n`;

    // Check for media
    const hasMedia = (tweet.images && tweet.images.length > 0) ||
                     (tweet.videos && tweet.videos.length > 0);

    if (hasMedia) {
      mdContent += '## Media\n\n';

      // Handle images
      if (tweet.images && tweet.images.length > 0) {
        for (const img of tweet.images) {
          const imgUrl = typeof img === 'string' ? img : img.url;
          if (imgUrl) {
            const imgFilename = path.basename(imgUrl.split('?')[0]);
            mdContent += `![Image](media/${imgFilename})\n\n`;
          }
        }
      }

      // Handle videos
      if (tweet.videos && tweet.videos.length > 0) {
        for (const vid of tweet.videos) {
          const vidUrl = typeof vid === 'string' ? vid : vid.url;
          if (vidUrl) {
            const vidFilename = path.basename(vidUrl.split('?')[0]);
            mdContent += `[Video](media/${vidFilename})\n\n`;
          }
        }
      }
    }

    // Add footer
    mdContent += '---\n\n';
    mdContent += `*Bookmarked from [X/Twitter](${url})*\n`;

    // Write markdown file
    await fs.writeFile(filepath, mdContent, 'utf-8');

    return { filepath, hasMedia, tweetDir, tweetId, url };
  } catch (error) {
    console.error(`   ❌ Error creating markdown for tweet ${tweet.tweet_id || 'unknown'}:`, error.message);
    return null;
  }
}

/**
 * Download media files for a tweet using gallery-dl
 */
async function downloadMedia(tweetDir, tweetId, tweetUrl) {
  const mediaDir = path.join(tweetDir, 'media');
  await fs.mkdir(mediaDir, { recursive: true });

  try {
    const result = await execCommandWithProgress('gallery-dl', [
      '--cookies-from-browser', config.browser,
      '--destination', mediaDir,
      '-q',  // Quiet mode
      tweetUrl
    ]);

    if (result.code === 0) {
      return true;
    }
    return false;
  } catch (error) {
    return false;
  }
}

/**
 * Main export function
 */
async function exportBookmarks() {
  console.log('🚀 Twitter/X Bookmarks to Obsidian Exporter\n');
  console.log(`📂 Output directory: ${config.outputDir}`);
  console.log(`🌐 Browser: ${config.browser}\n`);

  // Create output directory
  await fs.mkdir(config.outputDir, { recursive: true });

  // Fetch bookmarks
  const bookmarks = await fetchBookmarks();

  if (bookmarks.length === 0) {
    console.log('ℹ️  No bookmarks found.');
    return;
  }

  // Process each bookmark
  console.log('📝 Creating markdown files and downloading media...\n');
  let successCount = 0;
  let mediaCount = 0;

  for (let i = 0; i < bookmarks.length; i++) {
    const tweet = bookmarks[i];
    const progress = `[${i + 1}/${bookmarks.length}]`;

    console.log(`${progress} Processing bookmark ${tweet.tweet_id}...`);

    try {
      const result = await createMarkdownFile(tweet, config.outputDir);

      if (result) {
        successCount++;
        const relativePath = path.relative(process.cwd(), result.filepath);
        console.log(`${progress} ✅ Created: ${relativePath}`);

        // Download media if exists
        if (result.hasMedia) {
          console.log(`${progress}    📥 Downloading media...`);
          const mediaSuccess = await downloadMedia(result.tweetDir, result.tweetId, result.url);
          if (mediaSuccess) {
            mediaCount++;
            console.log(`${progress}    ✅ Media downloaded`);
          } else {
            console.log(`${progress}    ⚠️  Media download had issues`);
          }
        }
      } else {
        console.log(`${progress} ❌ Failed to create file`);
      }
    } catch (error) {
      console.log(`${progress} ❌ Error: ${error.message}`);
      console.log(error.stack);
    }
  }

  console.log('\n' + '='.repeat(60));
  console.log('✨ Export complete!\n');
  console.log(`   📄 Markdown files: ${successCount}/${bookmarks.length}`);
  console.log(`   📁 Saved to: ${config.outputDir}`);
  console.log('\n💡 Next steps:');
  console.log('   1. Download media: node download-media.js');
  console.log('   2. Copy folder to your Obsidian vault');
  console.log('='.repeat(60) + '\n');
}

// Run the exporter
exportBookmarks().catch((error) => {
  console.error('\n❌ Fatal error:', error.message);
  console.error(error.stack);
  process.exit(1);
});
