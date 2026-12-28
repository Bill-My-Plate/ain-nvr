import { fork, type ChildProcess } from 'node:child_process';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AnnexBDecodeRequest, AnnexBDecodeResult } from '../../frame-extractor/index.js';
import { privateEntry } from '../utils/private-entry.util.js';
import { deferred } from '../utils/deferred.util.js';
import type { OnDemandDecodeResponseMessage } from '../types/on-demand-decode-response-message.type.js';
import type { OnDemandPendingJob } from '../types/on-demand-pending-job.type.js';

/**
 * Lazy, crash-isolated child process pool shared across all cameras on the host
 * for on-demand H.264 Annex-B keyframe snapshot and GOP event frame decoding.
 */
export class OnDemandDecoderPool {
  private static shared: OnDemandDecoderPool | undefined;
  private child: ChildProcess | undefined;
  private readonly pending = new Map<number, OnDemandPendingJob>();
  private readonly queue: OnDemandPendingJob[] = [];
  private nextId = 0;
  private active = 0;
  private closed = false;
  private completedCount = 0;
  private failedCount = 0;
  private timeoutCount = 0;
  private restartCount = 0;
  private lastDecodeMs = 0;
  private totalDecodeMs = 0;
  private sweptStaleTempDirs = false;
  private readonly startedAt = new Map<number, number>();
  private readonly tempDirs = new Map<number, string>();

  /** Returns the shared host-wide on-demand decoder pool singleton. */
  public static getShared(): OnDemandDecoderPool {
    this.shared ??= new OnDemandDecoderPool();
    return this.shared;
  }

  public constructor(
    private readonly maxConcurrency = 1,
    private readonly maxQueueSize = 16,
    private readonly requestTimeoutMs = 5_000,
  ) {}

  /** Lightweight aggregated counters without per-frame logging overhead. */
  public getMetrics(): {
    completed: number;
    failed: number;
    timeouts: number;
    restarts: number;
    active: number;
    queueDepth: number;
    lastDecodeMs: number;
    avgDecodeMs: number;
  } {
    return {
      completed: this.completedCount,
      failed: this.failedCount,
      timeouts: this.timeoutCount,
      restarts: this.restartCount,
      active: this.active,
      queueDepth: this.queue.length,
      lastDecodeMs: this.lastDecodeMs,
      avgDecodeMs:
        this.completedCount > 0 ? this.totalDecodeMs / this.completedCount : 0,
    };
  }

