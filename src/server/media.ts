import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { cueSource } from "../shared/making-of";
import { readRepositoryFile, type TourView } from "./snapshots";

const position = {
  scene: z.number().int().min(1).max(10),
  cue: z.number().int().min(1).max(6),
};
const hex = z.string().regex(/^[0-9a-f]{64}$/);
// Fractions of the original image, independent of the panel size.
const fraction = z.number().min(0).max(1);
const annotation = z
  .object({
    x: fraction,
    y: fraction,
    width: fraction.positive(),
    height: fraction.positive(),
    label: z.string().trim().min(1).max(64).optional(),
  })
  .strict()
  .refine(
    (r) => r.x + r.width <= 1 && r.y + r.height <= 1,
    "Annotation must fit inside the image",
  );
const input = z
  .object({
    ...position,
    annotations: z.array(annotation).max(6).optional(),
    path: z.string().min(1).max(2000),
    alt: z.string().trim().min(1).max(240),
  })
  .strict();
export const mediaInput = z
  .object({ tourId: z.string().uuid(), files: z.array(input).max(60) })
  .strict();
export const mediaRequest = z
  .object({
    tourId: z.string().uuid(),
    ...position,
    hash: hex,
    offset: z.number().int().nonnegative(),
  })
  .strict();
const maxBytes = 6 * 1024 * 1024;
const item = input.omit({ path: true }).extend({
  hash: hex,
  binding: hex,
  size: z.number().int().positive().max(maxBytes),
  type: z.enum([
    "image/png",
    "image/jpeg",
    "image/webp",
    "video/mp4",
    "video/webm",
  ]),
});
export type Capture = z.infer<typeof item>;
const digest = (bytes: Buffer | string) =>
  createHash("sha256").update(bytes).digest("hex");
function binding(tour: TourView, position: { scene: number; cue: number }) {
  const scene = tour.scenario.makingOf?.scenes[position.scene - 1];
  const cue = scene?.cues[position.cue - 1];
  if (!cue || !scene) return;
  const { ref } = cueSource(tour.scenario, cue);
  return digest(JSON.stringify([scene.title, cue, ref]));
}
function mediaType(file: string, data: Buffer): Capture["type"] {
  const ext = path.extname(file).toLowerCase();
  if (
    ext === ".png" &&
    data.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
  )
    return "image/png";
  if (
    [".jpg", ".jpeg"].includes(ext) &&
    data.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))
  )
    return "image/jpeg";
  if (
    ext === ".webp" &&
    data.toString("ascii", 0, 4) === "RIFF" &&
    data.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  if (ext === ".mp4" && data.toString("ascii", 4, 8) === "ftyp")
    return "video/mp4";
  if (
    ext === ".webm" &&
    data.subarray(0, 4).equals(Buffer.from("1a45dfa3", "hex"))
  )
    return "video/webm";
  throw Error(
    "Use a local PNG, JPEG, WebP, MP4 or WebM capture with a matching extension.",
  );
}

// The index is separate from the tour so older readers can still navigate it.
// Only verified metadata is returned on normal state polls.
export class MovieMedia {
  constructor(private root: string) {}
  private folder(tour: TourView) {
    return path.join(this.root, tour.review.id);
  }
  list(tour: TourView | null) {
    if (!tour?.scenario.makingOf) return [];
    try {
      const data = readFileSync(
        path.join(this.folder(tour), "index.json"),
        "utf8",
      );
      return z
        .array(item)
        .max(60)
        .parse(JSON.parse(data))
        .filter((x) => binding(tour, x) === x.binding);
    } catch {
      return [];
    }
  }
  async attach(tour: TourView | null, args: z.output<typeof mediaInput>) {
    if (
      !tour?.context ||
      tour.review.id !== args.tourId ||
      !tour.scenario.makingOf
    )
      throw Error("No matching movie in this conversation.");
    const folder = this.folder(tour),
      files: Capture[] = [];
    let total = 0;
    await mkdir(folder, { recursive: true, mode: 0o700 });
    for (const entry of args.files) {
      const { scene, cue, alt } = entry;
      const ref = binding(tour, entry);
      if (!ref || files.some((f) => f.scene === scene && f.cue === cue))
        throw Error("Missing or repeated movie cue.");
      const bytes = await readRepositoryFile(
        tour.context.repository,
        entry.path,
        maxBytes,
      );
      total += bytes.length;
      if (total > 24 * 1024 * 1024) throw Error("Movie media exceeds 24 MiB.");
      const type = mediaType(entry.path, bytes);
      if (entry.annotations?.length && type.startsWith("video/"))
        throw Error("Use a screenshot for annotated cues.");
      const hash = digest(bytes);
      files.push({
        scene,
        cue,
        alt,
        ...(entry.annotations ? { annotations: entry.annotations } : {}),
        type,
        hash,
        binding: ref,
        size: bytes.length,
      });
      await this.save(folder, hash, bytes);
    }
    await this.save(folder, "index.json", Buffer.from(JSON.stringify(files)));
    return files;
  }
  private async save(folder: string, name: string, data: Buffer) {
    const temp = path.join(folder, randomUUID() + ".partial");
    await writeFile(temp, data, { flag: "wx", mode: 0o600 });
    await rename(temp, path.join(folder, name));
  }
  async chunk(tour: TourView | null, args: z.output<typeof mediaRequest>) {
    const { scene, cue, hash, offset } = args;
    if (!tour || tour.review.id !== args.tourId) throw Error("Unknown tour.");
    const media = this.list(tour).find(
      (m) => m.scene === scene && m.cue === cue && m.hash === hash,
    );
    if (!media || offset >= media.size)
      throw Error("Unknown capture or offset.");
    const bytes = await readRepositoryFile(
      this.folder(tour),
      media.hash,
      maxBytes,
    );
    if (bytes.length !== media.size || digest(bytes) !== hash)
      throw Error("Corrupt movie capture.");
    const end = Math.min(offset + 192 * 1024, bytes.length);
    return { data: bytes.subarray(offset, end).toString("base64"), next: end };
  }
}
