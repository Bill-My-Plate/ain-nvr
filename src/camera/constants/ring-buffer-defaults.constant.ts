/** Default limits and timing thresholds for keyframe caching and ring-buffer extraction. */
export const RING_BUFFER_DEFAULTS = {
  /** Maximum event ring buffer duration per camera in milliseconds. */
  maxDurationMs: 10_000,
  /** Maximum compressed packet bytes retained per camera (12 MiB). */
  maxBytesPerCamera: 12 * 1024 * 1024,
  /** Process-wide compressed packet budget across all cameras (256 MiB). */
  maxGlobalBytes: 256 * 1024 * 1024,
  /** Maximum encoded JPEG preview cache bytes per camera (4 MiB). */
  maxJpegCacheBytesPerCamera: 4 * 1024 * 1024,
  /** Preferred maximum timestamp delta for HD event extraction (ms). */
  preferredTimestampDeltaMs: 100,
  /** Initial maximum acceptable timestamp delta before falling back (ms). */
  maxTimestampDeltaMs: 250,
  /** Maximum preview snapshot width in pixels without upscaling. */
  defaultSnapshotMaxWidth: 512,
  /** Default snapshot JPEG quality factor (0-1). */
  defaultSnapshotJpegQuality: 0.85,
  /** Maximum concurrent on-demand HD extractions per camera. */
  maxConcurrentExtractionsPerCamera: 1,
  /** Maximum concurrent on-demand HD extractions across the process. */
  maxConcurrentExtractionsGlobal: 2,
} as const;
