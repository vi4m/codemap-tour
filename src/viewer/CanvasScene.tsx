import { useId, useLayoutEffect, useMemo, useRef } from "react";
import type { Scene } from "../shared/making-of";

const gold = "#ffcc78";
const palette = [
  "#92b9ea",
  "#58d1c5",
  "#b8a0ff",
  "#ffae6a",
  "#f78daa",
  "#b1d780",
];
type Point = { x: number; y: number };

function diagram({ items, canvas }: Scene) {
  const links =
    canvas?.links ?? items.slice(1).map((_, i) => ({ from: i + 1, to: i + 2 }));
  // Authors number nodes in topological order. Siblings share a row.
  const depth: number[] = [];
  const rows: number[][] = [];
  for (let id = 1; id <= items.length; id++) {
    const incoming = links.filter((edge) => edge.to === id);
    const rank = Math.max(0, ...incoming.map((edge) => depth[edge.from] + 1));
    depth[id] = rank;
    (rows[rank] ??= []).push(id);
  }
  return { links, rows, depth };
}

function connect(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  active: boolean,
  progress: number,
) {
  const [start, ...rest] = points;
  const end = points.at(-1)!;
  const lengths = rest.map((p, i) =>
    Math.hypot(p.x - points[i].x, p.y - points[i].y),
  );
  const length = lengths.reduce((sum, n) => sum + n, 0);
  ctx.strokeStyle = ctx.fillStyle = active ? gold : "#5984a6";
  ctx.lineWidth = active ? 2 : 1.5;
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  for (const p of rest) ctx.lineTo(p.x, p.y);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(end.x - 4, end.y - 6);
  ctx.lineTo(end.x, end.y);
  ctx.lineTo(end.x + 4, end.y - 6);
  ctx.fill();
  if (!active) return;
  let distance = length * progress;
  for (const [i, n] of lengths.entries()) {
    if (distance > n) {
      distance -= n;
      continue;
    }
    const a = points[i],
      b = rest[i],
      t = n ? distance / n : 0;
    const x = a.x + (b.x - a.x) * t,
      y = a.y + (b.y - a.y) * t;
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.fillStyle = "#ffcc7836";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.fillStyle = gold;
    ctx.fill();
    break;
  }
}

function strip(
  ctx: CanvasRenderingContext2D,
  width: number,
  weights: number[],
  focus: number,
  progress: number,
) {
  const total = weights.reduce((sum, n) => sum + n, 0);
  const span = width - 20;
  let x = 10,
    marker = x;
  weights.forEach((value, i) => {
    const w = span * (value / total);
    ctx.fillStyle = palette[i];
    ctx.globalAlpha = i + 1 > focus ? 0.25 : 1;
    ctx.fillRect(x, 21, w, 23);
    if (i + 1 === focus) marker = x + w * progress;
    x += w;
  });
  ctx.globalAlpha = 1;
  ctx.fillStyle = gold;
  ctx.fillRect(marker - 1, 12, 2, 41);
  ctx.beginPath();
  ctx.arc(marker, 11, 5, 0, Math.PI * 2);
  ctx.fill();
}

export function CanvasScene({
  scene,
  cueIndex,
  fraction,
}: {
  scene: Scene;
  cueIndex: number;
  fraction: number;
}) {
  const nodeId = useId();
  const surface = useRef<HTMLCanvasElement>(null);
  const draw = useRef<((f: number) => void) | null>(null);
  const { items, cues } = scene;
  const focus = cues[cueIndex].focus;
  const previous = cues[cueIndex - 1]?.focus;
  const weights = scene.canvas?.weights;
  const { links, rows, depth } = useMemo(() => diagram(scene), [scene]);

  useLayoutEffect(() => {
    const canvas = surface.current!;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const nodes = Array.from(
      canvas.parentElement!.querySelectorAll<HTMLElement>("[data-node]"),
    );
    let current = 0;
    const resize = () => {
      const bounds = canvas.getBoundingClientRect();
      const { width, height } = bounds;
      if (!width || !height) return;
      const scale = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      ctx.setTransform(
        canvas.width / width,
        0,
        0,
        canvas.height / height,
        0,
        0,
      );
      const boxes = new Map(
        nodes.map((el) => [
          Number(el.dataset.node),
          el.getBoundingClientRect(),
        ]),
      );
      const paths = weights
        ? []
        : links
            .map(({ from, to }) => {
              const a = boxes.get(from)!,
                b = boxes.get(to)!;
              const x = a.left - bounds.left + a.width / 2,
                y = a.bottom - bounds.top;
              const u = b.left - bounds.left + b.width / 2,
                v = b.top - bounds.top - 2;
              const points = [
                { x, y },
                { x, y: y + 10 },
              ];
              if (depth[to] - depth[from] > 1) {
                const side = x + u > width ? width - 10 : 10;
                points.push({ x: side, y: y + 10 }, { x: side, y: v - 10 });
              }
              points.push({ x: u, y: v - 10 }, { x: u, y: v });
              const active =
                to === focus &&
                (from === previous ||
                  !links.some((l) => l.from === previous && l.to === focus));
              return { points, active };
            })
            .sort((a, b) => Number(a.active) - Number(b.active));
      draw.current = (f) => {
        current = f;
        const progress = motion.matches ? 1 : f;
        ctx.clearRect(0, 0, width, height);
        if (weights) strip(ctx, width, weights, focus, progress);
        else {
          for (const path of paths)
            connect(ctx, path.points, path.active, progress);
          const box = boxes.get(focus)!;
          ctx.fillStyle = gold;
          ctx.fillRect(
            box.left - bounds.left + 10,
            box.bottom - bounds.top - 3,
            (box.width - 20) * progress,
            2,
          );
        }
      };
      draw.current(current);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    for (const node of nodes) observer.observe(node);
    motion.addEventListener("change", resize);
    window.addEventListener("resize", resize);
    resize();
    return () => {
      draw.current = null;
      observer.disconnect();
      motion.removeEventListener("change", resize);
      window.removeEventListener("resize", resize);
    };
  }, [weights, focus, previous, links, depth]);
  // One clock for speech, captions and drawing. Rebuild a frame directly after a seek.
  useLayoutEffect(() => draw.current?.(fraction), [fraction, cueIndex]);
  const label = (id: number) => (
    <div
      key={id}
      data-node={id}
      role="group"
      aria-label={items[id - 1]}
      aria-flowto={
        weights
          ? undefined
          : links
              .filter((edge) => edge.from === id)
              .map((edge) => nodeId + "-" + edge.to)
              .join(" ") || undefined
      }
      id={nodeId + "-" + id}
      aria-current={id === focus ? "step" : undefined}
    >
      <span style={weights ? { color: palette[id - 1] } : undefined}>{id}</span>
      {items[id - 1]}
    </div>
  );
  return (
    <div
      data-visual="canvas"
      className={weights ? "mo-canvas weighted" : "mo-canvas"}
    >
      <canvas ref={surface} aria-hidden="true" />
      {weights
        ? items.map((_, i) => label(i + 1))
        : rows.map((row, i) => (
            <div className="mo-rank" key={i}>
              {row.map(label)}
            </div>
          ))}
    </div>
  );
}
