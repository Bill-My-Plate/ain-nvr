import type { BufferedMediaPacket } from '../types/buffered-media-packet.type.js';
import type { GopEntry } from '../types/gop-entry.type.js';
import type { RingBufferSlice } from '../types/ring-buffer-slice.type.js';
import { RING_BUFFER_DEFAULTS } from '../constants/ring-buffer-defaults.constant.js';

/**
 * Bounded GOP-aligned compressed event ring buffer with duration, per-camera
 * byte, and global byte accounting that includes pinned/in-flight GOPs.
 */
export class CompressedRingBuffer {
  private gops: GopEntry[] = [];
  private retainedBytes = 0;
  private pinnedBytes = 0;
  private enabled = true;
  private globalBudgetHook:
    | {
        add: (bytes: number) => void;
        remove: (bytes: number) => void;
        getTotal: () => number;
        maxGlobalBytes: number;
      }
    | undefined;

  /** Creates a bounded ring buffer for one camera stream. */
  public constructor(
    private readonly maxDurationMs: number = RING_BUFFER_DEFAULTS.maxDurationMs,
    private readonly maxBytesPerCamera: number = RING_BUFFER_DEFAULTS.maxBytesPerCamera,
    globalBudgetHook?: {
      add: (bytes: number) => void;
      remove: (bytes: number) => void;
      getTotal: () => number;
      maxGlobalBytes: number;
    },
  ) {
    this.globalBudgetHook = globalBudgetHook;
  }

  /** Total bytes charged by this buffer, including pinned in-flight GOPs. */
  public get totalBytes(): number {
    return this.retainedBytes + this.pinnedBytes;
  }

  /** Bytes currently retained solely by pinned in-flight extractions. */
  public get inFlightPinnedBytes(): number {
    return this.pinnedBytes;
  }

  /** Number of complete or active GOPs currently retained in the ring. */
  public get gopCount(): number {
    return this.gops.length;
  }

  /** Whether event ring buffering is currently active. */
  public get isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Enables or pauses event ring buffering without affecting disk recording or
   * the separate latest keyframe cache. When disabled, unpinned GOPs are freed.
   */
  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.evictAllUnpinned();
    }
  }

  /** Appends one compressed packet synchronously and enforces all budgets. */
  public push(packet: BufferedMediaPacket): void {
    if (!this.enabled) return;

    // Drop stale packets from a previous generation by resetting unpinned GOPs.
    const lastGop = this.gops[this.gops.length - 1];
    if (lastGop !== undefined && lastGop.streamGeneration !== packet.streamGeneration) {
      this.evictAllUnpinned();
    }

    if (packet.isKeyframe) {
      const gop: GopEntry = {
        streamGeneration: packet.streamGeneration,
        startPtsMs: packet.ptsMs,
        packets: [packet],
        bytes: packet.byteLength,
        pinCount: 0,
      };
      this.gops.push(gop);
      this.charge(packet.byteLength);
    } else {
      const current = this.gops[this.gops.length - 1];
      if (current === undefined || current.streamGeneration !== packet.streamGeneration) {
        // Ignore orphan P/B frames until an IDR keyframe arrives.
        return;
      }
      current.packets.push(packet);
      current.bytes += packet.byteLength;
      this.charge(packet.byteLength);
    }

    this.evictAsNeeded(packet.ptsMs);
  }

  /**
   * Pins the GOP containing `targetTimestampMs` for safe on-demand decoding.
   * Callers MUST invoke `slice.release()` in a `finally` block.
   */
  public pinSliceForTimestamp(
    targetTimestampMs: number,
    streamGeneration: number,
  ): RingBufferSlice | undefined {
    let candidate: GopEntry | undefined;
    for (const gop of this.gops) {
      if (gop.streamGeneration !== streamGeneration) continue;
      if (gop.startPtsMs <= targetTimestampMs) {
        candidate = gop;
      } else {
        break;
      }
    }
    if (candidate === undefined) return undefined;

    if (candidate.pinCount === 0) {
      // Move bytes from retained to pinned accounting so they stay charged even if evicted from ring.
      this.retainedBytes -= candidate.bytes;
      this.pinnedBytes += candidate.bytes;
    }
    candidate.pinCount += 1;
    const pinnedGop = candidate;
    let released = false;

    const orderedPackets = [...pinnedGop.packets].sort((a, b) => a.dtsMs - b.dtsMs);
    return {
      streamGeneration: pinnedGop.streamGeneration,
      packets: orderedPackets,
      pinnedBytes: pinnedGop.bytes,
      release: (): void => {
        if (released) return;
        released = true;
        pinnedGop.pinCount -= 1;
        if (pinnedGop.pinCount === 0) {
          const stillInRing = this.gops.includes(pinnedGop);
          this.pinnedBytes -= pinnedGop.bytes;
          if (stillInRing) {
            this.retainedBytes += pinnedGop.bytes;
          } else {
            this.globalBudgetHook?.remove(pinnedGop.bytes);
          }
        }
      },
    };
  }

  /** Removes all unpinned GOPs immediately. */
  private evictAllUnpinned(): void {
    const keep: GopEntry[] = [];
    for (const gop of this.gops) {
      if (gop.pinCount > 0) {
        keep.push(gop);
      } else {
        this.retainedBytes -= gop.bytes;
        this.globalBudgetHook?.remove(gop.bytes);
      }
    }
    this.gops = keep;
  }

  /** Evicts oldest unpinned GOPs to satisfy duration, per-camera byte, and global byte caps. */
  private evictAsNeeded(latestPtsMs: number): void {
    while (this.gops.length > 1) {
      const oldest = this.gops[0];
      if (oldest === undefined) break;

      const exceedsDuration = latestPtsMs - oldest.startPtsMs > this.maxDurationMs;
      const exceedsCameraBytes = this.totalBytes > this.maxBytesPerCamera;
      const exceedsGlobalBytes =
        this.globalBudgetHook !== undefined &&
        this.globalBudgetHook.getTotal() > this.globalBudgetHook.maxGlobalBytes;

      if (!exceedsDuration && !exceedsCameraBytes && !exceedsGlobalBytes) {
        break;
      }

      this.gops.shift();
      if (oldest.pinCount === 0) {
        this.retainedBytes -= oldest.bytes;
        this.globalBudgetHook?.remove(oldest.bytes);
      }
      // If pinned, its bytes remain charged in `pinnedBytes` and `globalBudgetHook` until release().
    }
  }

  /** Charges newly buffered bytes against local and optional global budgets. */
  private charge(bytes: number): void {
    this.retainedBytes += bytes;
    this.globalBudgetHook?.add(bytes);
  }
}
