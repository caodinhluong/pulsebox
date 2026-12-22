import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { resolve } from 'node:path';

const bundlePath = resolve(import.meta.dirname, '../dist/pulsebox.iife.js');
const raw = readFileSync(bundlePath);
const gzipped = gzipSync(raw, { level: 9 });
const MAX_GZIP_BYTES = 10 * 1024; // 10 KB strict budget

const rawKb = (raw.length / 1024).toFixed(2);
const gzipKb = (gzipped.length / 1024).toFixed(2);

console.log(`[pulsebox-widget] raw=${rawKb} KB | gzip=${gzipKb} KB (budget: 10.00 KB)`);

if (gzipped.length > MAX_GZIP_BYTES) {
  console.error(
    `[pulsebox-widget] FAIL: gzip bundle (${gzipKb} KB) exceeded 10.00 KB budget!`,
  );
  process.exit(1);
}
