import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join, isAbsolute } from "node:path";
import { release } from "node:os";
import type {
  Choice,
  Settings,
  VoiceOption,
  Downloadable,
} from "../shared/voices";
import type { TourView } from "./snapshots";
import { VoiceInstaller } from "./voice-install";
import { z } from "zod";
import { voiceChoiceSchema } from "../shared/voices";
const stored = z.object({
  captions: z.boolean().default(true),
  choice: voiceChoiceSchema,
  saved: z.record(z.string(), z.string()),
});
const catalog = {
  wilga: {
    name: "Wilga PL + EN",
    voices: ["marta", "dorota", "zosia", "nela", "tomasz", "kuba", "jerzy"],
    en: ["emma", "james", "henry"],
  },
  piper: { name: "Piper", voices: ["Gosia"], en: ["Lessac"] },
  supertonic: {
    name: "Supertonic 3",
    voices: ["F2", "F5", "F1", "F3", "F4", "M1", "M2", "M3", "M4", "M5"],
  },
  reverb: {
    name: "Reverb-TTS",
    voices: [
      "pl_male_standard",
      "en_female_narrator",
      "en_male_narrator_1",
      "en_male_narrator_2",
      "en_female_whisper",
      "en_male_angry",
      "de_female_standard",
      "de_male_standard",
      "es_male_standard_1",
      "es_male_standard_2",
      "fr_female_standard",
      "fr_male_standard",
      "it_male_expressive",
      "it_male_standard",
      "pt_female_standard",
      "pt_male_standard",
    ],
  },
  omni: { name: "OmniVoice MLX", voices: ["C", "A", "B"] },
};
export function supportedModels(
  lang: string,
  platform: string = process.platform,
  arch: string = process.arch,
  darwin = Number(release().split(".")[0]),
) {
  const ids: Downloadable[] = [];
  if (
    platform === "darwin" &&
    darwin >= 22 &&
    ["pl", "en"].includes(lang) &&
    ["arm64", "x64"].includes(arch)
  ) {
    ids.push("wilga");
    if (arch === "arm64") ids.push("reverb");
    ids.push("supertonic", "piper");
    if (arch === "arm64" && darwin >= 24) ids.push("omni");
  }
  return ids;
}
export function languageFor(tour: TourView | null, id: string) {
  const language = tour?.scenario.makingOf?.language;
  if (!language || tour?.review.id !== id)
    throw Error("No matching movie in this conversation.");
  return language.split("-")[0];
}
export class VoicePreferences {
  readonly installer: VoiceInstaller;
  constructor(
    private root: string,
    installer?: VoiceInstaller,
  ) {
    this.installer = installer ?? new VoiceInstaller(root);
  }
  settings(lang: string, save?: Choice, showCaptions?: boolean): Settings {
    if (!/^[a-z]{2}$/.test(lang)) throw Error("Unknown language.");
    const models: VoiceOption[] = supportedModels(lang).map((id) => {
      const model = catalog[id];
      const voices = lang === "en" && "en" in model ? model.en : model.voices;
      return {
        id,
        name: model.name,
        voices,
        nonCommercial: id === "wilga" || id === "reverb",
        ...this.installer.info(id, lang),
      };
    });
    const path = join(this.root, lang + ".json");
    const program = process.env.CODEMAP_TOUR_PIPER;
    const model = process.env["CODEMAP_TOUR_VOICE_" + lang.toUpperCase()];
    if (program && model && isAbsolute(program) && isAbsolute(model))
      models.push({
        id: "custom",
        name: "Piper · custom",
        installed: true,
        voices: ["Default"],
      });
    models.push({
      id: "system",
      name: process.platform === "darwin" ? "macOS" : "eSpeak NG",
      installed: true,
      voices: ["Default"],
    });
    const valid = (c: Choice) =>
      models.some((m) => m.id === c.model && m.voices.includes(c.voice));
    let current: Choice = { model: models[0].id, voice: models[0].voices[0] };
    let captions = true;
    const saved: Settings["saved"] = {};
    try {
      const previous = stored.parse(JSON.parse(readFileSync(path, "utf8")));
      captions = previous.captions;
      if (valid(previous.choice)) current = previous.choice;
      for (const m of models)
        if (m.voices.includes(previous.saved[m.id]))
          saved[m.id] = previous.saved[m.id];
    } catch {
      /* Missing or obsolete preferences use the built-in choices. */
    }
    if (save) {
      if (!valid(save))
        throw Error("Voice unavailable for this model or language.");
      current = save;
      saved[save.model] = save.voice;
    }
    if (save || showCaptions !== undefined) {
      captions = showCaptions ?? captions;
      mkdirSync(this.root, { recursive: true, mode: 0o700 });
      const tmp = path + "." + randomUUID();
      writeFileSync(tmp, JSON.stringify({ choice: current, saved, captions }), {
        mode: 0o600,
        flag: "wx",
      });
      renameSync(tmp, path);
    }
    return { models, choice: current, saved, captions };
  }
}
