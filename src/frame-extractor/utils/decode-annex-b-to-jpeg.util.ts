import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AVCodecContext, AVFilter, AVFormatContext, AVFrame } from '@scrypted/libav';
import { loadedModule } from '../constants/loaded-module.constant.js';
import { createScryptedLibavRuntime } from './create-scrypted-libav-runtime.util.js';
import type { AnnexBDecodeRequest } from '../types/annex-b-decode-request.type.js';
import type { AnnexBDecodeResult } from '../types/annex-b-decode-result.type.js';

/**
 * Decodes one H.264 Annex-B IDR keyframe or GOP slice to a JPEG buffer using
 * the already-installed `@scrypted/libav` native addon without opening an RTSP
 * connection, loopback server, or FFmpeg subprocess.
 */
export async function decodeAnnexBToJpeg(
  request: AnnexBDecodeRequest,
): Promise<AnnexBDecodeResult | undefined> {
  if (request.accessUnits.length === 0) return undefined;
  request.signal?.throwIfAborted();

  const parts: Buffer[] = [];
  if (request.codecConfig !== undefined && request.codecConfig.length > 0) {
    parts.push(request.codecConfig);
  }
  for (const unit of request.accessUnits) {
    if (unit.length > 0) parts.push(unit);
  }
  const payload = Buffer.concat(parts);
  if (payload.length === 0) return undefined;

  const runtime = createScryptedLibavRuntime({ install: false });
  await runtime.initialize();
  const libav = loadedModule.value;
  if (libav === undefined) {
    throw new Error('Scrypted libav runtime failed to initialize.');
  }

  let tempDir: string | undefined;
  let ownTempDir = false;
  let formatCtx: AVFormatContext | undefined;
  let decoder: AVCodecContext | undefined;
  let scaleFilter: AVFilter | undefined;
  let selectedFrame: AVFrame | undefined;

  try {
    if (request.tempDir !== undefined) {
      tempDir = request.tempDir;
    } else {
      tempDir = await mkdtemp(join(tmpdir(), 'ain-nvr-idr-'));
      ownTempDir = true;
    }
    const h264Path = join(tempDir, 'slice.h264');
    await writeFile(h264Path, payload);
    request.signal?.throwIfAborted();

    formatCtx = libav.createAVFormatContext();
    await formatCtx.open(h264Path);
    const videoStream = formatCtx.streams.find((stream) => stream.type === 'video');
    if (videoStream === undefined) return undefined;

    decoder = formatCtx.createDecoder(videoStream.index);
    const targetIndex = Math.max(0, request.targetFrameIndex ?? 0);
    let decodedCount = 0;

    // Pull frames until the target index is reached or the decoder drains.
    const maxIterations = Math.max(16, request.accessUnits.length * 4 + 8);
    for (let i = 0; i < maxIterations; i += 1) {
      request.signal?.throwIfAborted();
      const output = await formatCtx.receiveFrame([
        { streamIndex: videoStream.index, decoder },
      ]);
      if (output === null || output === undefined) break;
      if (output.type !== 'frame') continue;

      if (selectedFrame !== undefined) selectedFrame.destroy();
      selectedFrame = output;
      if (decodedCount >= targetIndex) break;
      decodedCount += 1;
    }

    if (selectedFrame === undefined) return undefined;

    let frameToEncode: AVFrame = selectedFrame;
    const maxWidth = request.maxWidth;
    if (
      maxWidth !== undefined &&
      maxWidth > 0 &&
      selectedFrame.width > maxWidth
    ) {
      try {
        scaleFilter = libav.createAVFilter({
          filter: `scale=${Math.floor(maxWidth)}:-2`,
          frames: [
            {
              frame: selectedFrame,
              timeBase: {
                timeBaseNum: selectedFrame.timeBaseNum || 1,
                timeBaseDen: selectedFrame.timeBaseDen || 90_000,
              },
            },
          ],
          autoConvert: true,
        });
        scaleFilter.addFrame(selectedFrame, 0);
        const scaled = scaleFilter.getFrame(0);
        if (scaled !== undefined && scaled.width > 0 && scaled.height > 0) {
          frameToEncode = scaled;
        }
      } catch {
        // Fall back to unscaled frame if filter setup is unsupported on this build.
        frameToEncode = selectedFrame;
      }
    }

    const jpegQuality =
      !Number.isFinite(request.jpegQuality) || request.jpegQuality <= 0
        ? 85
        : request.jpegQuality <= 1
          ? Math.max(1, Math.min(100, Math.round(request.jpegQuality * 100)))
          : Math.max(1, Math.min(100, Math.round(request.jpegQuality)));
    const jpeg = await libav.toJpeg(frameToEncode, jpegQuality);
    const result: AnnexBDecodeResult = {
      data: Buffer.from(jpeg),
      width: frameToEncode.width,
      height: frameToEncode.height,
      pts: Number.isFinite(selectedFrame.pts) ? selectedFrame.pts : undefined,
    };
    if (frameToEncode !== selectedFrame) frameToEncode.destroy();
    return result;
  } finally {
    if (selectedFrame !== undefined) {
      try {
        selectedFrame.destroy();
      } catch {
        // Ignore cleanup errors.
      }
    }
    if (scaleFilter !== undefined) {
      try {
        scaleFilter.destroy();
      } catch {
        // Ignore cleanup errors.
      }
    }
    if (decoder !== undefined) {
      try {
        decoder.destroy();
      } catch {
        // Ignore cleanup errors.
      }
    }
    if (formatCtx !== undefined) {
      try {
        await formatCtx.close();
      } catch {
        // Ignore cleanup errors.
      }
    }
    if (ownTempDir && tempDir !== undefined) {
      await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
