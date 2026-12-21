import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { writeFile, symlink, unlink } from "node:fs/promises";
import { fixture } from "./helpers";
import { MovieMedia, mediaInput } from "../src/server/media";
import { TourSession } from "../src/server/snapshots";

test("cue media stays local, survives source cleanup, and follows only its original cue", async (t) => {
  const f = await fixture();
  t.after(f.dispose);
  await f.write("main.ts", "const x = 1");
  const session = new TourSession();
  const tour = await session.publish({
    repository: f.repo,
    title: "Film",
    stops: [
      {
        label: "Click",
        detail: "Open menu",
        after: { path: "main.ts", startLine: 1, endLine: 1 },
      },
    ],
    makingOf: {
      title: "Click",
      language: "en",
      scenes: [
        {
          title: "File menu",
          visual: "flow",
          items: ["File"],
          cues: [{ focus: 1, stop: 1, text: "Choose File." }],
        },
      ],
    },
  });
  const store = new MovieMedia(join(f.root, "media"));
  const bytes = Buffer.concat([
    Buffer.from("0000002066747970", "hex"),
    Buffer.alloc(220000, 8),
  ]);
  const file = { scene: 1, cue: 1, path: "test.mp4", alt: "A menu opens." };
  const args = { tourId: tour.review.id, files: [file] };
  await writeFile(join(f.repo, file.path), bytes);
  for (const width of [0, -1, 0.95]) {
    assert.equal(
      mediaInput.safeParse({
        ...args,
        files: [
          { ...file, annotations: [{ x: 0.1, y: 0.3, width, height: 0.1 }] },
        ],
      }).success,
      false,
    );
  }
  const [capture] = await store.attach(tour, args);
  assert.equal(capture.type, "video/mp4");
  assert.equal(JSON.stringify(store.list(tour)).includes("data:"), false);
  const request = {
    tourId: tour.review.id,
    hash: capture.hash,
    scene: 1,
    cue: 1,
    offset: 0,
  };
  await symlink("test.mp4", join(f.repo, "linked.mp4"));
  await f.write("fake.png", "<svg onload='x()'/>");
  for (const path of [
    "../test.mp4",
    "/tmp/demo.png",
    "linked.mp4",
    "fake.png",
    "https://example.org/a.png",
  ])
    await assert.rejects(
      store.attach(tour, { ...args, files: [{ ...file, path }] }),
    );
  await assert.rejects(store.attach(tour, { ...args, files: [file, file] }));
  await assert.rejects(
    store.attach(tour, { ...args, files: [{ ...file, cue: 2 }] }),
  );
  assert.deepEqual(store.list(tour), [capture]);
  await unlink(join(f.repo, file.path));
  const first = await store.chunk(tour, request);
  const second = await store.chunk(tour, { ...request, offset: first.next });
  assert.deepEqual(Buffer.from(first.data + second.data, "base64"), bytes);
  await assert.rejects(store.chunk(null, request));
  await assert.rejects(store.chunk(tour, { ...request, hash: "0".repeat(64) }));
  await assert.rejects(store.chunk(tour, { ...request, tourId: "foreign" }));
  await assert.rejects(store.chunk(tour, { ...request, offset: bytes.length }));
  const changed = structuredClone(tour);
  changed.scenario.makingOf!.scenes[0].cues[0].text = "Another action.";
  assert.deepEqual(store.list(changed), []);
  await assert.rejects(store.chunk(changed, request));
  await store.attach(tour, { ...args, files: [] });
  assert.deepEqual(store.list(tour), []);
});