  /** Submits one Annex-B decode job to the isolated lazy child process. */
  public decode(request: AnnexBDecodeRequest): Promise<AnnexBDecodeResult | undefined> {
    if (this.closed) {
      return Promise.reject(new Error('On-demand decoder pool is closed.'));
    }
    if (request.signal?.aborted) {
      return Promise.reject(request.signal.reason ?? new Error('Decode cancelled.'));
    }
    if (this.queue.length >= this.maxQueueSize) {
      return Promise.reject(new Error('On-demand decoder queue is full.'));
    }

    const id = ++this.nextId;
    const result = deferred<AnnexBDecodeResult | undefined>();
    const { signal, ...serializable } = request;

    const timeout = setTimeout(() => {
      this.timeoutCount += 1;
      this.rejectJob(id, new Error('On-demand decode timed out.'), true);
    }, this.requestTimeoutMs);
    timeout.unref?.();

    const job: OnDemandPendingJob = { id, request: serializable, signal, result, timeout };
    if (signal !== undefined) {
      const onAbort = (): void => {
        this.rejectJob(id, signal.reason instanceof Error ? signal.reason : new Error('Decode cancelled.'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      void result.promise.finally(() => signal.removeEventListener('abort', onAbort));
    }

    this.queue.push(job);
    this.pump();
    return result.promise;
  }

  /** Stops the child process and rejects any pending requests. */
  public close(): void {
    this.closed = true;
    for (const job of this.queue.splice(0)) {
      clearTimeout(job.timeout);
      job.result.reject(new Error('On-demand decoder pool is closed.'));
    }
    for (const [id] of this.pending) {
      this.rejectJob(id, new Error('On-demand decoder pool is closed.'));
    }
    if (this.child !== undefined) {
      this.child.kill();
      this.child = undefined;
    }
  }

  private ensureChild(): ChildProcess {
    if (this.child !== undefined && this.child.connected) return this.child;
    const child = fork(privateEntry('on-demand-decoder-entry'), [], {
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      execArgv: [],
      env: { ...process.env, NODE_OPTIONS: '' },
    });
    child.on('message', (message: OnDemandDecodeResponseMessage) => {
      const job = this.pending.get(message.id);
      if (job === undefined) return;
      this.pending.delete(message.id);
      clearTimeout(job.timeout);
      this.cleanupTempDir(message.id);
      const started = this.startedAt.get(message.id);
      this.startedAt.delete(message.id);
      this.active = Math.max(0, this.active - 1);
      if (message.error !== undefined) {
        this.failedCount += 1;
        job.result.reject(new Error(message.error.message));
      } else {
        const elapsed = started !== undefined ? Date.now() - started : 0;
        this.lastDecodeMs = elapsed;
        this.totalDecodeMs += elapsed;
        this.completedCount += 1;
        job.result.resolve(message.result);
      }
      this.pump();
    });
    child.once('exit', () => {
      if (this.child === child) this.child = undefined;
      for (const [id, job] of this.pending) {
        this.pending.delete(id);
        this.startedAt.delete(id);
        this.cleanupTempDir(id);
        clearTimeout(job.timeout);
        this.failedCount += 1;
        job.result.reject(new Error('On-demand decoder process exited unexpectedly.'));
      }
      this.active = 0;
      if (!this.closed) this.pump();
    });
    this.child = child;
    return child;
  }

  private pump(): void {
    while (!this.closed && this.active < this.maxConcurrency && this.queue.length > 0) {
      const job = this.queue.shift();
      if (job === undefined) break;
      if (job.signal?.aborted) {
        clearTimeout(job.timeout);
        job.result.reject(job.signal.reason ?? new Error('Decode cancelled.'));
        continue;
      }
      try {
        if (!this.sweptStaleTempDirs) {
          this.sweptStaleTempDirs = true;
          this.sweepStaleTempDirs();
        }
        const child = this.ensureChild();
        this.active += 1;
        this.startedAt.set(job.id, Date.now());
        this.pending.set(job.id, job);
        void mkdtemp(join(tmpdir(), `ain-nvr-idr-${process.pid}-`))
          .then((dir) => {
            if (!this.pending.has(job.id)) {
              void rm(dir, { recursive: true, force: true }).catch(() => undefined);
              return;
            }
            this.tempDirs.set(job.id, dir);
            child.send({
              id: job.id,
              request: { ...job.request, tempDir: dir },
            });
          })
          .catch(() => {
            if (this.pending.has(job.id)) {
              child.send({ id: job.id, request: job.request });
            }
          });
      } catch (error) {
        this.active = Math.max(0, this.active - 1);
        this.pending.delete(job.id);
        clearTimeout(job.timeout);
        job.result.reject(error instanceof Error ? error : new Error(String(error)));
      }
    }
  }

  private rejectJob(
    id: number,
    error: Error,
    terminateUnhealthyChild = false,
  ): void {
    const queueIndex = this.queue.findIndex((entry) => entry.id === id);
    if (queueIndex !== -1) {
      const [removed] = this.queue.splice(queueIndex, 1);
      if (removed !== undefined) {
        clearTimeout(removed.timeout);
        this.failedCount += 1;
        removed.result.reject(error);
      }
      return;
    }
    const activeJob = this.pending.get(id);
    if (activeJob !== undefined) {
      this.pending.delete(id);
      this.startedAt.delete(id);
      this.cleanupTempDir(id);
      clearTimeout(activeJob.timeout);
      this.active = Math.max(0, this.active - 1);
      this.failedCount += 1;
      activeJob.result.reject(error);
      if (terminateUnhealthyChild && this.child !== undefined) {
        // Kill hung native decoder child so subsequent jobs recover on a clean process.
        this.restartCount += 1;
        const stale = this.child;
        this.child = undefined;
        try {
          stale.kill();
        } catch {
          // Ignore kill errors if process already exited.
        }
      }
      this.pump();
    }
  }

  private cleanupTempDir(id: number): void {
    const dir = this.tempDirs.get(id);
    if (dir === undefined) return;
    this.tempDirs.delete(id);
    void rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }

  /**
   * Lightweight startup sweep removing orphaned `ain-nvr-idr-*` temp folders
   * older than 5 minutes (safe across concurrent instances and Windows locks).
   */
  private sweepStaleTempDirs(): void {
    const root = tmpdir();
    const staleBeforeMs = Date.now() - 5 * 60 * 1_000;
    void readdir(root)
      .then(async (entries) => {
        for (const entry of entries) {
          if (!entry.startsWith('ain-nvr-idr-')) continue;
          const fullPath = join(root, entry);
          const info = await stat(fullPath).catch(() => undefined);
          if (info?.isDirectory() && info.mtimeMs < staleBeforeMs) {
            await rm(fullPath, { recursive: true, force: true }).catch(() => undefined);
          }
        }
      })
      .catch(() => undefined);
  }
}
