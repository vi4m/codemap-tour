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
async function synthesize(language: string, text: string) {
  const dir = await mkdtemp(join(tmpdir(), "codemap-speech-"));
  const file = join(dir, "line.wav");
  const lang = language.split("-")[0];
  const piper = process.env.CODEMAP_TOUR_PIPER;
  const model = process.env["CODEMAP_TOUR_VOICE_" + lang.toUpperCase()];
  try {
    let command: string, args: string[];
    if (piper && model && isAbsolute(piper) && isAbsolute(model)) {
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

// Bound memory and work, and coalesce concurrent requests for the same cue.
const cache = new Map<string, Promise<string>>();
let active = 0;
export async function narrate(
  tour: TourView | null,
  tourId: string,
  scene: number,
  cue: number,
) {
  const movie = tour?.scenario.makingOf;
  const line = movie?.scenes[scene - 1]?.cues[cue - 1];
  if (tour?.review.id !== tourId || !movie || !line)
    throw new Error("Unknown Making of cue in this conversation.");
  const key = JSON.stringify([movie.language, line.text]);
  let pending = cache.get(key);
  if (!pending) {
    if (active >= 3) return { wav: null };
    if (cache.size >= 12) cache.delete(cache.keys().next().value!);
    active++;
    pending = synthesize(movie.language, line.text).finally(() => {
      active--;
    });
    cache.set(key, pending);
  }
  try {
    return { wav: await pending };
  } catch {
    cache.delete(key);
    return { wav: null };
  }
}
