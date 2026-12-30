import { z } from "zod";

export const voiceChoiceSchema = z
  .object({
    model: z.enum([
      "wilga",
      "piper",
      "supertonic",
      "reverb",
      "omni",
      "system",
      "custom",
    ]),
    voice: z.string().min(1).max(100),
  })
  .strict();
export type Choice = z.infer<typeof voiceChoiceSchema>;
export type ModelId = Choice["model"];
export type Downloadable = Exclude<ModelId, "system" | "custom">;
export type VoiceOption = {
  id: ModelId;
  name: string;
  voices: string[];
  mb?: number;
  installed: boolean;
  nonCommercial?: boolean;
};
export type Settings = {
  captions: boolean;
  models: VoiceOption[];
  choice: Choice;
  saved: Partial<Record<ModelId, string>>;
};
export type SpeechResult = {
  wav: string | null;
  pending?: "runtime" | "model" | "voice";
  progress?: number;
  failed?: "download" | "synthesis" | "changed";
};
