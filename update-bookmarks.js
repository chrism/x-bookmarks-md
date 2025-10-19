#!/usr/bin/env node

/**
 * Incremental updater for X/Twitter bookmarks
 * - Creates markdown files only for new tweets (newest-first until a known tweet_id)
 * - Immediately downloads media for each new markdown via download-media.js --file
 */

import { spawn } from 'child_process';
import { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// CLI args
const args = process.argv.slice(2);
const config = {
  browser: 'chrome',
  outputDir: './x-bookmarks',
  limit: null,
};

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--browser' && args[i + 1]) {
    config.browser = args[++i];
  } else if (args[i] === '--output-dir' && args[i + 1]) {
    config.outputDir = args[++i];
  } else if (args[i] === '--limit' && args[i + 1]) {
    config.limit = parseInt(args[++i]);
  }
}

function exec(command, argv = [], options = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(command, argv, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => (stdout += d.toString()));
    proc.stderr.on('data', (d) => (stderr += d.toString()));
    proc.on('close', (code) => resolve({ code, stdout, stderr }));
    proc.on('error', (err) => reject(err));
  });
}

async function fetchBookmarks(browser) {
  const result = await exec('gallery-dl', [
    '--cookies-from-browser', browser,
    '--dump-json',
    '--simulate',
    'https://x.com/i/bookmarks',
  ]);

  if (result.stderr.includes('AuthenticationError') || result.stderr.includes('Login required') || result.stderr.includes('AuthRequired')) {
    throw new Error('Authentication failed');
  }

  const tweetMap = new Map();
  try {
    const fixed = result.stdout.trim().replace(/"tweet_id":\s*(\d{15,})/g, '"tweet_id":"$1"');
    const jsonData = JSON.parse(fixed);
    if (Array.isArray(jsonData)) {
      for (const item of jsonData) {
        if (Array.isArray(item) && item.length >= 2) {
          const type = item[0];
          const data = item[1];
          if (type === 2 && data && data.tweet_id) {
            data.tweet_id = String(data.tweet_id);
            if (!tweetMap.has(data.tweet_id)) tweetMap.set(data.tweet_id, data);
          }
        }
      }
    }
  } catch (e) {
    throw new Error('Failed to parse bookmarks JSON');
  }
  return Array.from(tweetMap.values());
}

function formatDate(dateStr) {
  try {
    const dt = new Date(dateStr);
    return dt.toISOString().replace('T', ' ').substring(0, 19);
  } catch {
    return dateStr;
  }
}

async function createMarkdown(tweet, outputDir) {
  const tweetId = tweet.tweet_id || tweet.id || 'unknown';
  const user = tweet.user || tweet.author || {};
  const authorDisplayName = user.nick || user.name || 'Unknown';
  const authorUsername = user.name || user.nick || 'unknown';
  const dateStr = tweet.date || '';
  const content = tweet.content || tweet.text || '';
  const url = `https://x.com/${authorUsername}/status/${tweetId}`;

  // filename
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
  const filename = `${timestamp}-${tweetId}.md`;
  const filepath = path.join(outputDir, filename);

  // frontmatter
  const frontmatter = {
    tweet_id: String(tweetId),
    author: authorDisplayName,
    username: authorUsername,
    date: formatDate(dateStr),
    url,
    tags: ['twitter', 'bookmark'],
  };
  const hashtags = tweet.hashtags || [];
  if (hashtags.length > 0) frontmatter.hashtags = hashtags;

  let md = '---\n';
  for (const [k, v] of Object.entries(frontmatter)) {
    if (Array.isArray(v)) {
      md += `${k}:\n`;
      for (const item of v) md += `  - ${item}\n`;
    } else {
      md += `${k}: ${v}\n`;
    }
  }
  md += '---\n\n';
  md += `${content}\n\n`;
  md += '---\n\n';
  md += `*Bookmarked from [X/Twitter](${url})*\n`;

  await fs.writeFile(filepath, md, 'utf-8');
  return filepath;
}

async function loadKnownTweetIds(outputDir) {
  const known = new Set();
  try {
    const entries = await fs.readdir(outputDir, { withFileTypes: true });
    for (const e of entries) {
      if (e.isFile() && e.name.endsWith('.md')) {
        const base = e.name.replace(/\.md$/, '');
        const maybeId = base.split('-').pop();
        if (/^\d{15,}$/.test(maybeId)) {
          known.add(maybeId);
        } else {
          try {
            const content = await fs.readFile(path.join(outputDir, e.name), 'utf-8');
            const m = content.match(/tweet_id:\s*(\d{15,})/);
            if (m) known.add(m[1]);
          } catch {}
        }
      }
    }
  } catch {}
  return known;
}

async function downloadMediaForFile(mdFile, browser) {
  await new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(__dirname, 'download-media.js'), '--file', mdFile, '--browser', browser], { stdio: 'inherit' });
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error('download-media failed'))));
    p.on('error', reject);
  });
}

async function main() {
  console.log('🔄 Incremental Update for X/Twitter Bookmarks');
  console.log(`📂 Output directory: ${config.outputDir}`);
  console.log(`🌐 Browser: ${config.browser}`);
  if (config.limit) console.log(`⚠️  Limit: ${config.limit}`);
  console.log();

  await fs.mkdir(config.outputDir, { recursive: true });

  // Load known tweet IDs from existing markdown
  const knownIds = await loadKnownTweetIds(config.outputDir);

  // Fetch all bookmarks
  const bookmarks = await fetchBookmarks(config.browser);

  // Sort newest-first by date (fallback: tweet_id desc)
  bookmarks.sort((a, b) => {
    const ad = new Date(a.date || 0).getTime();
    const bd = new Date(b.date || 0).getTime();
    if (bd !== ad) return bd - ad;
    return String(b.tweet_id).localeCompare(String(a.tweet_id));
  });

  let created = 0;
  let downloaded = 0;
  let stoppedAtKnown = false;

  for (const t of bookmarks) {
    const id = String(t.tweet_id || t.id || '');
    if (!id) continue;

    if (knownIds.has(id)) {
      stoppedAtKnown = true;
      break;
    }

    if (config.limit && created >= config.limit) break;

    const mdPath = await createMarkdown(t, config.outputDir);
    created++;

    // Download media for this new file
    try {
      await downloadMediaForFile(mdPath, config.browser);
      downloaded++;
    } catch {
      // media download failures are non-fatal for the updater
    }
  }

  console.log('\n' + '='.repeat(60));
  console.log('✨ Update complete');
  console.log(`   🆕 New markdown: ${created}`);
  console.log(`   📥 Media downloaded: ${downloaded}`);
  console.log(`   ⛔ Stopped at known tweet: ${stoppedAtKnown ? 'yes' : 'no'}`);
  console.log('='.repeat(60) + '\n');
}

main().catch((err) => {
  console.error('\n❌ Fatal error:', err.message);
  process.exit(1);
});


