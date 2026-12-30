import { AppCapture, Captures } from "./AppCapture";
import { CanvasScene } from "./CanvasScene";
import { VoicePicker, progressLabel, speech, voiceName } from "./VoicePicker";
import type { Choice, Settings, SpeechResult } from "../shared/voices";
import { useContext, useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  Check,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Captions,
  CaptionsOff,
  CodeXml,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  cueSource,
  type Movie,
  type Cue,
  type Scene,
} from "../shared/making-of";
import type { Scenario } from "../shared/model";
import type { api } from "./api";
import { CodeInsert } from "./CodeInsert";
import { RemotionScene } from "./RemotionScene";
import "./making-of.css";

type Request = typeof api;
type Shot = { cue: Cue; scene: Scene; sceneIndex: number; cueIndex: number };

function Diagram({ shot }: { shot: Shot }) {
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
    </div>
  );
}

function sectionOf({ scene, cue }: Shot) {
  if (cue.section) return cue.section;
  // Older spotlight introductions put the scope in the focused heading.
  if (
    scene.remotion?.layout === "spotlight" &&
    /^(Wprowadzenie|Introduction)$/i.test(scene.title)
  ) {
    const heading = scene.items[cue.focus - 1];
    if (/^(Usługa|Service) · /i.test(heading)) return "service";
    if (/^(Projekt|Project) · /i.test(heading)) return "project";
    if (/^(Zmiana w PR|PR change)/i.test(heading)) return "change";
  }
  if (scene.visual === "checks") return "tests";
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
  const captures = useContext(Captures);

  const [shots] = useState(() => sequence(movie));
  const captureAt = (index: number) =>
    visible && shots[index]
      ? captures.find(
          (m) =>
            m.scene === shots[index].sceneIndex + 1 &&
            m.cue === shots[index].cueIndex + 1,
        )
      : undefined;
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
  async function preferences(next?: Choice, captions?: boolean) {
    const id = ++version.current;
    const saved = await request<Settings>("/voices", {
      method: "POST",
      body: JSON.stringify({ choice: next, captions }),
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
  const [crossfade, setCrossfade] = useState(false);
  // Expansion belongs to the film, so changing cue never pauses or closes it.
  const [expanded, setExpanded] = useState(false);
  const closePreview = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!visible) setExpanded(false);
    else if (expanded) closePreview.current?.focus({ preventScroll: true });
  }, [expanded, visible]);
  const [fraction, setFraction] = useState(0);
  const [restart, setRestart] = useState(0);
  const strip = useRef<HTMLElement>(null);
  const position = useRef(0);
  const audio = useRef<AudioContext | null>(null);
  const buffers = useRef(new Map<string, AudioBuffer>());
  const shot = shots[index];
  const { scene, cue, sceneIndex } = shot;
  const { ref } = cueSource(scenario, cue);
  const section = sectionOf(shot);
  const sectionLabels = {
    service: pl ? "Wprowadzenie do usługi" : "Service introduction",
    project: pl ? "Wprowadzenie do projektu" : "Project introduction",
    change: pl ? "Wprowadzenie do zmiany w PR" : "PR introduction",
    implementation: pl ? "Implementacja" : "Implementation",
    tests: pl ? "Testy" : "Tests",
  };
  const afterService =
    section === "service"
      ? shots.findIndex((item, i) => i > index && sectionOf(item) !== "service")
      : -1;
  const captionsEnabled = settings?.captions ?? true;
  const showCaptions =
    captionsEnabled || muted || status === "captions" || !!failed;
  const captionLabel = pl
    ? "Napisy podczas narracji"
    : "Captions during narration";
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
  function jump(next: number, advance = false) {
    // Seeks go straight to their destination. Only continuous playback dissolves.
    setCrossfade(
      advance &&
        sceneIndex !== shots[next].sceneIndex &&
        (scene.visual === "code" || shots[next].scene.visual === "code"),
    );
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
        } else if (index + 1 < shots.length) jump(index + 1, true);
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
  // Drive both the dissolve and the line sweep from the existing speech clock.
  const blend = crossfade ? Math.min(1, fraction * 10) : 1;
  const layers = [index];
  if (blend < 1) layers.unshift(index - 1);
  // Mount the next insert early so the captured lines are ready on the first frame.
  if (
    visible &&
    (shots[index + 1]?.scene.visual === "code" || captureAt(index + 1))
  )
    layers.push(index + 1);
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
      data-captions={showCaptions}
      data-playing={running}
    >
      <div
        className={expanded ? "mo-expanded" : "mo-inline"}
        role={expanded ? "dialog" : undefined}
        aria-label={
          expanded ? (pl ? "Powiększony film" : "Expanded film") : undefined
        }
        onKeyDown={(event) => {
          if (expanded && event.key === "Escape") {
            event.stopPropagation();
            setExpanded(false);
          }
        }}
      >
        {expanded && (
          <button
            className="mo-collapse"
            ref={closePreview}
            onClick={() => setExpanded(false)}
            aria-label={pl ? "Zamknij podgląd" : "Close preview"}
          >
            <X size={20} />
          </button>
        )}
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
          <div className="mo-stage">
            {layers.map((i) => {
              const frame = shots[i],
                visual = frame.scene.visual;
              const capture = captureAt(i);
              const scope = sectionOf(frame);
              const outgoing = i < index,
                upcoming = i > index;
              const opacity = outgoing ? 1 - blend : blend;
              const reveal =
                outgoing || (!running && fraction === 0)
                  ? 1
                  : Math.max(
                      0,
                      Math.min(1, (fraction - (crossfade ? 0.05 : 0)) * 5),
                    );
              const art =
                visual === "remotion" && frame.scene.remotion ? (
                  <RemotionScene
                    scene={frame.scene}
                    settings={frame.scene.remotion}
                    cueIndex={frame.cueIndex}
                    progress={outgoing ? 1 : reveal}
                  />
                ) : (
                  <Diagram shot={frame} />
                );
              return (
                <div
                  key={
                    capture
                      ? "capture-" + i + "-" + capture.hash
                      : visual === "code"
                        ? "insert-" + i
                        : frame.sceneIndex
                  }
                  className={"mo-art" + (outgoing ? " mo-outgoing" : "")}
                  hidden={upcoming}
                  aria-hidden={i !== index}
                  style={
                    blend < 1
                      ? {
                          opacity,
                          transform:
                            "translateY(" +
                            (1 - opacity) * (outgoing ? -12 : 12) +
                            "px)",
                        }
                      : undefined
                  }
                >
                  <small>{scope ? sectionLabels[scope] : movie.title}</small>
                  <h2>{frame.scene.title}</h2>
                  {capture ? (
                    <AppCapture
                      capture={capture}
                      request={request}
                      fraction={upcoming ? 0 : outgoing ? 1 : fraction}
                      pl={pl}
                      expanded={expanded && i === index}
                      running={running}
                      onExpand={() => setExpanded(true)}
                      fallback={art}
                    />
                  ) : visual === "code" ? (
                    <CodeInsert
                      scenario={scenario}
                      cue={frame.cue}
                      request={request}
                      idea={frame.scene.items[frame.cue.focus - 1]}
                      progress={reveal}
                      pl={pl}
                      visible={!upcoming && visible}
                    />
                  ) : visual === "canvas" ? (
                    <CanvasScene
                      scene={frame.scene}
                      cueIndex={frame.cueIndex}
                      fraction={outgoing ? 1 : fraction}
                    />
                  ) : (
                    art
                  )}
                </div>
              );
            })}
          </div>
          <div className="mo-sub" aria-live="polite" hidden={!showCaptions}>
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
          {afterService >= 0 && (
            <button
              className="mo-skip-intro"
              onClick={() => {
                setPreview(false);
                jump(afterService);
              }}
            >
              {pl
                ? "Pomiń wprowadzenie do usługi"
                : "Skip service introduction"}
              <ChevronRight size={16} />
            </button>
          )}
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
                      (i < index ? 100 : i === index ? fraction * 100 : 0) +
                      "%",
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
              aria-label={captionLabel}
              title={captionLabel}
              aria-pressed={captionsEnabled}
              disabled={!settings}
              onClick={() =>
                void preferences(undefined, !captionsEnabled).catch(() => {})
              }
            >
              {captionsEnabled ? <Captions /> : <CaptionsOff />}
            </button>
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
      </div>
    </section>
  );
}
