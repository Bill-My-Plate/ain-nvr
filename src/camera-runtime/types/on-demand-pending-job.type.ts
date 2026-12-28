import type { AnnexBDecodeRequest, AnnexBDecodeResult } from '../../frame-extractor/index.js';
import type { deferred } from '../utils/deferred.util.js';

/**
 * Internal queue entry tracked by `OnDemandDecoderPool`.
 */
export type OnDemandPendingJob = {
  /** Monotonic job identifier matching IPC responses. */
  id: number;
  /** Serializable decode request payload. */
  request: Omit<AnnexBDecodeRequest, 'signal'>;
  /** Optional caller abort signal. */
  signal?: AbortSignal | undefined;
  /** Deferred promise settled when the child finishes or fails. */
  result: ReturnType<typeof deferred<AnnexBDecodeResult | undefined>>;
  /** Per-job timeout handle. */
  timeout: NodeJS.Timeout;
};
