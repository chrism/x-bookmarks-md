#!/usr/bin/env node

/**
 * Migrate existing markdown files to simplified format and Obsidian embeds.
 * - Removes duplicated headings and author subheading
 * - Removes legacy "## Media" sections and old link syntax
 * - Inserts Obsidian embeds ![[media/<base>_N.ext]] before footer
 */

import { promises as fs } from 'fs';
import path from 'path';

const ROOT = path.resolve('./x-bookmarks');

async function findMarkdownFiles(dir) {
  const files = [];
  async function scan(current) {
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(current, e.name);
      if (e.isDirectory() && e.name !== 'media') {
        await scan(full);
      } else if (e.isFile() && e.name.endsWith('.md')) {
        files.push(full);
      }
    }
  }
  await scan(dir);
  return files;
}

async function migrateFile(mdFile) {
  let content = await fs.readFile(mdFile, 'utf-8');

  // Identify base filename
  const baseFilename = path.basename(mdFile, '.md');

  // Locate footer marker
  let footerIndex = content.lastIndexOf('\n---\n\n*Bookmarked from');
  if (footerIndex === -1) footerIndex = content.indexOf('---\n\n*Bookmarked from');
  if (footerIndex === -1) return false; // skip files without footer

  // Remove legacy media section and author headings
  let before = content.substring(0, footerIndex);

  const mediaHeadingIndex = before.indexOf('## Media');
  if (mediaHeadingIndex !== -1) before = before.substring(0, mediaHeadingIndex);

  before = before.replace(/^#\s+Tweet by\s+@\S+\s*\n/gm, '');
  before = before.replace(/^\*\*[^*]+\*\*\s*\(\[@[^\]]+\]\([^\)]+\)\)\s*\n/gm, '');

  // Remove legacy link lines
  before = before.replace(/^(?:!\[[^\]]*\]\(media\/[^)]+\)|\[Video\]\(media\/[^)]+\))\s*\n/gm, '');

  // Find matching media files in media dir
  const mediaDir = path.join(path.dirname(mdFile), 'media');
  let embeds = '';
  try {
    const allMedia = await fs.readdir(mediaDir);
    const matched = allMedia
      .filter((f) => f.startsWith(baseFilename))
      .sort((a, b) => a.localeCompare(b));

    for (const f of matched) {
      const ext = path.extname(f).toLowerCase();
      if ([ '.jpg', '.jpeg', '.png', '.gif', '.webp', '.mp4', '.mov', '.webm' ].includes(ext)) {
        embeds += `![[media/${f}]]\n`;
      }
    }
  } catch {
    // no media dir, skip embeds
  }

  if (embeds && !before.endsWith('\n\n')) before += '\n';
  const newContent = embeds ? before + embeds + content.substring(footerIndex) : before + content.substring(footerIndex);

  if (newContent !== content) {
    await fs.writeFile(mdFile, newContent, 'utf-8');
    return true;
  }
  return false;
}

async function main() {
  console.log('🔧 Migrating markdown files to Obsidian-friendly format...');
  const files = await findMarkdownFiles(ROOT);
  let changed = 0;
  for (const f of files) {
    const ok = await migrateFile(f);
    if (ok) changed++;
  }
  console.log(`✅ Done. Updated ${changed}/${files.length} file(s).`);
}

main().catch((err) => {
  console.error('❌ Error:', err.message);
  process.exit(1);
});




