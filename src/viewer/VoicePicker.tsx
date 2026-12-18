import { Check, Download, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Choice, Settings, SpeechResult } from "../shared/voices";
import type { api } from "./api";
import "./voices.css";

export function voiceName(id: string, pl: boolean) {
  if (id === "pl_male_standard") return "Standard PL";
  if (id === "Default") return pl ? "Domyślny" : "Default";
  if (id === "en_female_narrator") return "Narrator EN";
  return id[0].toUpperCase() + id.slice(1).replaceAll("_", " ");
}

export async function speech(
  request: typeof api,
  body: object,
  signal: AbortSignal,
  progress?: (s: SpeechResult) => void,
) {
  while (!signal.aborted) {
    const answer = await request<SpeechResult>("/narrate", {
      method: "POST",
      body: JSON.stringify(body),
      signal,
    });
    if (!answer.pending) return answer;
    if (signal.aborted) break;
    progress?.(answer);
    await new Promise((resolve) =>
      setTimeout(resolve, answer.pending === "voice" ? 170 : 600),
    );
  }
  throw new DOMException("Cancelled", "AbortError");
}

export function progressLabel(status: SpeechResult, pl: boolean) {
  switch (status.pending) {
    case "runtime":
      return pl ? "Przygotowuję silnik…" : "Preparing engine…";
    case "model":
      return "Model · " + status.progress + "%";
    case "voice":
      return pl ? "Synteza…" : "Synthesizing…";
  }
  if (status.failed === "changed")
    return pl
      ? "Zmieniono głos w innym oknie. Otwórz ustawienia."
      : "Voice changed in another window. Open settings.";
  if (status.failed === "download")
    return pl
      ? "Nie udało się pobrać modelu. Sprawdź połączenie i wolne miejsce."
      : "Download failed. Check your connection and free space.";
  return pl
    ? "Brak nagrania. Wybierz inny głos lub spróbuj ponownie."
    : "No recording. Choose another voice or try again.";
}

export function VoicePicker({
  settings,
  language,
  onChoose,
  onClose,
  onListen,
  request,
}: {
  settings: Settings;
  language: string;
  onChoose: (choice: Choice) => Promise<void>;
  onClose: () => void;
  onListen: () => void;
  request: typeof api;
}) {
  const pl = language.startsWith("pl");
  const { models, choice } = settings;
  const current = models.find((m) => m.id === choice.model)!;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => {
      abort.current?.abort();
      el.close();
    };
  }, []);
  async function choose(next: Choice) {
    setBusy(true);
    setMessage("");
    try {
      await onChoose(next);
    } catch {
      setMessage(
        pl ? "Nie udało się zapisać ustawień." : "Could not save preferences.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    setBusy(true);
    const task = new AbortController();
    abort.current = task;
    try {
      const answer = await speech(
        request,
        { scene: 1, cue: 1, choice, downloadOnly: true },
        task.signal,
        (s) => setMessage(progressLabel(s, pl)),
      );
      if (task.signal.aborted) return;
      if (answer.failed) setMessage(progressLabel(answer, pl));
      else await choose(choice);
    } catch {
      if (!task.signal.aborted)
        setMessage(progressLabel({ wav: null, failed: "download" }, pl));
    } finally {
      setBusy(false);
    }
  }
  const ready = pl ? "Pobrano" : "Downloaded";
  return (
    <dialog
      ref={dialog}
      className="mo-voices"
      aria-label={pl ? "Ustawienia narracji" : "Narration settings"}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="mv-title">
        <strong>
          {pl ? "Głos narracji" : "Narration voice"} · {language.toUpperCase()}
        </strong>
        <button onClick={onClose} aria-label={pl ? "Zamknij" : "Close"}>
          <X size={17} />
        </button>
      </div>
      {models.some((m) => m.mb) && (
        <>
          <h3>{pl ? "Rekomendowane" : "Recommended"}</h3>
          <div className="mv-picks">
            {models
              .filter((m) => m.mb && m.id !== "omni")
              .map((model) => {
                const voice = model.voices[0];
                const active =
                  model.id === choice.model && voice === choice.voice;
                return (
                  <button
                    key={model.id}
                    disabled={busy}
                    aria-pressed={active}
                    onClick={() => choose({ model: model.id, voice })}
                  >
                    <span>
                      {model.name} · {voiceName(voice, pl)}
                    </span>
                    <small>
                      {model.installed ? (
                        <Check size={14} />
                      ) : (
                        <Download size={14} />
                      )}{" "}
                      {model.installed ? ready : model.mb + " MB"}
                    </small>
                  </button>
                );
              })}
          </div>
        </>
      )}
      <h3>{pl ? "Wszystkie modele" : "All models"}</h3>
      <div className="mv-form">
        <label>
          Model
          <select
            aria-label="Model"
            value={choice.model}
            disabled={busy}
            onChange={(event) => {
              const model = models.find((m) => m.id === event.target.value)!;
              void choose({
                model: model.id,
                voice: settings.saved[model.id] ?? model.voices[0],
              });
            }}
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.mb ? " · " + m.mb + " MB" : ""}
              </option>
            ))}
          </select>
        </label>
        <label>
          {pl ? "Głos" : "Voice"}
          <select
            aria-label={pl ? "Głos" : "Voice"}
            value={choice.voice}
            disabled={busy || current.voices.length === 1}
            onChange={(event) =>
              choose({ model: choice.model, voice: event.target.value })
            }
          >
            {current.voices.map((v) => (
              <option key={v} value={v}>
                {voiceName(v, pl)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p>
        {pl
          ? "Wybór zapisuje się osobno dla każdego języka."
          : "Your choice is saved separately for each language."}{" "}
        {current.mb &&
          !current.installed &&
          (pl
            ? "Pierwszy odsłuch pobierze model i dodatkowe biblioteki."
            : "First playback downloads the model and additional runtime files.")}
      </p>
      {current.nonCommercial && (
        <p className="mv-license">
          {current.id === "wilga"
            ? "Wilga · lion-ai"
            : "Reverb-TTS · Software Mansion AI Labs"}{" "}
          · CC BY-NC 4.0 ·{" "}
          {pl ? "tylko użytek niekomercyjny" : "non-commercial use only"}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      <div className="mv-actions">
        {current.mb && !current.installed && (
          <button disabled={busy} onClick={download}>
            <Download size={15} />
            {pl ? "Pobierz" : "Download"} · {current.mb} MB
          </button>
        )}
        <button disabled={busy} onClick={onListen}>
          {pl ? "Odsłuchaj zdanie" : "Preview sentence"}
        </button>
      </div>
    </dialog>
  );
}
