/**
 * Input describing one H.264 Annex-B keyframe or GOP slice to decode on demand.
 */
export type AnnexBDecodeRequest = {
  /** Complete Annex-B access units in monotonic decode order. */
  accessUnits: Buffer[];
  /** Optional SPS/PPS Annex-B header prepended if not already in the first unit. */
  codecConfig?: Buffer | undefined;
  /** Zero-based decoded frame index to pick when decoding a GOP slice. */
  targetFrameIndex?: number | undefined;
  /** Optional maximum output width in pixels (never upscales). */
  maxWidth?: number | undefined;
  /** JPEG encoding quality from 1 to 100 (or 0..1 normalized). */
  jpegQuality: number;
  /** Optional parent-owned temporary directory for crash-safe cleanup. */
  tempDir?: string | undefined;
  /** Optional abort signal to stop decoding early. */
  signal?: AbortSignal | undefined;
};
