import type { AnnexBDecodeRequest } from '../../frame-extractor/index.js';

/**
 * IPC command sent to the lazy on-demand Annex-B decoder child process.
 */
export type OnDemandDecodeRequestMessage = {
  /** Monotonic request identifier used to correlate replies. */
  id: number;
  /** Serializable Annex-B decode parameters. */
  request: Omit<AnnexBDecodeRequest, 'signal'>;
};
