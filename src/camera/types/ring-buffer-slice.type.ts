import type { BufferedMediaPacket } from './buffered-media-packet.type.js';

/** Pinned GOP packet slice retained safely while an on-demand decode is active. */
export type RingBufferSlice = {
  /** Stream generation for every packet in this slice. */
  readonly streamGeneration: number;
  /** Ordered packets starting at the preceding IDR keyframe, sorted by DTS. */
  readonly packets: readonly BufferedMediaPacket[];
  /** Total byte size of pinned packets still counted in memory accounting. */
  readonly pinnedBytes: number;
  /** Releases the pin so memory accounting drops and evicted packets may be freed. */
  readonly release: () => void;
};
