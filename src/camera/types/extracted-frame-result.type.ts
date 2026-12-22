import type { TimestampSyncSource } from './timestamp-sync-source.type.js';

/** Metadata and JPEG payload returned by on-demand HD event frame extraction. */
export type ExtractedFrameResult = {
  /** Full-resolution JPEG image bytes. */
  readonly data: Buffer;
  /** Actual extracted frame timestamp in milliseconds on the common timeline. */
  readonly frameTimestampMs: number;
  /** Absolute difference between extracted and requested timestamps in milliseconds. */
  readonly deltaMs: number;
  /** Clock alignment mechanism used for the extracted frame. */
  readonly syncSource: TimestampSyncSource;
  /** Estimated synchronization uncertainty bound in milliseconds. */
  readonly syncUncertaintyMs: number;
  /** Stream generation from which the frame was extracted. */
  readonly streamGeneration: number;
};
