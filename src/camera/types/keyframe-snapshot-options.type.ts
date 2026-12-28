/**
 * Options controlling on-demand decoding of the latest main-stream IDR keyframe.
 */
export type KeyframeSnapshotOptions = {
  /** Maximum output width in pixels (never upscales). Defaults to 512. */
  maxWidth?: number | undefined;
  /** JPEG encoding quality (0..1 or 1..100). Defaults to 85. */
  jpegQuality?: number | undefined;
  /** Optional abort signal cancelling the snapshot request. */
  signal?: AbortSignal | undefined;
};
