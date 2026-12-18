import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Downloadable, SpeechResult } from "../shared/voices";
const exec = promisify(execFile);
const bundled = fileURLToPath(
  new URL("../../scripts/voices/", import.meta.url),
);
const uvVersion = "0.13.5";
const uvArchives = {
  arm64: [
    "aarch64",
    "743f85035a1996ecb350659e01cd9faea9709829be09b1b4b03c73eaf3c9cd73",
  ],
  x64: [
    "x86_64",
    "b0f52b0e3945b4107d89024ea38e625683011fbfc05a0d98f9fa2d6dcee28c66",
  ],
};
type Manifest = Record<
  Downloadable,
  { repo: string; revision: string; files: Record<string, [number, string]> }
>;
type File = { url: string; path: string; bytes: number; hash: string };
export type Runtime = {
  python: string;
  worker: string;
  directory: string;
  codec: string;
};
type Job = { status: SpeechResult; runtime?: Runtime };
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
async function digest(path: string) {
  const sum = createHash("sha256");
  for await (const chunk of createReadStream(path)) sum.update(chunk);
  return sum.digest("hex");
}
async function matches(path: string, bytes: number, expected: string) {
  const info = await stat(path).catch(() => null);
  return (
    info?.isFile() &&
    (!bytes || info.size === bytes) &&
    (await digest(path)) === expected
  );
}

