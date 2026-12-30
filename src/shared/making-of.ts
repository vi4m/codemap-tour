import { z } from "zod";
import type { Scenario, ScenarioStep, SourceRef } from "./model";

// All author-facing indexes are one-based. Stops never include introduction pages.
const index = z.number().int().positive();
const cueSchema = z
  .object({
    text: z.string().trim().min(1).max(240),
    stop: index.max(30),
    side: z.enum(["before", "after"]).default("after"),
    fragment: index.max(8).default(1),
    focus: index.max(6),
    section: z
      .enum(["service", "project", "change", "implementation", "tests"])
      .describe(
        "Presentation section. Mark each service introduction cue as service to enable skipping it.",
      )
      .optional(),
    highlight: z
      .object({ startLine: index, endLine: index.optional() })
      .strict()
      .describe(
        "Code scenes only. Highlight 1–3 absolute lines inside this cue's cited fragment. Defaults to its first Happy Path line.",
      )
      .optional(),
    selected: z.array(index.max(6)).max(6).optional(),
  })
  .strict();
const canvasSchema = z
  .object({
    links: z
      .array(z.object({ from: index.max(6), to: index.max(6) }).strict())
      .min(1)
      .max(12)
      .optional(),
    weights: z.array(z.number().positive().max(1e9)).min(1).max(6).optional(),
  })
  .strict()
  .describe(
    "For canvas only. Use directed links between 1-based items for a diagram, or one positive weight per item for a proportional strip. Defaults to a chain.",
  );

const remotionSchema = z
  .object({
    layout: z.enum(["cards", "spotlight"]),
    details: z
      .array(z.string().trim().min(1).max(120))
      .min(1)
      .max(6)
      .optional(),
  })
  .strict()
  .describe(
    "For Remotion only. Choose a grid of cards or a spotlight on the active item. Optional details match items by position. Text only.",
  );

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
      "canvas",
      "remotion",
    ]),
    canvas: canvasSchema.optional(),
    remotion: remotionSchema.optional(),
    items: z.array(z.string().trim().min(1).max(64)).min(1).max(6),
    cues: z.array(cueSchema).min(1).max(6),
  })
  .strict()
  .superRefine((scene, ctx) => {
    const error = (message: string) =>
      ctx.addIssue({ code: "custom", message });
    if (scene.visual === "compare" && scene.items.length !== 2)
      error("A comparison needs exactly two items.");
    if (scene.canvas && scene.visual !== "canvas")
      error("Only canvas scenes take canvas settings.");
    if ((scene.visual === "remotion") !== Boolean(scene.remotion))
      error(
        "Remotion scenes require Remotion settings, and only they take them.",
      );
    if (
      scene.remotion?.details &&
      scene.remotion.details.length !== scene.items.length
    )
      error("Give every Remotion item one detail.");
    const { links, weights } = scene.canvas ?? {};
    if (links && weights) error("Choose either links or weights for canvas.");
    if (weights && weights.length !== scene.items.length)
      error("Give every canvas item one weight.");
    if (links) {
      const pairs = new Set<string>();
      for (const { from, to } of links) {
        if (from >= to || to > scene.items.length)
          error("Canvas links must go from an earlier item to a later item.");
        const pair = from + ":" + to;
        if (pairs.has(pair)) error("Duplicate canvas link.");
        pairs.add(pair);
      }
    }
    for (const cue of scene.cues) {
      if (
        [cue.focus, ...(cue.selected ?? [])].some((n) => n > scene.items.length)
      )
        error("Focus and selection must refer to existing items (1-based).");
      if (cue.highlight) {
        const { startLine, endLine = startLine } = cue.highlight;
        if (scene.visual !== "code")
          error("Only code scenes take a highlight.");
        if (endLine < startLine || endLine - startLine > 2)
          error("Highlight one to three consecutive lines.");
      }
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
    for (const cue of scene.cues) {
      const { ref } = cueSource(scenario, cue);
      const mark = cue.highlight;
      if (
        mark &&
        (mark.startLine < ref.startLine ||
          (mark.endLine ?? mark.startLine) > ref.endLine)
      )
        throw new Error(
          "Making of highlight outside the cited fragment at stop " +
            cue.stop +
            ".",
        );
    }
}

// Keep the original citation for Show code. Only the film takes a centered slice.
export function codeFrame(step: ScenarioStep, ref: SourceRef, cue: Cue) {
  const essential = step.happyPath?.find(
    (range) =>
      range.path === ref.path &&
      range.blob === ref.blob &&
      range.startLine >= ref.startLine &&
      range.startLine <= ref.endLine,
  );
  const first = cue.highlight?.startLine ?? essential?.startLine;
  const last = cue.highlight?.endLine ?? first;
  const startLine = Math.max(
    ref.startLine,
    Math.min(ref.endLine - 5, (first ?? ref.startLine) - 2),
  );
  return {
    source: {
      ...ref,
      startLine,
      endLine: Math.min(startLine + 5, ref.endLine),
    },
    first,
    last,
  };
}
