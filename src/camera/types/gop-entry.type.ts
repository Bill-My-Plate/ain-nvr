import type { BufferedMediaPacket } from './buffered-media-packet.type.js';

/** Internal GOP bucket tracked by the compressed ring buffer. */
export type GopEntry = {
  /** Stream generation of every packet in this GOP. */
  readonly streamGeneration: number;
  /** Keyframe presentation timestamp starting this GOP. */
  readonly startPtsMs: number;
  /** Packets in receive order starting at the IDR keyframe. */
  readonly packets: BufferedMediaPacket[];
  /** Total byte length of packets in this GOP. */
  bytes: number;
  /** Number of active in-flight extractions pinning this GOP. */
  pinCount: number;
};