// Remote names, hashes and paths all come from the shipped manifest, never the tour.
export async function fetchAsset(
  file: File,
  progress?: (size: number) => void,
) {
  const { path, hash: expected, bytes, url } = file;
  if (await matches(path, bytes, expected)) return;
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = path + "." + randomUUID() + ".partial";
  let finished = false;
  const timer =
    progress &&
    setInterval(() => {
      void stat(tmp)
        .then((info) => {
          if (!finished) progress(info.size);
        })
        .catch(() => {});
    }, 500);
  try {
    await exec(
      "/usr/bin/curl",
      [
        "-q",
        "--fail",
        "--silent",
        "--show-error",
        "--location",
        "--proto",
        "=https",
        "--proto-redir",
        "=https",
        "--retry",
        "2",
        "--connect-timeout",
        "15",
        "--speed-limit",
        "1024",
        "--speed-time",
        "45",
        "--max-filesize",
        String(bytes ? Math.max(bytes, 65536) : 50000000),
        "--output",
        tmp,
        url,
      ],
      { timeout: 900000 },
    );
    if (!(await matches(tmp, bytes, expected)))
      throw Error("Invalid speech asset checksum.");
    await rename(tmp, path);
  } finally {
    finished = true;
    clearInterval(timer);
    await rm(tmp, { force: true });
  }
}
export class VoiceInstaller {
  private manifest: Manifest;
  private jobs = new Map<string, Job>();
  private queue = Promise.resolve();
  constructor(
    private root: string,
    private assets = bundled,
  ) {
    this.manifest = JSON.parse(
      readFileSync(join(assets, "models.json"), "utf8"),
    );
  }
  private directory(id: Downloadable) {
    return join(this.root, "models", id + "-" + this.manifest[id].revision);
  }
  private files(id: Downloadable, lang: string) {
    const parts: File[] = [];
    const add = (name: Downloadable, filter: (p: string) => boolean) => {
      const { repo, revision, files } = this.manifest[name];
      for (const [p, [bytes, hash]] of Object.entries(files)) {
        if (filter(p))
          parts.push({
            url:
              "https://huggingface.co/" +
              repo +
              "/resolve/" +
              revision +
              "/" +
              p,
            path: join(this.directory(name), p),
            bytes,
            hash,
          });
      }
    };
    add(id, (p) => id !== "piper" || p.startsWith(lang + "/"));
    if (id === "reverb") add("omni", (p) => p.startsWith("audio_tokenizer/"));
    return parts;
  }
  private envDir(id: Downloadable) {
    const key = hash(readFileSync(join(this.assets, id + ".txt"))).slice(0, 16);
    return join(this.root, "env", id + "-" + process.arch + "-" + key);
  }
  info(id: Downloadable, lang: string) {
    const files = this.files(id, lang);
    return {
      mb: Math.round(files.reduce((s, f) => s + f.bytes, 0) / 1e6),
      installed:
        existsSync(join(this.envDir(id), ".ready")) &&
        files.every(
          (f) => statSync(f.path, { throwIfNoEntry: false })?.size === f.bytes,
        ),
    };
  }
  private async bootstrap(id: Downloadable) {
    const envDir = this.envDir(id);
    const python = join(envDir, "bin", "python");
    if (existsSync(join(envDir, ".ready")) && existsSync(python)) return python;
    if (
      process.platform !== "darwin" ||
      !(process.arch === "arm64" || process.arch === "x64")
    )
      throw Error("Unsupported platform");
    const [arch, sha] = uvArchives[process.arch];
    const name = "uv-" + arch + "-apple-darwin";
    const archive = join(this.root, name + "-" + uvVersion + ".tar.gz");
    await fetchAsset({
      path: archive,
      hash: sha,
      bytes: 0,
      url:
        "https://github.com/astral-sh/uv/releases/download/" +
        uvVersion +
        "/" +
        name +
        ".tar.gz",
    });
    const temp = envDir + "." + randomUUID();
    const uv = join(temp, "uv");
    const run = {
      cwd: this.root,
      timeout: 480000,
      env: {
        HOME: this.root,
        PATH: "/usr/bin:/bin",
        UV_NO_PROGRESS: "1",
        UV_PYTHON_INSTALL_DIR: join(this.root, "python"),
        UV_CACHE_DIR: join(this.root, "wheels"),
        HTTPS_PROXY: process.env.HTTPS_PROXY,
        NO_PROXY: process.env.NO_PROXY,
      },
    };
    await mkdir(temp, { recursive: true, mode: 0o700 });
    try {
      await exec(
        "/usr/bin/tar",
        ["-xzf", archive, "-C", temp, "--strip-components=1", name + "/uv"],
        run,
      );
      await exec(
        uv,
        [
          "--no-config",
          "venv",
          "--managed-python",
          "--python",
          "3.12.15",
          join(temp, "env"),
        ],
        run,
      );
      await exec(
        uv,
        [
          "--no-config",
          "pip",
          "install",
          "--python",
          join(temp, "env/bin/python"),
          "--only-binary=:all:",
          "--require-hashes",
          "-r",
          join(this.assets, id + ".txt"),
        ],
        run,
      );
      await writeFile(join(temp, "env/.ready"), id);
      // Another Codex thread may have finished the same immutable environment.
      await rename(join(temp, "env"), envDir).catch((err) => {
        if (!existsSync(join(envDir, ".ready")) || !existsSync(python))
          throw err;
      });
      return python;
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }
  prepare(id: Downloadable, lang: string): Job {
    const key = id === "piper" ? id + lang : id;
    const old = this.jobs.get(key);
    if (old) {
      if (old.status.failed) this.jobs.delete(key);
      return old;
    }
    const job: Job = { status: { wav: null, pending: "runtime" } };
    this.jobs.set(key, job);
    this.queue = this.queue
      .then(async () => {
        const python = await this.bootstrap(id);
        const files = this.files(id, lang);
        const size = files.reduce((s, f) => s + f.bytes, 0);
        let done = 0;
        for (const file of files) {
          const update = (n: number) => {
            job.status = {
              wav: null,
              pending: "model",
              progress: Math.min(99, Math.floor(((done + n) * 100) / size)),
            };
          };
          update(0);
          await fetchAsset(file, update);
          done += file.bytes;
        }
        job.runtime = {
          python,
          directory: this.directory(id),
          codec:
            id === "reverb"
              ? join(this.directory("omni"), "audio_tokenizer")
              : "-",
          worker: join(this.assets, "speak.py"),
        };
      })
      .catch(() => {
        job.status = { wav: null, failed: "download" };
      });
    return job;
  }
}
