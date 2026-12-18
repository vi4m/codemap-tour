import {
  createContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Maximize2, Pause, Play, X } from "lucide-react";
import type { Capture } from "../server/media";
import type { api } from "./api";
import { videoFrames, webpFrames, type Frames } from "./capture-frames";
import "./capture.css";

export const Captures = createContext<Capture[]>([]);

async function load(
  capture: Capture,
  request: typeof api,
  signal: AbortSignal,
) {
  const { scene, cue, hash, size, type } = capture;
  const bytes = new Uint8Array(size);
  let offset = 0;
  while (offset < size) {
    const { data, next } = await request<{ data: string; next: number }>(
      "/media",
      {
        method: "POST",
        signal,
        body: JSON.stringify({ scene, cue, hash, offset }),
      },
    );
    if (next <= offset || next > size) throw Error("Invalid media response");
    const chunk = atob(data);
    if (chunk.length !== next - offset) throw Error("Truncated capture");
    for (let i = 0; i < chunk.length; i++)
      bytes[offset + i] = chunk.charCodeAt(i);
    offset = next;
  }
  if (type.startsWith("video/")) return videoFrames(bytes);
  if (type === "image/webp") {
    const movie = await webpFrames(bytes);
    if (movie) return movie;
  }
  // Only static WebP reaches the native image element.
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(new Blob([bytes], { type }));
  });
}

export function AppCapture({
  capture,
  request,
  fraction,
  pl,
  fallback,
  onExpand,
}: {
  capture: Capture;
  request: typeof api;
  fraction: number;
  pl: boolean;
  fallback: ReactNode;
  onExpand: () => void;
}) {
  const [media, setMedia] = useState<Frames | string>();
  const [error, setError] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [retry, setRetry] = useState(0);
  const small = useRef<HTMLCanvasElement>(null);
  const large = useRef<HTMLCanvasElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const frames = typeof media === "object" ? media : null;
  const progress = expanded ? position : fraction;

  useEffect(() => {
    const abort = new AbortController();
    let owner: Frames | undefined;
    void load(capture, request, abort.signal)
      .then((result) => {
        if (typeof result === "object") owner = result;
        if (abort.signal.aborted) owner?.close();
        else setMedia(result);
      })
      .catch(() => {
        if (!abort.signal.aborted) setError(true);
      });
    return () => {
      abort.abort();
      owner?.close();
    };
  }, [capture.hash, request, retry]);

  useEffect(() => {
    if (expanded) dialog.current?.showModal();
  }, [expanded]);
  useEffect(() => {
    if (!playing || !frames || !expanded) return;
    let last = performance.now(),
      raf = 0;
    function step(now: number) {
      const delta = (now - last) / 1000 / frames!.duration;
      last = now;
      setPosition((t) => Math.min(1, t + delta));
      raf = requestAnimationFrame(step);
    }
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, expanded, frames]);
  useEffect(() => {
    if (position >= 1) setPlaying(false);
  }, [position]);

  // Only one decode in flight. If the narration moves meanwhile, draw the
  // latest requested position next instead of queuing stale frames.
  const pending = useRef<(() => Promise<void>) | null>(null);
  const busy = useRef(false);
  useEffect(() => {
    const canvas = expanded ? large.current : small.current;
    if (!frames || !canvas) return;
    let active = true;
    pending.current = async () => {
      try {
        await frames.paint(canvas, progress);
      } catch {
        if (active) setError(true);
      }
    };
    async function flush() {
      if (busy.current) return;
      busy.current = true;
      while (pending.current) {
        const paint = pending.current;
        pending.current = null;
        await paint();
      }
      busy.current = false;
    }
    void flush();
    return () => {
      active = false;
      pending.current = null;
    };
  }, [frames, progress, expanded]);

  if (error)
    return (
      <>
        {fallback}
        <small role="status">
          {pl
            ? "Nie udało się odczytać ujęcia."
            : "Could not read the capture."}
        </small>
        <button
          onClick={() => {
            setPlaying(false);
            setExpanded(false);
            setMedia(undefined);
            setError(false);
            setRetry((v) => v + 1);
          }}
        >
          {pl ? "Ponów próbę" : "Retry"}
        </button>
      </>
    );
  if (!media)
    return (
      <div className="mo-capture loading" role="status">
        {pl ? "Wczytuję ujęcie…" : "Loading capture…"}
      </div>
    );
  const surface = (full: boolean) =>
    typeof media === "string" ? (
      <img src={media} alt={capture.alt} onError={() => setError(true)} />
    ) : (
      <canvas ref={full ? large : small} role="img" aria-label={capture.alt} />
    );
  return (
    <div className="mo-capture">
      <button
        className="mo-enlarge"
        aria-label={pl ? "Powiększ widok aplikacji" : "Expand application view"}
        onClick={() => {
          onExpand();
          setPosition(fraction);
          setExpanded(true);
        }}
      >
        {surface(false)}
        <span>
          <Maximize2 size={16} />
        </span>
      </button>
      {expanded && (
        <dialog
          onClose={() => {
            setPlaying(false);
            setExpanded(false);
          }}
          ref={dialog}
          onKeyDown={(e) => e.stopPropagation()}
          className="mo-expanded"
        >
          <button
            onClick={() => dialog.current?.close()}
            aria-label={pl ? "Zamknij podgląd" : "Close preview"}
          >
            <X size={20} />
          </button>
          {surface(true)}
          {frames && (
            <div className="mo-clip-controls">
              <button
                aria-label={
                  playing
                    ? pl
                      ? "Pauza"
                      : "Pause"
                    : pl
                      ? "Odtwórz ujęcie"
                      : "Play clip"
                }
                onClick={() => {
                  if (position >= 1) setPosition(0);
                  setPlaying(!playing);
                }}
              >
                {playing ? <Pause size={18} /> : <Play size={18} />}
              </button>
              <input
                aria-label={pl ? "Pozycja nagrania" : "Clip position"}
                type="range"
                min="0"
                max="1"
                step="0.001"
                value={position}
                onChange={(event) => setPosition(event.target.valueAsNumber)}
              />
            </div>
          )}
          <p>{capture.alt}</p>
        </dialog>
      )}
    </div>
  );
}
