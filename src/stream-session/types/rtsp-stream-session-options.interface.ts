import type { RtspClient } from '../../rtsp-client/index.js';
/** Connection, retry, and clock options for one live RTSP session. */
export interface RtspStreamSessionOptions {
/** Exact camera URL passed to the RTSP client and used as manager identity. */
  readonly url: string;
/** Reconnect initial in milliseconds. */
  readonly reconnectInitialMs?: number;
/** Reconnect maximum in milliseconds. */
  readonly reconnectMaximumMs?: number;
/** TCP or TLS connect timeout in milliseconds for each default client; ignored when `clientFactory` is set. */
  readonly connectTimeoutMs?: number;
/** RTSP request timeout in milliseconds for each default client; ignored when `clientFactory` is set. */
  readonly requestTimeoutMs?: number;
/** Creates a client for each connection attempt; replaces the default client and its timeout options. */
  readonly clientFactory?: (url: string) => RtspClient;
/** Returns packet arrival time in Unix milliseconds. */
  readonly now?: () => number;
}
