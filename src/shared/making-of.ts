import { z } from "zod";
import type { Scenario } from "./model";

// All author-facing indexes are one-based. Stops never include introduction pages.
const index = z.number().int().positive();
const cueSchema = z
  .object({
    text: z.string().trim().min(1).max(240),
    stop: index.max(30),
    side: z.enum(["before", "after"]).default("after"),
    fragment: index.max(8).default(1),
    focus: index.max(6),
    selected: z.array(index.max(6)).max(6).optional(),
  })
  .strict();
const sceneSchema = z
  .object({
    title: z.string().trim().min(1).max(90),
    visual: z.enum([
      "selection",
      "filter",
      "flow",
      "states",
      "timeline",
      "compare",
      "checks",
      "code",
    ]),
    items: z.array(z.string().trim().min(1).max(64)).min(1).max(6),
    cues: z.array(cueSchema).min(1).max(6),
  })
  .strict()
  .superRefine((scene, ctx) => {
    const error = (message: string) =>
      ctx.addIssue({ code: "custom", message });
    if (scene.visual === "compare" && scene.items.length !== 2)
      error("A comparison needs exactly two items.");
    for (const cue of scene.cues) {
      if (
        [cue.focus, ...(cue.selected ?? [])].some((n) => n > scene.items.length)
      )
        error("Focus and selection must refer to existing items (1-based).");
      if (cue.selected && !["selection", "filter"].includes(scene.visual))
        error("Only selection and filter scenes take selected indexes.");
    }
  });
export const makingOfSchema = z
  .object({
    language: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/),
    title: z.string().trim().min(1).max(110),
    scenes: z.array(sceneSchema).min(1).max(10),
  })
  .strict();
export type Movie = z.output<typeof makingOfSchema>;
export type Scene = Movie["scenes"][number];
export type Cue = Scene["cues"][number];

export function cueSource(scenario: Scenario, cue: Cue) {
  const step = scenario[cue.side].find(
    (s) => s.id === "stop-" + cue.stop + "-" + cue.side,
  );
  const ref = step?.evidence[cue.fragment - 1];
  if (!step || !ref)
    throw new Error(
      "Missing Making of source at stop " +
        cue.stop +
        " (" +
        cue.side +
        "), fragment " +
        cue.fragment +
        ".",
    );
  return { step, ref };
}
export function validateMovie(scenario: Scenario, movie?: Movie) {
  for (const scene of movie?.scenes ?? [])
    for (const cue of scene.cues) cueSource(scenario, cue);
}
