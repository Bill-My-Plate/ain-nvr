import { RING_BUFFER_DEFAULTS } from '../constants/ring-buffer-defaults.constant.js';

/**
 * Shared process-wide memory budget owner coordinating retained and pinned
 * compressed video bytes across all camera ring buffers on the host.
 */
export class GlobalRingBufferBudget {
  private usedBytes = 0;

  /** Creates a shared budget capped at `maxGlobalBytes` (default 256 MiB). */
  public constructor(
    public readonly maxGlobalBytes: number = RING_BUFFER_DEFAULTS.maxGlobalBytes,
  ) {}

  /** Total bytes currently reserved across all participating cameras. */
  public get totalBytes(): number {
    return this.usedBytes;
  }

  /** Remaining unreserved bytes before hitting the global budget ceiling. */
  public get availableBytes(): number {
    return Math.max(0, this.maxGlobalBytes - this.usedBytes);
  }

  /** Returns true if `bytes` fit within the remaining global budget. */
  public canAccommodate(bytes: number): boolean {
    return bytes >= 0 && this.usedBytes + bytes <= this.maxGlobalBytes;
  }

  /** Charges `bytes` against the shared global budget. */
  public add(bytes: number): void {
    if (bytes > 0) this.usedBytes += bytes;
  }

  /** Releases `bytes` back to the shared global budget, clamped at zero. */
  public remove(bytes: number): void {
    if (bytes > 0) this.usedBytes = Math.max(0, this.usedBytes - bytes);
  }
}
