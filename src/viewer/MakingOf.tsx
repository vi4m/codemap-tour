import { VoicePicker, progressLabel, speech, voiceName } from "./VoicePicker";
import type { Choice, Settings, SpeechResult } from "../shared/voices";
import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  Check,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  CodeXml,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  SlidersHorizontal,
} from "lucide-react";
import {
  cueSource,
  type Movie,
  type Cue,
  type Scene,
} from "../shared/making-of";
import type { Scenario, SourceRef } from "../shared/model";
import type { api } from "./api";
import { highlight } from "./SourceCode";
import "./making-of.css";

type Request = typeof api;
type Shot = { cue: Cue; scene: Scene; sceneIndex: number; cueIndex: number };

function Excerpt({ source, request }: { source: SourceRef; request: Request }) {
  const [lines, setLines] = useState("…");
  useEffect(() => {
    const controller = new AbortController();
    request<{ content: string }>("/source", {
      method: "POST",
      body: JSON.stringify({ ref: source, context: 0, limit: 6 }),
      signal: controller.signal,
    })
      .then(({ content }) => setLines(content.trim()))
      .catch(() => {
        if (!controller.signal.aborted) setLines("—");
      });
    return () => controller.abort();
  }, [source, request]);
  return (
    <pre>
      {lines.split("\n").map((line, i) => (
        <div key={i}>{highlight(line)}</div>
      ))}
    </pre>
  );
}

function Diagram({
  shot,
  source,
  request,
}: {
  shot: Shot;
  source: SourceRef;
  request: Request;
}) {
  const {
    scene: { visual, items },
    cue,
  } = shot;
  const row = visual === "selection" || visual === "filter";
  return (
    <div className={"mo-figure mo-" + visual} data-visual={visual}>
      {items.map((item, i) => {
        const n = i + 1;
        const focus = n === cue.focus;
        const checked = cue.selected?.includes(n) ?? visual === "filter";
        const passed = n < cue.focus;
        return (
          <div
            key={i}
            className={
              "mo-item" +
              (focus ? " current" : "") +
              (checked ? " selected" : "") +
              (passed ? " passed" : "")
            }
          >
            {visual === "flow" && i > 0 && (
              <ArrowDown className="mo-arrow" size={16} />
            )}
            <span className="mo-mark">
              {(row && checked) || (visual === "checks" && n <= cue.focus) ? (
                <Check size={17} />
              ) : row ? null : (
                String(n).padStart(2, "0")
              )}
            </span>
            <span>{item}</span>

            {visual === "timeline" && <span className="mo-band" />}
          </div>
        );
      })}
      {(visual === "selection" || visual === "states") && (
        <span
          aria-hidden
          className="mo-pointer"
          style={{
            top:
              "calc(" +
              (100 * (cue.focus - 0.5)) / items.length +
              "% + " +
              6 * ((cue.focus - 0.5) / items.length - 0.5) +
              "px)",
          }}
        >
          {visual === "selection" ? "◀" : "●"}
        </span>
      )}
      {visual === "code" && (
        <Excerpt
          key={JSON.stringify(source)}
          source={source}
          request={request}
        />
      )}
    </div>
  );
}

function sequence(movie: Movie) {
  return movie.scenes.flatMap((scene, sceneIndex) =>
    scene.cues.map((cue, cueIndex) => ({ scene, cue, sceneIndex, cueIndex })),
  );
}

