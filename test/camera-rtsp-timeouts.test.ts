import assert from 'node:assert/strict';
import { createServer, connect, type Server, type Socket } from 'node:net';
import test from 'node:test';
import { CameraOwner } from '../src/camera-runtime/services/camera-owner.class.js';
import { resolveSettings } from '../src/camera-runtime/utils/resolve-settings.util.js';
import { StartupLimiter } from '../src/camera-runtime/services/startup-limiter.class.js';
import type { CameraRuntimeOptions } from '../src/camera-runtime/index.js';
import { CameraServer } from './helpers/camera-server.js';

const replyHoldMs = 900;

/** Forwards RTSP/TCP to the camera but holds every server reply for the first `holdMs` of each connection. */
async function startHoldingProxy(cameraUrl: string, holdMs: number): Promise<{ url: string; close: () => Promise<void> }> {
  const target = new URL(cameraUrl);
  const sockets = new Set<Socket>();
  const server: Server = createServer((client) => {
    const upstream = connect(Number(target.port), target.hostname);
    sockets.add(client);
    sockets.add(upstream);
    const held: Buffer[] = [];
    let released = false;
    const timer = setTimeout(() => {
      released = true;
      for (const chunk of held.splice(0)) client.write(chunk);
    }, holdMs);
    upstream.on('data', (chunk: Buffer) => { if (released) client.write(chunk); else held.push(chunk); });
    client.on('data', (chunk: Buffer) => upstream.write(chunk));
    const shutdown = (): void => {
      clearTimeout(timer);
      client.destroy();
      upstream.destroy();
      sockets.delete(client);
      sockets.delete(upstream);
    };
    client.on('close', shutdown).on('error', shutdown);
    upstream.on('close', shutdown).on('error', shutdown);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address !== null && typeof address === 'object');
  const url = new URL(cameraUrl);
  url.host = `127.0.0.1:${address.port}`;
  return {
    url: url.toString(),
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function negotiate(url: string, options: CameraRuntimeOptions): Promise<void> {
  const owner = new CameraOwner('slow-describe', url, resolveSettings({
    shutdownTimeoutMs: 2_000, operationTimeoutMs: 8_000, firstFrameTimeoutMs: 10_000, ...options,
  }), new StartupLimiter(1));
  try {
    await owner.ready();
  } catch (error) {
    await owner.close().catch(() => undefined);
    throw error;
  }
  await owner.close();
}

test('managed cameras honor a raised RTSP request timeout when a server holds its replies', { timeout: 20_000 }, async () => {
  const camera = new CameraServer();
  const proxy = await startHoldingProxy(await camera.start(), replyHoldMs);
  try {
    await assert.rejects(
      negotiate(proxy.url, { rtspRequestTimeoutMs: 300, acquireTimeoutMs: 2_500 }),
      /Camera negotiation timed out/,
    );
    await negotiate(proxy.url, { rtspRequestTimeoutMs: 3_000, acquireTimeoutMs: 6_000 });
  } finally {
    await proxy.close();
    await camera.close();
  }
});

test('camera runtime defaults keep the RTSP client timeouts and reject invalid values', () => {
  const settings = resolveSettings({});
  assert.equal(settings.rtspConnectTimeoutMs, 5_000);
  assert.equal(settings.rtspRequestTimeoutMs, 5_000);
  assert.equal(resolveSettings({ rtspRequestTimeoutMs: 15_000 }).rtspRequestTimeoutMs, 15_000);
  assert.throws(() => resolveSettings({ rtspRequestTimeoutMs: 0 }), /rtspRequestTimeoutMs must be a positive safe integer/);
  assert.throws(() => resolveSettings({ rtspConnectTimeoutMs: 1.5 }), /rtspConnectTimeoutMs must be a positive safe integer/);
});
