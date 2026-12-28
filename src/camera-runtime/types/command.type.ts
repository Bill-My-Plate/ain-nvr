import type { RecordingConfiguration } from '../../camera/index.js';
import type { FrameProfile } from '../../camera/index.js';
/**
 * Worker command requesting recording, frames, a boundary, stop, or close.
 */
export type Command =
  | {
      /** Discriminant or media type used to interpret this value. */
      type: 'record';
      /**
       * Identifier of the recording or frame consumer.
       */
      consumerId: string;
      /** Options supplied when this consumer or command was started. */
      options: RecordingConfiguration;
    }
  | {
      /** Discriminant or media type used to interpret this value. */
      type: 'frames';
      /**
       * Identifier of the recording or frame consumer.
       */
      consumerId: string;
      /** Frame decoding and sampling profile. */
      profile: FrameProfile;
    }
  | {
      /** Discriminant or media type used to interpret this value. */
      type: 'stop';
      /**
       * Identifier of the recording or frame consumer.
       */
      consumerId: string;
    }
  | {
      /** Discriminant or media type used to interpret this value. */
      type: 'boundary';
      /**
       * Identifier of the recording or frame consumer.
       */
      consumerId: string;
    }
  | {
      /** Requests the latest main-stream IDR Annex-B slice for on-demand snapshot decoding. */
      type: 'keyframe-slice';
    }
  | {
      /** Requests a pinned GOP slice covering `targetTimestampMs` for HD event extraction. */
      type: 'event-gop-slice';
      /** Target original capture timestamp in epoch milliseconds. */
      targetTimestampMs: number;
      /** Maximum acceptable delta between target and actual frame timestamp (ms). */
      maxDeltaMs: number;
    }
  | {
      /** Enables or pauses compressed event ring buffering on the camera session. */
      type: 'set-event-buffering';
      /** Whether event ring buffering should retain incoming GOPs. */
      enabled: boolean;
    }
  | {
      /** Discriminant or media type used to interpret this value. */
      type: 'close';
    };
