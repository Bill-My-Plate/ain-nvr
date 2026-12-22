import type { BufferedMediaPacket } from '../types/buffered-media-packet.type.js';
import type { GopEntry } from '../types/gop-entry.type.js';
import type { RingBufferSlice } from '../types/ring-buffer-slice.type.js';
import { RING_BUFFER_DEFAULTS } from '../constants/ring-buffer-defaults.constant.js';
import { GlobalRingBufferBudget } from './global-ring-buffer-budget.class.js';

/**
 * Bounded GOP-aligned compressed access-unit ring buffer with strict
 * pre-admission memory control across duration, per-camera byte, and shared
 * global byte budgets. Never blocks disk recording.
 */
export class CompressedRingBuffer {
  private gops: GopEntry[] = [];
  private retainedBytes = 0;
  private pinnedBytes = 0;
  private droppedCount = 0;
  private awaitingKeyframe = true;
  private enabled = true;

  /** Creates a bounded ring buffer connected to an optional shared global budget. */
  public constructor(
    private readonly maxDurationMs: number = RING_BUFFER_DEFAULTS.maxDurationMs,
    private readonly maxBytesPerCamera: number = RING_BUFFER_DEFAULTS.maxBytesPerCamera,
    private readonly globalBudget?: GlobalRingBufferBudget,
  ) {}

  /** Total bytes charged by this buffer, including pinned in-flight GOPs. */
  public get totalBytes(): number {
    return this.retainedBytes + this.pinnedBytes;
  }

  /** Bytes currently retained solely by pinned in-flight extractions. */
  public get inFlightPinnedBytes(): number {
    return this.pinnedBytes;
  }

  /** Number of complete or active GOPs currently indexed in the ring. */
  public get gopCount(): number {
    return this.gops.length;
  }

  /** Number of access units rejected or dropped due to budget pressure. */
  public get droppedAdmissions(): number {
    return this.droppedCount;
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
      this.awaitingKeyframe = true;
    }
  }

  /**
   * Attempts to admit one assembled video access unit with strict pre-admission
   * capacity enforcement. Returns `false` if rejected or dropped so callers
   * never block recording.
   */
  public push(packet: BufferedMediaPacket): boolean {
    if (!this.enabled) return false;
    const incoming = packet.byteLength;

    if (incoming < 0 || incoming > this.maxBytesPerCamera) {
      this.discardActiveGop();
      this.droppedCount += 1;
      return false;
    }

    const lastGop = this.gops[this.gops.length - 1];
    if (lastGop !== undefined && lastGop.streamGeneration !== packet.streamGeneration) {
      this.evictAllUnpinned();
      this.awaitingKeyframe = true;
    }

    if (!packet.isKeyframe && this.awaitingKeyframe) {
      this.droppedCount += 1;
      return false;
    }

    if (!this.ensureCapacity(incoming, packet.ptsMs)) {
      if (!packet.isKeyframe) {
        // Active GOP could not fit; drop it and wait for the next valid IDR.
        this.discardActiveGop();
      }
      this.droppedCount += 1;
      return false;
    }

    if (packet.isKeyframe) {
      const gop: GopEntry = {
        streamGeneration: packet.streamGeneration,
        startPtsMs: packet.ptsMs,
        packets: [packet],
        bytes: incoming,
        pinCount: 0,
      };
      this.gops.push(gop);
      this.awaitingKeyframe = false;
      this.charge(incoming);
      return true;
    }

    const current = this.gops[this.gops.length - 1];
    if (current === undefined || current.streamGeneration !== packet.streamGeneration) {
      this.awaitingKeyframe = true;
      this.droppedCount += 1;
      return false;
    }

    current.packets.push(packet);
    current.bytes += incoming;
    this.charge(incoming);
    return true;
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
            this.globalBudget?.remove(pinnedGop.bytes);
          }
        }
      },
    };
  }

  /** Evicts expired or oldest GOPs before admitting `incomingBytes`. */
  private ensureCapacity(incomingBytes: number, latestPtsMs: number): boolean {
    while (this.gops.length > 0) {
      const oldest = this.gops[0];
      if (oldest === undefined) break;

      const exceedsDuration = latestPtsMs - oldest.startPtsMs > this.maxDurationMs;
      const exceedsCameraBytes = this.totalBytes + incomingBytes > this.maxBytesPerCamera;
      const exceedsGlobalBytes =
        this.globalBudget !== undefined && !this.globalBudget.canAccommodate(incomingBytes);

      if (!exceedsDuration && !exceedsCameraBytes && !exceedsGlobalBytes) {
        return true;
      }

      this.gops.shift();
      if (oldest.pinCount === 0) {
        this.retainedBytes -= oldest.bytes;
        this.globalBudget?.remove(oldest.bytes);
      }
    }

    const fitsCamera = this.totalBytes + incomingBytes <= this.maxBytesPerCamera;
    const fitsGlobal =
      this.globalBudget === undefined || this.globalBudget.canAccommodate(incomingBytes);
    return fitsCamera && fitsGlobal;
  }

  /** Drops the active tail GOP (if unpinned) and waits for the next IDR keyframe. */
  private discardActiveGop(): void {
    const active = this.gops.pop();
    if (active !== undefined && active.pinCount === 0) {
      this.retainedBytes -= active.bytes;
      this.globalBudget?.remove(active.bytes);
    }
    this.awaitingKeyframe = true;
  }

  /** Removes all unpinned GOPs immediately. */
  private evictAllUnpinned(): void {
    const keep: GopEntry[] = [];
    for (const gop of this.gops) {
      if (gop.pinCount > 0) {
        keep.push(gop);
      } else {
        this.retainedBytes -= gop.bytes;
        this.globalBudget?.remove(gop.bytes);
      }
    }
    this.gops = keep;
  }

  /** Charges newly admitted bytes against local and shared global budgets. */
  private charge(bytes: number): void {
    this.retainedBytes += bytes;
    this.globalBudget?.add(bytes);
  }
}
