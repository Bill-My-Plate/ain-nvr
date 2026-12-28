/**
 * Encoded JPEG output produced by on-demand Annex-B decoding.
 */
export type AnnexBDecodeResult = {
  /** Encoded JPEG image bytes. */
  data: Buffer;
  /** Output JPEG width in pixels. */
  width: number;
  /** Output JPEG height in pixels. */
  height: number;
  /** Presentation timestamp of the chosen frame reported by libav, when available. */
  pts?: number | undefined;
};
