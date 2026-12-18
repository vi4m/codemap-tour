import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { codeFrame, cueSource, type Cue } from "../shared/making-of";
import type { Scenario } from "../shared/model";
import type { api } from "./api";
import { highlight } from "./SourceCode";

export function CodeInsert({
  scenario,
  cue,
  request,
  progress,
  idea,
  pl,
  visible,
}: {
  scenario: Scenario;
  cue: Cue;
  request: typeof api;
  progress: number;
  idea: string;
  pl: boolean;
  visible: boolean;
}) {
  const { step, ref } = cueSource(scenario, cue);
  const { source, first, last } = codeFrame(step, ref, cue);
  const body = JSON.stringify({ ref: source, context: 0, limit: 6 });
  const [page, setPage] = useState<{ body: string; lines?: string[] }>();
  const pre = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    request<{ content: string }>("/source", {
      method: "POST",
      body,
      signal: controller.signal,
    })
      .then(({ content }) => {
        if (controller.signal.aborted) return;
        // Trim only shared indentation. Blank lines still have a source number.
        const lines = content.split("\n");
        const indent = Math.min(
          ...lines
            .filter((line) => line.trim())
            .map((line) => line.search(/\S/)),
        );
        setPage({ body, lines: lines.map((line) => line.slice(indent)) });
      })
      .catch(() => {
        if (!controller.signal.aborted) setPage({ body });
      });
    return () => controller.abort();
  }, [body, request]);
  const lines = page?.body === body ? page.lines : undefined;
  useLayoutEffect(() => {
    const box = pre.current;
    if (!box || !visible) return;
    const mark = box.querySelector<HTMLElement>(".mo-key");
    box.scrollTop = mark
      ? mark.offsetTop - (box.clientHeight - mark.offsetHeight) / 2
      : 0;
  }, [lines, first, visible]);
  return (
    <div className="mo-code" data-visual="code">
      <div className="mo-code-title">{idea}</div>
      <div className="mo-snippet">
        <div className="mo-file">
          <span>{ref.path.split("/").at(-1)}</span>
          <span>
            L{source.startLine}–{source.endLine}
          </span>
        </div>
        <pre ref={pre}>
          {lines
            ? lines.map((line, i) => {
                const n = source.startLine + i;
                const active = first !== undefined && n >= first && n <= last!;
                return (
                  <div
                    key={n}
                    data-line={n}
                    className={
                      active
                        ? "mo-key"
                        : first === undefined
                          ? ""
                          : "mo-context"
                    }
                  >
                    {active && (
                      <i
                        aria-hidden
                        style={{ transform: "scaleX(" + progress + ")" }}
                      />
                    )}
                    <span aria-hidden className="mo-number">
                      {n}
                    </span>
                    <code>{highlight(line)}</code>
                  </div>
                );
              })
            : page?.body !== body
              ? "…"
              : pl
                ? "Nie udało się odczytać fragmentu."
                : "Excerpt unavailable."}
        </pre>
      </div>
    </div>
  );
}
