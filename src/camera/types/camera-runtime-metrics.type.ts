/**
 * Lightweight aggregated runtime metrics exposed optionally via `CameraLease`.
 */
export type CameraRuntimeMetrics = {
  /** Shared host-wide on-demand IDR / GOP decoder pool counters. */
  onDemandPool: {
    completed: number;
    failed: number;
    timeouts: number;
    restarts: number;
    active: number;
    queueDepth: number;
    lastDecodeMs: number;
    avgDecodeMs: number;
  };
};
