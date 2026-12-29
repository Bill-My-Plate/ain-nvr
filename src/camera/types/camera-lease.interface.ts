import type { RecordingOptions } from './recording-options.interface.js';
import type { FrameOptions } from './frame-options.interface.js';
import type { RecordingHandle } from './recording-handle.interface.js';
import type { FrameHandle } from './frame-handle.interface.js';
import type { CameraStatus } from './camera-status.interface.js';
import type { CameraRuntimeMetrics } from './camera-runtime-metrics.type.js';
import type { FrameExtractionOptions } from './frame-extraction-options.type.js';
import type { FrameExtractionResult } from './frame-extraction-result.type.js';
import type { KeyframeSnapshotOptions } from './keyframe-snapshot-options.type.js';
import type { KeyframeSnapshotResult } from './keyframe-snapshot-result.type.js';
/**
 * Per-caller operations and status view for one shared camera owner.
 */
export interface CameraLease {
  /**
   * Stable identifier of the camera associated with this value.
   */
  readonly cameraId: string;
  /** Current camera status exposed through the lease. */
  readonly status: CameraStatus;
  /**
   * Callback invoked for subscribe Status.
   */
  subscribeStatus(listener: (status: CameraStatus) => void): () => void;
  /**
   * Starts a recording consumer on this camera lease.
   */
  startRecording(options: RecordingOptions): Promise<RecordingHandle>;
  /**
   * Starts a JPEG frame consumer on this camera lease.
   */
  startFrames(options: FrameOptions): Promise<FrameHandle>;
  /**
   * Returns a cached or freshly decoded JPEG snapshot of the latest main-stream IDR keyframe.
   */
  getKeyframeSnapshot?(options?: KeyframeSnapshotOptions): Promise<KeyframeSnapshotResult | undefined>;
  /**
   * Extracts a single HD JPEG frame near `targetTimestampMs` from the compressed event ring buffer.
   */
  extractFrameAt?(options: FrameExtractionOptions): Promise<FrameExtractionResult | undefined>;
  /**
   * Enables or pauses compressed event ring buffering on this camera session.
   */
  setEventBufferingEnabled?(enabled: boolean): Promise<void>;
  /**
   * Returns lightweight aggregated runtime metrics for the shared on-demand decoder pool.
   */
  getRuntimeMetrics?(): CameraRuntimeMetrics;
  /**
   * Releases this caller’s reference to the shared camera.
   */
  release(): Promise<void>;
}
