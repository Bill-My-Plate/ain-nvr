import {
  CompressedRingBuffer,
  LatestKeyframeCache,
  type BufferedMediaPacket,
} from '../../camera/index.js';
import type { MediaPacket, RtspStreamSession } from '../../stream-session/index.js';

/**
 * Attaches the independent keyframe cache and bounded compressed event ring
 * buffer to an existing RTSP session without opening another connection or
 * blocking disk recording.
 */
export class CameraPacketBufferController {
  private readonly keyframeCache: LatestKeyframeCache;
  private readonly ringBuffer: CompressedRingBuffer;
  private readonly unsubscribe: () => void;
  private closed = false;

  /** Subscribes synchronously to the session's live media packet stream. */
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
    },
  ) {
    this.keyframeCache = new LatestKeyframeCache(cameraId, options?.maxJpegCacheBytes);
    this.ringBuffer = new CompressedRingBuffer(
      options?.maxDurationMs,
      options?.maxBytesPerCamera,
    );
    // Stay disabled until an active event-extraction consumer enables buffering.
    this.ringBuffer.setEnabled(false);
    this.unsubscribe = session.subscribeMediaPackets((packet) => {
      if (this.closed) return;
      this.onPacket(packet);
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

  /** Clears stale-generation cached keyframes when the RTSP session advances generation. */
  public onGeneration(): void {
    const latest = this.keyframeCache.getLatest();
    if (latest !== undefined && latest.streamGeneration !== this.getGeneration()) {
      this.keyframeCache.clear();
    }
  }

  /** Detaches from the session and releases all unpinned buffered packets. */
  public close(): void {
    if (this.closed) return;
    this.closed = true;
    this.unsubscribe();
    this.ringBuffer.setEnabled(false);
    this.keyframeCache.clear();
  }

  /** Converts a live video packet into a shared immutable entry for both caches. */
  private onPacket(packet: MediaPacket): void {
    if (packet.track?.mediaType !== 'video') return;
    const raw = packet.rawInterleavedFrame;
    const nowMs = Date.now();
    const entry: BufferedMediaPacket = {
      data: raw,
      ptsMs: nowMs,
      dtsMs: nowMs,
      streamGeneration: packet.sessionGeneration ?? this.getGeneration(),
      isKeyframe: Boolean(packet.discontinuity),
      codecConfig: undefined,
      byteLength: raw.length,
    };
    if (entry.isKeyframe) {
      this.keyframeCache.recordKeyframe(entry);
    }
    this.ringBuffer.push(entry);
  }
}