export function MakingOf({
  movie,
  scenario,
  visible,
  request,
  inspect,
  exit,
}: {
  movie: Movie;
  scenario: Scenario;
  visible: boolean;
  request: Request;
  inspect: (cue: Cue) => void;
  exit: () => void;
}) {
  const pl = movie.language.startsWith("pl");
  const [shots] = useState(() => sequence(movie));
  const [index, setIndex] = useState(0);
  const [running, setRunning] = useState(false);
  const [muted, setMuted] = useState(false);
  const [settings, setSettings] = useState<Settings>();
  const [picker, setPicker] = useState(false);
  const [preview, setPreview] = useState(false);
  const [progress, setProgress] = useState<SpeechResult>();
  const [failed, setFailed] = useState<SpeechResult>();
  const choice = settings?.choice;
  const model = settings?.models.find((m) => m.id === choice?.model);
  const version = useRef(0);
  async function preferences(next?: Choice) {
    const id = ++version.current;
    const saved = await request<Settings>("/voices", {
      method: "POST",
      body: JSON.stringify({ choice: next }),
    });
    if (id !== version.current) return;
    if (!saved.models?.length) return;
    setSettings(saved);
    if (next) {
      setFailed(undefined);
      setProgress(undefined);
      setStatus("ready");
      jump(index);
    }
  }
  useEffect(() => {
    if (visible) void preferences().catch(() => {});
  }, [visible, request]);
  function configure() {
    setRunning(false);
    setPreview(false);
    setPicker(true);
    void preferences().catch(() => {});
  }
  const [status, setStatus] = useState<
    "ready" | "loading" | "voice" | "captions"
  >("ready");
  const [fraction, setFraction] = useState(0);
  const [restart, setRestart] = useState(0);
  const strip = useRef<HTMLElement>(null);
  const position = useRef(0);
  const audio = useRef<AudioContext | null>(null);
  const buffers = useRef(new Map<string, AudioBuffer>());
  const shot = shots[index];
  const { scene, cue, sceneIndex } = shot;
  const { ref } = cueSource(scenario, cue);
  const finished = index === shots.length - 1 && fraction >= 1;

  useEffect(
    () => () => {
      void audio.current?.close();
    },
    [],
  );
  useEffect(() => {
    if (visible)
      strip.current?.children[sceneIndex]?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
  }, [sceneIndex, visible]);

  function prepare() {
    try {
      audio.current ??= new AudioContext();
      void audio.current.resume().catch(() => {});
    } catch {
      /* Timed captions work without Web Audio. */
    }
  }
  function jump(next: number) {
    position.current = 0;
    setFraction(0);
    setIndex(next);
    if (next === index) setRestart((v) => v + 1);
  }
  function toggle() {
    setPreview(false);
    if (finished) jump(0);
    if (!running && !muted) prepare();
    setRunning(!running);
  }

  useEffect(() => {
    if (!visible || !running) return;
    let cancelled = false,
      animation = 0;
    let source: AudioBufferSourceNode | undefined;
    const context = audio.current;
    const abort = new AbortController();
    async function load(n: number) {
      if (!context || muted || !shots[n] || failed) return null;
      const cache = buffers.current;
      const key = JSON.stringify([n, choice?.model, choice?.voice]);
      const cached = cache.get(key);
      if (cached) return cached;
      const { sceneIndex, cueIndex } = shots[n];
      try {
        const result = await speech(
          request,
          { scene: sceneIndex + 1, cue: cueIndex + 1, choice },
          abort.signal,
          n === index ? setProgress : undefined,
        );
        if (cancelled) return null;
        if (!result.wav) {
          if (result.failed && n === index) setFailed(result);
          return null;
        }
        const buffer = await context.decodeAudioData(
          Uint8Array.from(atob(result.wav), (c) => c.charCodeAt(0)).buffer,
        );
        if (cache.size >= 4) cache.delete(cache.keys().next().value!);
        cache.set(key, buffer);
        if (n === index && !model?.installed)
          void preferences().catch(() => {});
        return buffer;
      } catch {
        if (!cancelled && n === index)
          setFailed({ wav: null, failed: "synthesis" });
        return null;
      }
    }
    async function start() {
      setStatus("loading");
      setProgress(undefined);
      const buffer = await load(index);
      if (cancelled) return;
      const voiced = buffer && context && context.state === "running";
      const duration = voiced
        ? buffer.duration + 0.32
        : Math.max(3, shot.cue.text.length / 13);
      const offset = position.current * duration;
      const clock = () =>
        voiced ? context.currentTime : performance.now() / 1000;
      const origin = clock() - offset;
      if (voiced) {
        source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        source.start(0, Math.min(offset, buffer.duration));
        if (!preview) void load(index + 1);
      }
      setStatus(voiced ? "voice" : "captions");
      const tick = () => {
        const f = Math.max(0, Math.min(1, (clock() - origin) / duration));
        position.current = f;
        setFraction(f);
        if (f < 1) animation = requestAnimationFrame(tick);
        else if (preview) {
          setRunning(false);
          setPreview(false);
          jump(index);
        } else if (index + 1 < shots.length) jump(index + 1);
        else setRunning(false);
      };
      tick();
    }
    void start();
    return () => {
      cancelled = true;
      abort.abort();
      cancelAnimationFrame(animation);
      source?.stop();
      source?.disconnect();
    };
  }, [
    visible,
    running,
    muted,
    index,
    request,
    shots,
    shot,
    restart,
    choice?.model,
    choice?.voice,
    preview,
  ]);

  useEffect(() => {
    if (!visible) return;
    const hide = () => {
      if (document.hidden) setRunning(false);
    };
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, [visible]);
  const playLabel = finished
    ? pl
      ? "Od początku"
      : "Replay"
    : running
      ? pl
        ? "Pauza"
        : "Pause"
      : pl
        ? "Odtwórz"
        : "Play";
  return (
    <section
      className="mo"
      aria-label="Making of"
      hidden={!visible}
      data-audio={status}
      data-playing={running}
    >
      <header>
        <strong>
          <Clapperboard size={17} />
          Making of
        </strong>
        {settings && model && choice && (
          <button
            className="mv-open"
            aria-label={pl ? "Wybierz głos" : "Choose voice"}
            title={model.name + " · " + voiceName(choice.voice, pl)}
            onClick={configure}
          >
            <SlidersHorizontal size={15} />
            <span>
              {model.name} · {voiceName(choice.voice, pl)}
            </span>
          </button>
        )}
        <button
          onClick={() => {
            setRunning(false);
            exit();
          }}
        >
          {pl ? "Czytaj kod" : "Skip to tour"} <ChevronRight size={16} />
        </button>
      </header>
      {picker && settings && visible && (
        <VoicePicker
          settings={settings}
          language={movie.language}
          onChoose={preferences}
          request={request}
          onClose={() => setPicker(false)}
          onListen={() => {
            prepare();
            jump(index);
            setMuted(false);
            setFailed(undefined);
            setPicker(false);
            setPreview(true);
            setRunning(true);
          }}
        />
      )}
      <div className="mo-body">
        <div className="mo-art">
          <small>{movie.title}</small>
          <h2>{scene.title}</h2>
          <Diagram
            key={sceneIndex}
            shot={shot}
            source={ref}
            request={request}
          />
        </div>
        <div className="mo-sub" aria-live="polite">
          {cue.text}
        </div>
        <button
          className="mo-source"
          onClick={() => inspect(cue)}
          title={ref.path}
        >
          <CodeXml size={17} />
          <b>{pl ? "Pokaż kod" : "Show code"}</b>
          <span>
            {ref.path.split("/").at(-1)} · L{ref.startLine}–{ref.endLine}
          </span>
        </button>
      </div>
      <footer>
        {failed && !muted ? (
          <div role="status" className="mv-msg">
            {progressLabel(failed, pl)}
            <button
              onClick={() => {
                prepare();
                setFailed(undefined);
                jump(index);
                setRunning(true);
              }}
            >
              {pl ? "Ponów" : "Retry"}
            </button>
          </div>
        ) : running && progress && status === "loading" ? (
          <div className="mv-msg" role="status">
            {progressLabel(progress, pl)}
          </div>
        ) : !muted && model?.mb && !model.installed && !running ? (
          <div className="mv-msg">
            {model.name} · {model.mb} MB{" "}
            {pl
              ? "+ biblioteki przy pierwszym użyciu"
              : "+ runtime on first use"}
            {model.nonCommercial ? " · CC BY-NC 4.0" : ""}
          </div>
        ) : null}
        <div className="mo-strip">
          {shots.map((s, i) => (
            <button
              key={i}
              title={s.cue.text}
              aria-label={s.cue.text}
              aria-current={i === index ? "step" : undefined}
              onClick={() => jump(i)}
            >
              <span
                style={{
                  width:
                    (i < index ? 100 : i === index ? fraction * 100 : 0) + "%",
                }}
              />
            </button>
          ))}
        </div>
        <div className="mo-controls">
          <button
            className="mo-play"
            title={playLabel}
            aria-label={playLabel}
            onClick={toggle}
          >
            {finished ? <RotateCcw /> : running ? <Pause /> : <Play />}
          </button>
          <button
            disabled={!index}
            aria-label={pl ? "Wstecz" : "Previous"}
            onClick={() => jump(index - 1)}
          >
            <ChevronLeft />
          </button>
          <output>
            {index + 1} / {shots.length}
          </output>
          <button
            disabled={index === shots.length - 1}
            aria-label={pl ? "Dalej" : "Next"}
            onClick={() => jump(index + 1)}
          >
            <ChevronRight />
          </button>
          <small>
            {running && status === "loading"
              ? pl
                ? "Ładowanie…"
                : "Loading…"
              : muted || status === "captions"
                ? pl
                  ? "Napisy"
                  : "Captions"
                : pl
                  ? "Głos lokalny"
                  : "Local voice"}
          </small>
          <button
            aria-pressed={muted}
            aria-label={pl ? "Wycisz" : "Mute"}
            onClick={() => {
              if (muted) prepare();
              setMuted(!muted);
            }}
          >
            {muted ? <VolumeX /> : <Volume2 />}
          </button>
        </div>
        <nav ref={strip} aria-label={pl ? "Sceny" : "Scenes"}>
          {movie.scenes.map((s, i) => (
            <button
              key={i}
              aria-current={i === sceneIndex ? "step" : undefined}
              onClick={() =>
                jump(shots.findIndex((item) => item.sceneIndex === i))
              }
            >
              {String(i + 1).padStart(2, "0")} · {s.title}
            </button>
          ))}
        </nav>
      </footer>
    </section>
  );
}
