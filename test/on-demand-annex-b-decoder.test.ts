import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { decodeAnnexBToJpeg } from '../src/frame-extractor/index.js';

const require = createRequire(import.meta.url);

test('decodeAnnexBToJpeg decodes a single H.264 IDR and respects maxWidth without upscaling', async () => {
  const libav = require('@scrypted/libav') as { getFFmpegPath: () => string };
  const dir = await mkdtemp(join(tmpdir(), 'ain-nvr-test-idr-'));
  const h264Path = join(dir, 'idr.h264');
  try {
    execFileSync(
      libav.getFFmpegPath(),
      [
        '-y',
        '-f', 'lavfi',
        '-i', 'testsrc=duration=0.1:size=640x360:rate=10',
        '-frames:v', '1',
        '-c:v', 'libopenh264',
        '-pix_fmt', 'yuv420p',
        '-f', 'h264',
        h264Path,
      ],
      { stdio: 'pipe' },
    );
    const idr = await readFile(h264Path);

    // Downscale to 320px wide.
    const scaled = await decodeAnnexBToJpeg({
      accessUnits: [idr],
      maxWidth: 320,
      jpegQuality: 85,
    });
    assert.ok(scaled !== undefined);
    assert.ok(scaled.data.length > 0);
    assert.equal(scaled.width, 320);
    assert.equal(scaled.height, 180);

    // Never upscale beyond source width.
    const original = await decodeAnnexBToJpeg({
      accessUnits: [idr],
      maxWidth: 1280,
      jpegQuality: 0.85,
    });
    assert.ok(original !== undefined);
    assert.equal(original.width, 640);
    assert.equal(original.height, 360);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
