import {
  CompressedRingBuffer,
  GlobalRingBufferBudget,
  LatestKeyframeCache,
  type BufferedMediaPacket,
} from '../../camera/index.js';
import type { RtspStreamSession } from '../../stream-session/index.js';

/**
 * Attaches the independent keyframe cache and bounded compressed event ring
 * buffer to an existing RTSP session using assembled H.264 access units
 * (never raw interleaved frames or `packet.discontinuity` as a keyframe flag).
 */
export class CameraPacketBufferController {
  private readonly keyframeCache: LatestKeyframeCache;
  private readonly ringBuffer: CompressedRingBuffer;
  private readonly unsubscribe: () => void;
  private activeCodecConfig: Buffer | undefined;
  private decodeSequence = 0;
  private closed = false;

  /** Subscribes to assembled video access units on the existing session. */
  public constructor(
    session: RtspStreamSession,
    cameraId: string,
    private readonly getGeneration: () => number,
    options?: {
      /** Maximum duration retained in the event ring buffer (ms). */
      maxDurationMs?: number;
      /** Maximum bytes retained per camera in the event ring buffer. */
      maxBytesPerCamera?: number;
      /** Maximum bytes retained in the encoded JPEG preview cache. */
      maxJpegCacheBytes?: number;
      /** Shared host-level memory budget coordinating all cameras. */
      globalBudget?: GlobalRingBufferBudget;
    },
  ) {
    this.keyframeCache = new LatestKeyframeCache(cameraId, options?.maxJpegCacheBytes);
    this.ringBuffer = new CompressedRingBuffer(
      options?.maxDurationMs,
      options?.maxBytesPerCamera,
      options?.globalBudget,
    );
    // Stay disabled until an active event-extraction consumer enables buffering.
    this.ringBuffer.setEnabled(false);
    this.unsubscribe = session.subscribeVideoAccessUnits((unit) => {
      if (this.closed) return;
      this.onAccessUnit(unit);
    });
  }

  /** Latest IDR keyframe cache (independent from the event ring buffer). */
  public get keyframes(): LatestKeyframeCache {
    return this.keyframeCache;
  }

  /** Bounded GOP-aligned compressed event ring buffer. */
  public get events(): CompressedRingBuffer {
    return this.ringBuffer;
  }

  /** Enables or pauses event ring buffering without affecting keyframe previews or recording. */
  public setRingBufferEnabled(enabled: boolean): void {
    this.ringBuffer.setEnabled(enabled);
  }

  /** Clears stale-generation cached keyframes and codec config on generation change. */
  public onGeneration(): void {
    const latest = this.keyframeCache.getLatest();
    if (latest !== undefined && latest.streamGeneration !== this.getGeneration()) {
      this.activeCodecConfig = undefined;
      this.keyframeCache.clear();
    }
  }

  /** Detaches from the session and releases all unpinned buffered access units. */
  public close(): void {
    if (this.closed) return;
    this.closed = true;
    this.unsubscribe();
    this.activeCodecConfig = undefined;
    this.ringBuffer.setEnabled(false);
    this.keyframeCache.clear();
  }

  /** Stores one complete Annex-B access unit using real IDR and RTP media timing. */
  private onAccessUnit(unit: Parameters<Parameters<RtspStreamSession['subscribeVideoAccessUnits']>[0]>[0]): void {
    const generation = this.getGeneration();
    const isKeyframe = unit.type === 'key';
    if (unit.configuration !== undefined) {
      this.activeCodecConfig = Buffer.concat([
        unit.configuration.sps,
        unit.configuration.pps,
      ]);
    }
    const ptsMs = unit.wallClockTimeMs > 0
      ? unit.wallClockTimeMs
      : unit.timestampUs / 1_000;
    this.decodeSequence += 1;
    const entry: BufferedMediaPacket = {
      data: unit.data,
      ptsMs,
      // Access units arrive from H264AccessUnitAssembler in monotonic decode order.
      dtsMs: this.decodeSequence,
      streamGeneration: generation,
      isKeyframe,
      codecConfig: this.activeCodecConfig,
      byteLength: unit.data.length,
    };
    if (isKeyframe) {
      this.keyframeCache.recordKeyframe(entry);
    }
    this.ringBuffer.push(entry);
  }
}
