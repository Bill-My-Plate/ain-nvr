import assert from 'node:assert/strict';
import test from 'node:test';
import { CompressedRingBuffer } from '../src/camera/services/compressed-ring-buffer.class.js';
import { GlobalRingBufferBudget } from '../src/camera/services/global-ring-buffer-budget.class.js';
import { LatestKeyframeCache } from '../src/camera/services/latest-keyframe-cache.class.js';
import type { BufferedMediaPacket } from '../src/camera/types/buffered-media-packet.type.js';

function makePacket(overrides: Partial<BufferedMediaPacket> & { ptsMs: number }): BufferedMediaPacket {
  const data = overrides.data ?? Buffer.alloc(100, 1);
  return {
    data,
    ptsMs: overrides.ptsMs,
    dtsMs: overrides.dtsMs ?? overrides.ptsMs,
    streamGeneration: overrides.streamGeneration ?? 1,
    isKeyframe: overrides.isKeyframe ?? false,
    codecConfig: overrides.codecConfig,
    byteLength: data.length,
  };
}

test('LatestKeyframeCache deduplicates concurrent decodes and keys by stream generation', async () => {
  const cache = new LatestKeyframeCache('cam-1', 1024);
  let decodeCalls = 0;

  cache.recordKeyframe(makePacket({ ptsMs: 1_000, isKeyframe: true, streamGeneration: 1 }));

  const decode = async () => {
    decodeCalls += 1;
    await new Promise((resolve) => setTimeout(resolve, 15));
    return Buffer.from('jpeg-gen1');
  };

  const [first, second] = await Promise.all([
    cache.getOrDecodeSnapshot(512, 0.85, decode),
    cache.getOrDecodeSnapshot(512, 0.85, decode),
  ]);

  assert.equal(decodeCalls, 1);
  assert.equal(first?.streamGeneration, 1);
  assert.equal(second?.cacheHit, true);

  const cached = await cache.getOrDecodeSnapshot(512, 0.85, decode);
  assert.equal(decodeCalls, 1);
  assert.equal(cached?.cacheHit, true);

  cache.recordKeyframe(makePacket({ ptsMs: 2_000, isKeyframe: true, streamGeneration: 2 }));
  assert.equal(cache.cachedJpegBytes, 0);
  const gen2 = await cache.getOrDecodeSnapshot(512, 0.85, async () => Buffer.from('jpeg-gen2'));
  assert.equal(gen2?.streamGeneration, 2);
  assert.equal(gen2?.cacheHit, false);
});

test('CompressedRingBuffer drops oversized active GOP and awaits next IDR', () => {
  const budget = new GlobalRingBufferBudget(300);
  const ring = new CompressedRingBuffer(10_000, 220, budget);

  // Reject single packet larger than per-camera cap.
  assert.equal(ring.push(makePacket({ ptsMs: 500, isKeyframe: true, data: Buffer.alloc(250) })), false);
  assert.equal(ring.gopCount, 0);
  assert.equal(budget.totalBytes, 0);

  // Admit 100B IDR + 100B delta = 200B (fits 220B cap).
  assert.equal(ring.push(makePacket({ ptsMs: 1_000, isKeyframe: true })), true);
  assert.equal(ring.push(makePacket({ ptsMs: 1_040, isKeyframe: false })), true);
  assert.equal(ring.totalBytes, 200);

  // Second delta (100B) pushes active GOP to 300B > 220B -> discards active GOP and awaits next IDR.
  assert.equal(ring.push(makePacket({ ptsMs: 1_080, isKeyframe: false })), false);
  assert.equal(ring.gopCount, 0);
  assert.equal(ring.totalBytes, 0);
  assert.equal(budget.totalBytes, 0);

  // Delta while awaiting keyframe is rejected safely.
  assert.equal(ring.push(makePacket({ ptsMs: 1_120, isKeyframe: false })), false);
  // Next IDR recovers cleanly.
  assert.equal(ring.push(makePacket({ ptsMs: 2_000, isKeyframe: true })), true);
  assert.equal(ring.gopCount, 1);
});

test('CompressedRingBuffer enforces shared global budget across multiple cameras and pinned slices', () => {
  const budget = new GlobalRingBufferBudget(250);
  const camA = new CompressedRingBuffer(10_000, 200, budget);
  const camB = new CompressedRingBuffer(10_000, 200, budget);

  assert.equal(camA.push(makePacket({ ptsMs: 1_000, isKeyframe: true })), true);
  assert.equal(camB.push(makePacket({ ptsMs: 1_000, isKeyframe: true })), true);

  const pinnedA = camA.pinSliceForTimestamp(1_000, 1);
  assert.ok(pinnedA !== undefined);
  assert.equal(camA.inFlightPinnedBytes, 100);

  // camB requests 100B more (300B > 250B). camB's unpinned GOP is evicted -> fits at 200B.
  assert.equal(camB.push(makePacket({ ptsMs: 2_000, isKeyframe: true })), true);
  assert.equal(budget.totalBytes, 200);

  // Pin camB too: 200B pinned, requesting 100B more cannot reclaim -> rejected cleanly.
  const pinnedB = camB.pinSliceForTimestamp(2_000, 1);
  assert.ok(pinnedB !== undefined);
  assert.equal(camA.push(makePacket({ ptsMs: 3_000, isKeyframe: true })), false);
  assert.equal(budget.totalBytes, 200);

  pinnedA.release();
  pinnedA.release();
  assert.equal(camA.inFlightPinnedBytes, 0);
  assert.equal(budget.totalBytes, 100);
  pinnedB.release();
  assert.equal(budget.totalBytes, 100);

  camA.setEnabled(false);
  camB.setEnabled(false);
  assert.equal(budget.totalBytes, 0);
});

test('CompressedRingBuffer sorts pinned slice packets by DTS and resets on generation change', () => {
  const ring = new CompressedRingBuffer(10_000, 10_000);
  assert.equal(ring.push(makePacket({ ptsMs: 1_000, dtsMs: 1, isKeyframe: true, streamGeneration: 1 })), true);
  assert.equal(ring.push(makePacket({ ptsMs: 1_120, dtsMs: 2, streamGeneration: 1 })), true);
  assert.equal(ring.push(makePacket({ ptsMs: 1_040, dtsMs: 3, streamGeneration: 1 })), true);

  const slice = ring.pinSliceForTimestamp(1_120, 1);
  assert.ok(slice !== undefined);
  assert.deepEqual(
    slice.packets.map((p) => p.dtsMs),
    [1, 2, 3],
  );
  slice.release();

  // New generation drops old unpinned GOPs and refuses delta until new IDR arrives.
  assert.equal(ring.push(makePacket({ ptsMs: 2_000, dtsMs: 4, isKeyframe: false, streamGeneration: 2 })), false);
  assert.equal(ring.gopCount, 0);
  assert.equal(ring.push(makePacket({ ptsMs: 2_040, dtsMs: 5, isKeyframe: true, streamGeneration: 2 })), true);
  assert.equal(ring.gopCount, 1);
});
