import { BufferSource, CanvasSink, Input, MP4, WEBM } from "mediabunny";

export type Frames = {
  duration: number;
  paint: (canvas: HTMLCanvasElement, fraction: number) => Promise<void>;
  close: () => void;
};

function draw(
  canvas: HTMLCanvasElement,
  frame: VideoFrame | HTMLCanvasElement | OffscreenCanvas,
) {
  const width = "displayWidth" in frame ? frame.displayWidth : frame.width;
  const height = "displayHeight" in frame ? frame.displayHeight : frame.height;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("No canvas context");
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(frame, 0, 0);
}

// Local MCP media has no same-origin URL. Decode the in-memory video track
// onto a canvas without a media element, a server URL or a CSP exception.
export async function videoFrames(
  bytes: Uint8Array<ArrayBuffer>,
): Promise<Frames> {
  const input = new Input({
    source: new BufferSource(bytes),
    formats: [MP4, WEBM],
  });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode()))
      throw Error("Unsupported video track");
    const start = Math.max(0, await track.getFirstTimestamp());
    const duration = (await track.computeDuration()) - start;
    const width = await track.getDisplayWidth(),
      height = await track.getDisplayHeight();
    if (
      !Number.isFinite(duration) ||
      duration <= 0 ||
      width * height > 16777216
    )
      throw Error("Invalid clip dimensions or timing");
    const sink = new CanvasSink(track, { poolSize: 2 });
    let stream: ReturnType<typeof sink.canvases> | undefined;
    let current: Awaited<ReturnType<typeof sink.getCanvas>> = null;
    return {
      duration,
      async paint(canvas, fraction) {
        const time =
          start + Math.min(fraction * duration, Math.max(0, duration - 0.001));
        if (
          !stream ||
          !current ||
          time < current.timestamp - 0.001 ||
          time - current.timestamp > 0.75
        ) {
          await stream?.return();
          stream = sink.canvases(time);
          current = null;
        }
        while (!current || time >= current.timestamp + current.duration) {
          const step = await stream.next();
          if (step.done) break;
          current = step.value;
        }
        if (!current) throw Error("Missing frame");
        draw(canvas, current.canvas);
      },
      close() {
        input.dispose();
      },
    };
  } catch (e) {
    input.dispose();
    throw e;
  }
}

// Keep animated WebP off <img>: the browser would advance it on load,
// independent of Play, pause, or the preloading of the next cue.
function webpAnimation(bytes: Uint8Array<ArrayBuffer>) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u24 = (at: number) =>
    view.getUint16(at, true) + 65536 * view.getUint8(at + 2);
  if (
    bytes.length < 30 ||
    view.getUint32(12) !== 0x56503858 ||
    !(bytes[20] & 2)
  )
    return null;
  const width = u24(24) + 1,
    height = u24(27) + 1;
  if (width * height > 16777216) throw Error("Oversized animated image");
  let duration = 0;
  const frames = [];
  for (let i = 12; i + 8 <= bytes.length;) {
    const size = view.getUint32(i + 4, true);
    if (i + 8 + size > bytes.length) throw Error("Truncated WebP");
    if (view.getUint32(i) === 0x414e4d46) {
      // ANMF
      if (size < 24 || frames.length >= 4096)
        throw Error("Invalid WebP sequence");
      const x = 2 * u24(i + 8),
        y = 2 * u24(i + 11);
      const w = 1 + u24(i + 14),
        h = 1 + u24(i + 17);
      if (x + w > width || y + h > height)
        throw Error("Frame outside WebP canvas");
      duration += Math.max(1, u24(i + 20));
      frames.push({
        x,
        y,
        w,
        h,
        end: duration,
        flags: bytes[i + 23],
        data: bytes.subarray(i + 24, i + 8 + size),
      });
    }
    i += 8 + size + (size & 1);
  }
  if (!frames.length) throw Error("Missing WebP frames");
  return { width, height, frames, duration };
}

type Animation = NonNullable<ReturnType<typeof webpAnimation>>;

// Some embedded readers lack ImageDecoder. Wrap each ANMF payload as a
// static WebP, so the platform still decodes VP8/VP8L and alpha for us.
function stillFrame(frame: Animation["frames"][number]) {
  const header = new Uint8Array(30);
  const view = new DataView(header.buffer);
  header.set(new TextEncoder().encode("RIFF    WEBPVP8X"));
  view.setUint32(4, 22 + frame.data.length, true);
  view.setUint32(16, 10, true);
  header[20] = 0x10;
  view.setUint32(24, frame.w - 1, true);
  header[27] = (frame.h - 1) & 255;
  view.setUint16(28, (frame.h - 1) >>> 8, true);
  return createImageBitmap(
    new Blob([header, frame.data], { type: "image/webp" }),
  );
}

function compositeFrames({ width, height, frames }: Animation) {
  const surface = document.createElement("canvas");
  surface.width = width;
  surface.height = height;
  const ctx = surface.getContext("2d")!;
  let current = -1,
    closed = false;
  return {
    async render(canvas: HTMLCanvasElement, index: number) {
      if (index < current) {
        ctx.clearRect(0, 0, width, height);
        current = -1;
      }
      while (current < index && !closed) {
        const prev = frames[current],
          frame = frames[current + 1];
        const bitmap = await stillFrame(frame);
        try {
          if (closed) return;
          if (prev?.flags & 1) ctx.clearRect(prev.x, prev.y, prev.w, prev.h);
          if (frame.flags & 2)
            ctx.clearRect(frame.x, frame.y, frame.w, frame.h);
          ctx.drawImage(bitmap, frame.x, frame.y, frame.w, frame.h);
          current++;
        } finally {
          bitmap.close();
        }
      }
      if (!closed) draw(canvas, surface);
    },
    close() {
      closed = true;
      surface.width = surface.height = 0;
    },
  };
}

async function frameDecoder(
  bytes: Uint8Array<ArrayBuffer>,
  animation: Animation,
) {
  if (typeof ImageDecoder !== "undefined") {
    let decoder: ImageDecoder | undefined;
    try {
      decoder = new ImageDecoder({
        type: "image/webp",
        data: bytes,
        preferAnimation: true,
      });
      await decoder.tracks.ready;
      if (
        decoder.tracks.selectedTrack?.frameCount === animation.frames.length
      ) {
        const ready = decoder;
        return {
          async render(canvas: HTMLCanvasElement, frameIndex: number) {
            const { image } = await ready.decode({ frameIndex });
            try {
              draw(canvas, image);
            } finally {
              image.close();
            }
          },
          close() {
            ready.close();
          },
        };
      }
    } catch {
      /* The image bitmap path has no secure-context requirement. */
    }
    decoder?.close();
  }
  return compositeFrames(animation);
}

export async function webpFrames(
  bytes: Uint8Array<ArrayBuffer>,
): Promise<Frames | null> {
  const animation = webpAnimation(bytes);
  if (!animation) return null;
  const { frames, duration } = animation;
  const decoder = await frameDecoder(bytes, animation);
  let last = -1,
    previous: HTMLCanvasElement | undefined;
  return {
    duration: duration / 1000,
    async paint(canvas, fraction) {
      const next = frames.findIndex((frame) => frame.end > fraction * duration);
      const index = next < 0 ? frames.length - 1 : next;
      if (index === last && previous === canvas) return;
      await decoder.render(canvas, index);
      last = index;
      previous = canvas;
    },
    close: decoder.close,
  };
}
