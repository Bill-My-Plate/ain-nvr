/**
 * Decoded JPEG snapshot derived from the latest main-stream IDR keyframe.
 */
export type KeyframeSnapshotResult = {
  /** Encoded JPEG image bytes. */
  data: Buffer;
  /** Capture timestamp of the IDR keyframe in epoch milliseconds. */
  captureTimestampMs: number;
  /** Stream generation that produced this keyframe. */
  streamGeneration: number;
  /** Unique identifier of the IDR keyframe within its generation. */
  keyframeIdentity: string;
  /** Output JPEG width in pixels. */
  width: number;
  /** Output JPEG height in pixels. */
  height: number;
  /** Whether the encoded JPEG was served from cache or deduplicated in-flight work. */
  cacheHit: boolean;
};
