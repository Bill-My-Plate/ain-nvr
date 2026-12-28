/**
 * Options for extracting a single HD JPEG frame from the compressed event ring buffer.
 */
export type FrameExtractionOptions = {
  /** Target original capture timestamp in epoch milliseconds. */
  targetTimestampMs: number;
  /** Maximum acceptable absolute delta between target and actual frame timestamp (ms). */
  maxDeltaMs?: number | undefined;
  /** JPEG encoding quality (0..1 or 1..100). Defaults to 90. */
  jpegQuality?: number | undefined;
  /** Optional abort signal cancelling the extraction request. */
  signal?: AbortSignal | undefined;
};
