import type { BufferedMediaPacket } from './buffered-media-packet.type.js';

/** Latest independent IDR keyframe metadata kept separately from the event ring buffer. */
export type LatestKeyframeEntry = {
  /** Stream generation that produced this keyframe. */
  readonly streamGeneration: number;
  /** Monotonic identifier unique within the camera for this keyframe. */
  readonly keyframeIdentity: string;
  /** Capture/presentation timestamp of the keyframe in milliseconds. */
  readonly captureTimestampMs: number;
  /** Immutable compressed keyframe packet (may be shared with the ring buffer). */
  readonly packet: BufferedMediaPacket;
};
