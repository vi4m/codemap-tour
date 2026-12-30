import { speechText } from "../src/server/pronunciation";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile, readdir, mkdir, unlink } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fixture } from "./helpers";
import { supportedModels, VoicePreferences } from "../src/server/voices";
import { VoiceInstaller, fetchAsset } from "../src/server/voice-install";

test("Apple Silicon recommendations, Intel compatibility and system fallbacks", () => {
  assert.deepEqual(supportedModels("pl", "darwin", "arm64", 25), [
    "wilga",
    "reverb",
    "supertonic",
    "piper",
    "omni",
  ]);
  assert.deepEqual(supportedModels("en", "darwin", "x64", 24), [
    "wilga",
    "supertonic",
    "piper",
  ]);
  assert.deepEqual(supportedModels("fr", "darwin", "arm64", 25), []);
  assert.deepEqual(supportedModels("en", "linux", "x64", 25), []);
});

test("verified model assets are reusable offline and invalid input cannot replace them", async (t) => {
  const f = await fixture();
  t.after(f.dispose);
  const path = f.root + "/voice";
  const bytes = Buffer.from("voice sample");
  await writeFile(path, bytes);
  const asset = {
    path,
    bytes: bytes.length,
    hash: createHash("sha256").update(bytes).digest("hex"),
    url: "file:///invalid",
  };
  await fetchAsset(asset);
  await assert.rejects(fetchAsset({ ...asset, hash: "invalid" }));
  assert.deepEqual(await readFile(path), bytes);
  assert.equal(
    (await readdir(f.root)).some((p) => p.endsWith(".partial")),
    false,
  );
});

test("voice packages are pinned, share the codec and fetch both Wilga languages", async (t) => {
  const f = await fixture();
  t.after(f.dispose);
  const base = resolve("plugins/codemap-tour/scripts/voices");
  const installer = new VoiceInstaller(f.root, base);
  assert.deepEqual(installer.info("wilga", "pl"), { mb: 48, installed: false });
  assert.deepEqual(
    installer.info("wilga", "en"),
    installer.info("wilga", "pl"),
  );
  assert.equal(installer.info("piper", "pl").mb, 63);
  assert.equal(installer.info("reverb", "pl").mb, 1115);
  const catalog = JSON.parse(await readFile(base + "/models.json", "utf8"));
  for (const name of Object.keys(catalog)) {
    const model = catalog[name];
    assert.match(model.revision, /^[a-f0-9]{40}$/);
    for (const [path, meta] of Object.entries(model.files)) {
      assert.ok(!path.includes("..") && !path.startsWith("/"));
      assert.match((meta as [number, string])[1], /^[a-f0-9]{64}$/);
    }
    for (const line of (await readFile(base + "/" + name + ".txt", "utf8"))
      .trim()
      .split("\n"))
      assert.match(
        line,
        /^[a-z0-9-]+==[a-z0-9.]+( --hash=sha256:[a-f0-9]{64})+$/,
      );
  }
});

test("model and voice persist per language without preparing either engine", async (t) => {
  const f = await fixture();
  t.after(f.dispose);
  const root = f.root + "/prefs";
  const open = () =>
    new VoicePreferences(
      root,
      new VoiceInstaller(root, resolve("plugins/codemap-tour/scripts/voices")),
    );
  const prefs = open();
  const lang = prefs.settings("pl");
  assert.equal(lang.captions, true);
  prefs.settings("pl", undefined, false);
  assert.equal(open().settings("pl").captions, false);
  assert.equal(open().settings("en").captions, true);
  assert.throws(() =>
    prefs.settings("pl", { model: "wilga", voice: "invalid" }),
  );
  assert.throws(() => prefs.settings("../outside"));
  if (supportedModels("pl").length) {
    assert.deepEqual(lang.choice, { model: "wilga", voice: "marta" });
    assert.deepEqual(prefs.settings("en").choice, {
      model: "wilga",
      voice: "emma",
    });
    assert.throws(() =>
      prefs.settings("en", { model: "piper", voice: "Gosia" }),
    );
    prefs.settings("pl", { model: "wilga", voice: "nela" });
    prefs.settings("pl", { model: "piper", voice: "Gosia" });
    assert.equal(open().settings("pl").choice.voice, "Gosia");
    assert.equal(open().settings("pl").saved.wilga, "nela");
    assert.equal(open().settings("en").choice.voice, "emma");
  } else prefs.settings("pl", { model: "system", voice: "Default" });
  assert.deepEqual(await readdir(root), ["pl.json"]);
  await writeFile(root + "/pl.json", "bad json");
  assert.deepEqual(open().settings("pl").choice, lang.choice);
});

test("failed downloads can be retried and simultaneous requests reuse the same job", async (t) => {
  const f = await fixture();
  t.after(f.dispose);
  const assets = f.root + "/assets";
  const root = f.root + "/models";
  await mkdir(assets);
  await writeFile(assets + "/wilga.txt", "stub");
  const dir =
    root +
    "/env/wilga-" +
    process.arch +
    "-" +
    createHash("sha256").update("stub").digest("hex").slice(0, 16);
  await mkdir(dir + "/bin", { recursive: true });
  await writeFile(dir + "/.ready", "stub");
  await writeFile(dir + "/bin/python", "stub");
  const path = root + "/models/wilga-test";
  await mkdir(root + "/models", { recursive: true });
  await writeFile(path, "interrupted");
  const bytes = Buffer.from("sound");
  const digest = createHash("sha256").update(bytes).digest("hex");
  await writeFile(
    assets + "/models.json",
    JSON.stringify({
      wilga: {
        revision: "test",
        repo: "local",
        files: { sample: [bytes.length, digest] },
      },
    }),
  );
  const library = new VoiceInstaller(root, assets);
  // Force mkdir to fail before any network request, then supply a valid local copy.
  const interrupted = library.prepare("wilga", "pl");
  for (let i = 0; i < 100 && !interrupted.status.failed; i++)
    await new Promise((r) => setTimeout(r, 10));
  assert.equal(library.prepare("wilga", "pl").status.failed, "download");
  await unlink(path);
  await mkdir(path, { recursive: true });
  await writeFile(path + "/sample", bytes);
  assert.equal(library.info("wilga", "pl").installed, true);
  const job = library.prepare("wilga", "pl");
  assert.equal(library.prepare("wilga", "en"), job);
  for (let i = 0; i < 100 && !job.runtime; i++)
    await new Promise((r) => setTimeout(r, 10));
  assert.ok(job.runtime);
});

test("Polish speech adapts technical words without rewriting identifiers or other languages", () => {
  const caption =
    "Playbook, playbooka, playbooków. Pull request w pull requeście. MyPlaybookId.";
  assert.equal(
    speechText("pl-PL", caption),
    "plejbuk, plejbuka, plejbuków. pul rikłest w pul rikłeście. MyPlaybookId.",
  );
  assert.equal(speechText("en", caption), caption);
});
