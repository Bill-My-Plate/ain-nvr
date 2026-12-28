import { decodeAnnexBToJpeg } from '../../frame-extractor/index.js';
import type { OnDemandDecodeRequestMessage } from '../types/on-demand-decode-request-message.type.js';
import type { OnDemandDecodeResponseMessage } from '../types/on-demand-decode-response-message.type.js';

/**
 * Isolated child process entry that decodes H.264 Annex-B IDR keyframes and
 * pinned GOP slices on demand via `@scrypted/libav`. Never connects to RTSP
 * and never continuously decodes video streams.
 */
function startOnDemandDecoderEntry(): void {
  process.on('message', (message: OnDemandDecodeRequestMessage) => {
    void (async () => {
      try {
        const result = await decodeAnnexBToJpeg(message.request);
        const response: OnDemandDecodeResponseMessage = { id: message.id, result };
        process.send?.(response);
      } catch (error) {
        const response: OnDemandDecodeResponseMessage = {
          id: message.id,
          error: {
            message: error instanceof Error ? error.message : String(error),
          },
        };
        process.send?.(response);
      }
    })();
  });
}

startOnDemandDecoderEntry();
