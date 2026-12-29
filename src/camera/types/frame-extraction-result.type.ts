/**
 * Result returned by on-demand HD event frame extraction from the compressed ring buffer.
 */
export type FrameExtractionResult = {
  /** Encoded JPEG image bytes. */
  data: Buffer;
  /** Actual presentation timestamp of the extracted frame in epoch milliseconds. */
  actualTimestampMs: number;
  /** Absolute difference between target and actual capture timestamp (ms). */
  deltaMs: number;
  /** Stream generation that produced the extracted frame. */
  streamGeneration: number;
  /** Output JPEG width in pixels. */
  width: number;
  /** Output JPEG height in pixels. */
  height: number;
  /** Honest timestamp sync provenance when available from the clock indexer. */
  syncSource?: 'rtcp-sr' | 'arrival' | undefined;
  /** Age in milliseconds of the last accepted sync anchor when available. */
  anchorAgeMs?: number | undefined;
};
