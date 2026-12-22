import assert from 'node:assert/strict';
import test from 'node:test';
import { CompressedRingBuffer } from '../src/camera/services/compressed-ring-buffer.class.js';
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

  // Repeating same keyframe + options hits JPEG cache without decoding.
  const cached = await cache.getOrDecodeSnapshot(512, 0.85, decode);
  assert.equal(decodeCalls, 1);
  assert.equal(cached?.cacheHit, true);

  // New stream generation invalidates stale-generation cache.
  cache.recordKeyframe(makePacket({ ptsMs: 2_000, isKeyframe: true, streamGeneration: 2 }));
  assert.equal(cache.cachedJpegBytes, 0);
  const gen2 = await cache.getOrDecodeSnapshot(512, 0.85, async () => Buffer.from('jpeg-gen2'));
  assert.equal(gen2?.streamGeneration, 2);
  assert.equal(gen2?.cacheHit, false);
});

test('CompressedRingBuffer enforces duration, byte, and global budgets including pinned slices', () => {
  let globalBytes = 0;
  const ring = new CompressedRingBuffer(5_000, 250, {
    add: (b) => { globalBytes += b; },
    remove: (b) => { globalBytes -= b; },
    getTotal: () => globalBytes,
    maxGlobalBytes: 400,
  });

  // Ignore orphan P-frames before first IDR.
  ring.push(makePacket({ ptsMs: 500, isKeyframe: false }));
  assert.equal(ring.gopCount, 0);

  // GOP 1: 100 bytes at t=1000ms
  ring.push(makePacket({ ptsMs: 1_000, isKeyframe: true }));
  // Pin GOP 1 before pushing newer GOPs that evict it from the ring.
  const slice = ring.pinSliceForTimestamp(1_000, 1);
  assert.ok(slice !== undefined);
  assert.equal(ring.inFlightPinnedBytes, 100);

  // Push GOP 2 & GOP 3 (triggers eviction of GOP 1 from ring, but pinned bytes stay charged).
  ring.push(makePacket({ ptsMs: 3_000, isKeyframe: true }));
  ring.push(makePacket({ ptsMs: 7_000, isKeyframe: true }));
  assert.equal(ring.inFlightPinnedBytes, 100);
  assert.equal(globalBytes, ring.totalBytes);

  // Releasing pinned slice frees its accounted bytes once evicted.
  slice.release();
  assert.equal(ring.inFlightPinnedBytes, 0);
  assert.equal(globalBytes, ring.totalBytes);

  // Disabling ring buffering clears unpinned GOPs without affecting caller.
  ring.setEnabled(false);
  assert.equal(ring.gopCount, 0);
  assert.equal(ring.totalBytes, 0);
  assert.equal(globalBytes, 0);
});

test('CompressedRingBuffer sorts pinned slice packets by DTS for B-frame safety', () => {
  const ring = new CompressedRingBuffer(10_000, 10_000);
  ring.push(makePacket({ ptsMs: 1_000, dtsMs: 1_000, isKeyframe: true }));
  ring.push(makePacket({ ptsMs: 1_120, dtsMs: 1_040 }));
  ring.push(makePacket({ ptsMs: 1_040, dtsMs: 1_080 }));

  const slice = ring.pinSliceForTimestamp(1_120, 1);
  assert.ok(slice !== undefined);
  assert.deepEqual(
    slice.packets.map((p) => p.dtsMs),
    [1_000, 1_040, 1_080],
  );
  slice.release();
});
