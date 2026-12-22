/** One immutable compressed packet retained by the keyframe cache or ring buffer. */
export type BufferedMediaPacket = {
  /** Raw compressed payload or interleaved frame bytes. */
  readonly data: Buffer;
  /** Presentation timestamp in milliseconds on the session's common timeline. */
  readonly ptsMs: number;
  /** Decode timestamp in milliseconds used for B-frame-safe decoder ordering. */
  readonly dtsMs: number;
  /** Stream generation that produced this packet. */
  readonly streamGeneration: number;
  /** Whether this packet starts an independent IDR keyframe access unit. */
  readonly isKeyframe: boolean;
  /** Codec parameter set bytes (H.264 SPS/PPS or H.265 VPS/SPS/PPS) active for this GOP. */
  readonly codecConfig: Buffer | undefined;
  /** Byte size charged against ring-buffer memory budgets. */
  readonly byteLength: number;
};
