import { SpeechWorker } from "./speech-worker";
import { speechText } from "./pronunciation";
import { languageFor, type VoicePreferences } from "./voices";
import type { Choice, SpeechResult } from "../shared/voices";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, isAbsolute } from "node:path";
import { promisify } from "node:util";
import type { TourView } from "./snapshots";
const exec = promisify(execFile);
const limit = 1024 * 1024;
let voiceList: Promise<string> | undefined;
async function macVoice(language: string) {
  voiceList ??= exec("/usr/bin/say", ["-v", "?"], { timeout: 4000 })
    .then(({ stdout }) => stdout)
    .catch((err) => {
      voiceList = undefined;
      throw err;
    });
  const voices = (await voiceList)
    .split("\n")
    .map((line) => line.match(/^(.+?)\s+([a-z]{2}_[A-Z]{2})\s+#/))
    .filter((m) => m?.[2].startsWith(language.slice(0, 2) + "_"));
  const voice =
    voices.find((m) => m?.[2] === language.replace("-", "_")) ?? voices[0];
  if (!voice) throw new Error("No matching system voice.");
  return voice[1].trim();
}

// Only the host environment can choose an executable or model. No shell and no
// model-controlled options, filenames, URLs or speech markup.
async function synthesize(language: string, text: string, custom: boolean) {
  const dir = await mkdtemp(join(tmpdir(), "codemap-speech-"));
  const file = join(dir, "line.wav");
  const lang = language.split("-")[0];
  const piper = process.env.CODEMAP_TOUR_PIPER;
  const model = process.env["CODEMAP_TOUR_VOICE_" + lang.toUpperCase()];
  try {
    let command: string, args: string[];
    if (custom && piper && model && isAbsolute(piper) && isAbsolute(model)) {
      command = piper;
      args = ["-m", model, "-f", file];
    } else if (process.platform === "darwin") {
      command = "/usr/bin/say";
      args = [
        "-v",
        await macVoice(language),
        "-o",
        file,
        "--data-format=LEI16@16000",
        "-f",
        "-",
      ];
    } else if (process.platform === "linux") {
      command = "/usr/bin/espeak-ng";
      args = ["-v", lang, "-w", file, "--stdin"];
    } else throw new Error("No local voice configured.");
    await new Promise<void>((resolve, reject) => {
      const child = execFile(
        command,
        args,
        { cwd: dir, timeout: 18000, maxBuffer: 65536, windowsHide: true },
        (err) => (err ? reject(err) : resolve()),
      );
      child.stdin?.on("error", reject);
      child.stdin?.end(text.replace(/[\u0000-\u001f[\]<>]/g, " ") + "\n");
    });
    if ((await stat(file)).size > limit) throw new Error("Audio too long.");
    const wav = await readFile(file);
    const data = wav.indexOf("data");
    if (
      wav.toString("ascii", 0, 4) !== "RIFF" ||
      data < 0 ||
      data + 128 > wav.length
    )
      throw new Error("Missing speech.");
    return wav.toString("base64");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Keep speech out of the tour snapshot, polling payload and model context.
export class Narrator {
  private cache = new Map<string, SpeechResult>();
  private active = 0;
  private worker = new SpeechWorker();
  constructor(private preferences: VoicePreferences) {}
  close() {
    this.worker.close();
  }

  narrate(
    tour: TourView | null,
    tourId: string,
    scene: number,
    cue: number,
    expected?: Choice,
    downloadOnly = false,
  ): SpeechResult {
    const lang = languageFor(tour, tourId);
    const movie = tour!.scenario.makingOf!;
    const line = movie.scenes[scene - 1]?.cues[cue - 1];
    if (!line) throw Error("Unknown Making of cue in this conversation.");
    const chosen = this.preferences.settings(lang).choice;
    if (
      expected &&
      (expected.model !== chosen.model || expected.voice !== chosen.voice)
    )
      return { wav: null, failed: "changed" };
    const { model, voice } = chosen;
    const spoken = speechText(movie.language, line.text);
    const key = JSON.stringify([movie.language, model, voice, spoken]);
    let speak: () => Promise<string>;
    if (model === "system" || model === "custom") {
      speak = () => synthesize(movie.language, spoken, model === "custom");
    } else {
      const job = this.preferences.installer.prepare(model, lang);
      if (!job.runtime) return job.status;
      const runtime = job.runtime;
      speak = () => this.worker.speak(runtime, model, lang, voice, spoken);
    }
    if (downloadOnly) return { wav: null };
    const cached = this.cache.get(key);
    if (cached) {
      if (cached.failed) this.cache.delete(key);
      return cached;
    }
    if (this.active >= 3) return { wav: null, pending: "voice" };
    if (this.cache.size >= 12)
      this.cache.delete(this.cache.keys().next().value!);
    const pending: SpeechResult = { wav: null, pending: "voice" };
    this.cache.set(key, pending);
    this.active++;
    void speak()
      .then((wav) => {
        this.cache.set(key, { wav });
      })
      .catch(() => {
        this.cache.set(key, { wav: null, failed: "synthesis" });
      })
      .finally(() => this.active--);
    return pending;
  }
}
