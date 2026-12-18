import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import type { Runtime } from "./voice-install";
import type { Downloadable } from "../shared/voices";

// Serialize playback and its one-cue lookahead. Keep at most one model resident.
export class SpeechWorker {
  private current?: {
    key: string;
    child: ChildProcessWithoutNullStreams;
    lines: ReturnType<typeof createInterface>;
  };
  private idle?: NodeJS.Timeout;
  private queue = Promise.resolve();
  close() {
    clearTimeout(this.idle);
    this.current?.lines.close();
    this.current?.child.kill();
    this.current = undefined;
  }
  speak(
    runtime: Runtime,
    id: Downloadable,
    lang: string,
    voice: string,
    text: string,
  ) {
    const job = this.queue.then(() => this.run(runtime, id, lang, voice, text));
    this.queue = job.then(
      () => {},
      () => this.close(),
    );
    return job;
  }
  private async run(
    runtime: Runtime,
    id: Downloadable,
    lang: string,
    voice: string,
    text: string,
  ) {
    clearTimeout(this.idle);
    const key = id + ":" + lang;
    if (
      !this.current ||
      this.current.key !== key ||
      this.current.child.exitCode !== null ||
      this.current.child.signalCode
    ) {
      this.close();
      const child = spawn(
        runtime.python,
        [
          "-I",
          "-u",
          runtime.worker,
          id,
          runtime.directory,
          runtime.codec,
          lang,
        ],
        {
          cwd: runtime.directory,
          env: {
            PATH: "/usr/bin:/bin",
            HOME: runtime.directory,
            TMPDIR: process.env.TMPDIR,
            HF_HUB_OFFLINE: "1",
            HF_HUB_DISABLE_TELEMETRY: "1",
            TOKENIZERS_PARALLELISM: "false",
            OMP_NUM_THREADS: "4",
          },
          stdio: "pipe",
        },
      );
      child.stderr.resume();
      child.stdin.on("error", () => child.kill());
      this.current = {
        key,
        child,
        lines: createInterface({ input: child.stdout }),
      };
    }
    const { child, lines } = this.current;
    const wav = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => fail(), 90000);
      function clear() {
        clearTimeout(timer);
        child.off("error", fail);
        child.off("exit", fail);
        lines.off("line", read);
      }
      function fail() {
        clear();
        reject(new Error("Local synthesis failed."));
      }
      function read(data: string) {
        if (!data.startsWith("UklGR") || data.length > 1400000) return fail();
        clear();
        resolve(data);
      }
      child.once("error", fail);
      child.once("exit", fail);
      lines.once("line", read);
      child.stdin.write(JSON.stringify({ voice, text }) + "\n");
    });
    this.idle = setTimeout(() => this.close(), 90000).unref();
    return wav;
  }
}
