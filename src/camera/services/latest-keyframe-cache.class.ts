import type { BufferedMediaPacket } from '../types/buffered-media-packet.type.js';
import type { LatestKeyframeEntry } from '../types/latest-keyframe-entry.type.js';
import { RING_BUFFER_DEFAULTS } from '../constants/ring-buffer-defaults.constant.js';

/**
 * Tracks the latest IDR keyframe per camera independently from the compressed
 * event ring buffer, plus a bounded encoded JPEG cache keyed by camera,
 * stream generation, keyframe identity, width, and quality.
 */
export class LatestKeyframeCache {
  private latest: LatestKeyframeEntry | undefined;
  private sequence = 0;
  private jpegBytes = 0;
  private readonly jpegCache = new Map<string, { data: Buffer; captureTimestampMs: number }>();
  private readonly inFlight = new Map<
    string,
    Promise<{ data: Buffer; captureTimestampMs: number; streamGeneration: number; keyframeIdentity: string }>
  >();

  /** Creates a keyframe cache with an explicit JPEG cache byte cap. */
  public constructor(
    private readonly cameraId: string,
    private readonly maxJpegCacheBytes: number = RING_BUFFER_DEFAULTS.maxJpegCacheBytesPerCamera,
  ) {}

  /** Records a new IDR keyframe packet, clearing stale-generation JPEG entries if needed. */
  public recordKeyframe(packet: BufferedMediaPacket): LatestKeyframeEntry {
    if (this.latest !== undefined && this.latest.streamGeneration !== packet.streamGeneration) {
      this.clearJpegCache();
    }
    this.sequence += 1;
    const entry: LatestKeyframeEntry = {
      streamGeneration: packet.streamGeneration,
      keyframeIdentity: `g${packet.streamGeneration}-k${this.sequence}`,
      captureTimestampMs: packet.ptsMs,
      packet,
    };
    this.latest = entry;
    return entry;
  }

  /** Returns the latest recorded keyframe entry, if any. */
  public getLatest(): LatestKeyframeEntry | undefined {
    return this.latest;
  }

  /** Clears cached state when the stream generation resets or closes. */
  public clear(): void {
    this.latest = undefined;
    this.clearJpegCache();
  }

  /** Current encoded JPEG cache byte usage. */
  public get cachedJpegBytes(): number {
    return this.jpegBytes;
  }

  /** Builds a cache key including camera, stream generation, keyframe identity, width, and quality. */
  public buildCacheKey(
    entry: LatestKeyframeEntry,
    maxWidth: number,
    jpegQuality: number,
  ): string {
    return `${this.cameraId}|g${entry.streamGeneration}|${entry.keyframeIdentity}|w${maxWidth}|q${jpegQuality}`;
  }

  /**
   * Returns a cached snapshot JPEG for the latest IDR keyframe, or deduplicates
   * concurrent decode requests targeting the exact same keyframe and options.
   */
  public async getOrDecodeSnapshot(
    maxWidth: number,
    jpegQuality: number,
    decode: (entry: LatestKeyframeEntry) => Promise<Buffer>,
  ): Promise<
    | {
        data: Buffer;
        captureTimestampMs: number;
        streamGeneration: number;
        keyframeIdentity: string;
        cacheHit: boolean;
      }
    | undefined
  > {
    const entry = this.latest;
    if (entry === undefined) return undefined;

    const key = this.buildCacheKey(entry, maxWidth, jpegQuality);
    const cached = this.jpegCache.get(key);
    if (cached !== undefined) {
      // Refresh LRU insertion order.
      this.jpegCache.delete(key);
      this.jpegCache.set(key, cached);
      return {
        data: cached.data,
        captureTimestampMs: cached.captureTimestampMs,
        streamGeneration: entry.streamGeneration,
        keyframeIdentity: entry.keyframeIdentity,
        cacheHit: true,
      };
    }

    const existing = this.inFlight.get(key);
    if (existing !== undefined) {
      const result = await existing;
      return { ...result, cacheHit: true };
    }

    const pending = decode(entry)
      .then((data) => {
        if (this.latest?.streamGeneration === entry.streamGeneration) {
          this.putJpeg(key, data, entry.captureTimestampMs);
        }
        return {
          data,
          captureTimestampMs: entry.captureTimestampMs,
          streamGeneration: entry.streamGeneration,
          keyframeIdentity: entry.keyframeIdentity,
        };
      })
      .finally(() => {
        this.inFlight.delete(key);
      });

    this.inFlight.set(key, pending);
    const result = await pending;
    return { ...result, cacheHit: false };
  }

  /** Inserts an encoded JPEG while enforcing the configured byte cap. */
  private putJpeg(key: string, data: Buffer, captureTimestampMs: number): void {
    if (data.length > this.maxJpegCacheBytes) return;
    const prev = this.jpegCache.get(key);
    if (prev !== undefined) {
      this.jpegBytes -= prev.data.length;
      this.jpegCache.delete(key);
    }
    while (this.jpegBytes + data.length > this.maxJpegCacheBytes && this.jpegCache.size > 0) {
      const oldestKey = this.jpegCache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.jpegCache.get(oldestKey);
      this.jpegCache.delete(oldestKey);
      if (oldest !== undefined) this.jpegBytes -= oldest.data.length;
    }
    this.jpegCache.set(key, { data, captureTimestampMs });
    this.jpegBytes += data.length;
  }

  /** Clears all cached JPEG entries and resets byte accounting. */
  private clearJpegCache(): void {
    this.jpegCache.clear();
    this.jpegBytes = 0;
  }
}
