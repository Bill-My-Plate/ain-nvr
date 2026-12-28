import type { AnnexBDecodeResult } from '../../frame-extractor/index.js';

/**
 * IPC reply emitted by the lazy on-demand Annex-B decoder child process.
 */
export type OnDemandDecodeResponseMessage = {
  /** Request identifier matching the originating decode command. */
  id: number;
  /** Decoded JPEG output when successful. */
  result?: AnnexBDecodeResult | undefined;
  /** Error message when decoding fails. */
  error?: { message: string } | undefined;
};
