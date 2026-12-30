import { expect, test } from "@playwright/test";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fixture } from "./helpers";

test("conversation-panel app bridge renders the reader and keeps the selected code in sync", async ({
  page,
}) => {
  test.setTimeout(160000);
  execFileSync(process.execPath, ["scripts/build.mjs"]);
  const f = await fixture();
  const client = new Client({ name: "tour-browser-test", version: "1" });
  try {
    await f.write(
      "src/value.ts",
      "export function answer() {\n  return 1;\n}\n",
    );
    await f.write(
      "src/worker.ts",
      "// Context\n".repeat(50) + "export function work() {\n  return 3;\n}\n",
    );
    const base = await f.commit("base");
    await f.write(
      "src/value.ts",
      "export function answer() {\n  return 2;\n}\n",
    );
    await f.write(
      "src/result.ts",
      "export interface ExportResult {\n  total: number;\n}\n",
    );
    const config = JSON.parse(
      await readFile("plugins/codemap-tour/test-mcp.json", "utf8"),
    );
    await client.connect(
      new StdioClientTransport({
        ...config.mcpServers["codemap-tour"],
        env: {
          ...(process.env as Record<string, string>),
          ...config.mcpServers["codemap-tour"].env,
          CODEMAP_TOUR_DATA_DIR: `${f.root}/tour-data`,
        },
        stderr: "pipe",
      }),
    );
    const citation = { path: "src/value.ts", startLine: 1, endLine: 3 };
    const published = await client.callTool({
      name: "tour_publish",
      _meta: { threadId: "browser-test-thread" },
      arguments: {
        repository: f.repo,
        title: "A code tour",
        makingOf: {
          title: "A new value",
          language: "en",
          scenes: [
            {
              title: "Pick the worker",
              visual: "selection",
              items: ["Input", "Worker"],
              cues: [
                {
                  text: "The first row is selected, but the operation applies to the second row.",
                  stop: 2,
                  fragment: 2,
                  focus: 2,
                  selected: [1],
                },
                {
                  text: "Now check the first value.",
                  stop: 1,
                  side: "before",
                  focus: 1,
                  selected: [1],
                },
              ],
            },
            {
              title: "Look at the return",
              visual: "code",
              items: ["Result"],
              cues: [
                { text: "The result changes.", focus: 1, stop: 1 },
                {
                  text: "Follow the worker.",
                  focus: 1,
                  stop: 2,
                  fragment: 2,
                  highlight: { startLine: 51, endLine: 52 },
                },
              ],
            },
            {
              title: "Choose an output",
              visual: "canvas",
              items: ["Worker", "Success", "Retry"],
              canvas: {
                links: [
                  { from: 1, to: 2 },
                  { from: 1, to: 3 },
                ],
              },
              cues: [
                { text: "Start at the worker.", focus: 1, stop: 2 },
                {
                  text: "The worker can retry.",
                  focus: 3,
                  stop: 2,
                  fragment: 2,
                },
              ],
            },
            {
              title: "Time spent",
              visual: "canvas",
              items: ["Queue · 3 s", "Work · 1 s"],
              canvas: { weights: [3, 1] },
              cues: [
                { text: "Wait in the queue.", focus: 1, stop: 1 },
                { text: "Run the worker.", focus: 2, stop: 2 },
              ],
            },
            {
              title: "Compare actual results",
              visual: "remotion",
              remotion: { layout: "cards", details: ["value: 1", "value: 2"] },
              items: ["Before", "After"],
              cues: [
                {
                  text: "The earlier value is one.",
                  section: "service",
                  focus: 1,
                  stop: 1,
                  side: "before",
                },
                { text: "The new value is two.", focus: 2, stop: 1 },
              ],
            },
            {
              title: "Focus on one result",
              visual: "remotion",
              remotion: {
                layout: "spotlight",
                details: ["value: 1", "value: 2"],
              },
              items: ["Before", "After"],
              cues: [
                { text: "Only the new result is in view.", focus: 2, stop: 1 },
              ],
            },
          ],
        },
        taskContext: {
          goal: "Explain the changed return value.",
          changes: ["One becomes two."],
          additions: ["A line comment."],
          approach: ["Compare captured versions."],
        },
        introduction: {
          orientation: {
            summary: "Where the new result type fits in the application.",
            directories: [
              {
                path: "src",
                purpose:
                  "The worker calculates a value; the shared result type describes what the API returns.",
              },
            ],
            files: [
              {
                source: { path: "src/result.ts", startLine: 1, endLine: 3 },
                change: "added",
                purpose: "Shared export result.",
                integration: "The API and worker agree on the result shape.",
              },
              {
                source: citation,
                change: "modified",
                purpose: "Return the updated value.",
                integration: "Its output feeds the existing worker flow.",
              },
            ],
          },
          glossary: {
            summary: "Know the result type before tracing behavior.",
            entries: [
              {
                name: "ExportResult",
                kind: "interface",
                responsibility: "Describes the completed result.",
                collaboration: "The worker fills total; API consumers read it.",
                source: { path: "src/result.ts", startLine: 1, endLine: 3 },
              },
              {
                name: "answer",
                kind: "function",
                isNew: false,
                responsibility: "Returns a number.",
                collaboration: "It is called by the existing workflow.",
                source: citation,
              },
            ],
          },
        },
        stops: [
          {
            label: "One became two",
            detail: "The value changed.",
            explanation:
              "The captured after version returns two. This avoids reading a later working-tree edit as if it belonged to the original change.",
            before: { ...citation, revision: base },
            after: citation,
            happyPath: [{ side: "after", startLine: 2, endLine: 2 }],
            comments: [
              {
                side: "after",
                startLine: 1,
                text: "Function signature; outside the essential return.",
              },
              {
                side: "after",
                startLine: 2,
                text: "Two is returned immediately; no mutation is performed.",
              },
            ],
          },
          {
            label: "Return value",
            detail: "Look at the new return.",
            before: [
              { ...citation, revision: base },
              {
                path: "src/worker.ts",
                revision: base,
                startLine: 51,
                endLine: 53,
              },
            ],
            after: [
              citation,
              { path: "src/worker.ts", startLine: 51, endLine: 53 },
            ],
            happyPath: [
              { side: "after", path: "src/value.ts", startLine: 2, endLine: 2 },
              {
                side: "after",
                path: "src/worker.ts",
                startLine: 52,
                endLine: 52,
              },
            ],
            comments: [
              {
                side: "after",
                path: "src/worker.ts",
                startLine: 52,
                text: "Worker result belongs to this same logical change.",
              },
            ],
          },
        ],
      },
    });
    expect(published.isError).not.toBeTruthy();
    const tools = await client.listTools();
    const resourceUri = (
      tools.tools.find((tool) => tool.name === "tour_open")!._meta?.ui as {
        resourceUri: string;
      }
    ).resourceUri;
    const resource = await client.readResource({ uri: resourceUri });
    const entry = resource.contents[0];
    if (!("text" in entry)) throw new Error("Expected an HTML resource.");
    // Match the native panel: direct data: and blob: video sources are blocked.
    const html = entry.text.replace(
      "<head>",
      `<head><meta http-equiv="Content-Security-Policy" content="media-src 'self'; img-src 'self' data:">`,
    );
    const host = await build({
      entryPoints: ["tests/tour-plugin-host.ts"],
      bundle: true,
      platform: "browser",
      format: "iife",
      target: "chrome114",
      write: false,
    });
    let routedThread = "browser-test-thread";
    let speechCalls = 0;
    let choice = { model: "wilga", voice: "emma" };
    const picks = ["wilga", "reverb", "supertonic", "piper"];
    const names = ["Wilga PL + EN", "Reverb-TTS", "Supertonic 3", "Piper"];
    const voices = [
      ["emma", "james"],
      ["pl_male_standard"],
      ["F2", "F5"],
      ["Lessac"],
    ];
    let downloaded = false;
    let captions = true;
    await page.route("**/tour-test-mcp", async (route) => {
      const params = route.request().postDataJSON();
      if (params.name === "tour_voice_settings") {
        choice = params.arguments.choice ?? choice;
        captions = params.arguments.captions ?? captions;
        const models = picks.map((id, i) => ({
          id,
          name: names[i],
          voices: voices[i],
          mb: [48, 1115, 401, 63][i],
          installed: id === "supertonic" && downloaded,
        }));
        await route.fulfill({
          json: {
            content: [],
            structuredContent: { models, choice, saved: {}, captions },
          },
        });
        return;
      }
      if (params.name === "tour_narrate") {
        if (params.arguments.downloadOnly) downloaded = true;
        speechCalls++;
        await route.fulfill({
          json: { content: [], structuredContent: { wav: null } },
        });
        return;
      }
      if (routedThread === "legacy-backend") {
        const result = await client.callTool({
          ...params,
          _meta: { threadId: "browser-test-thread" },
        });
        const legacy = {
          ...result,
          structuredContent: { tour: (result.structuredContent as any)?.tour },
        };
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(legacy),
        });
        return;
      }
      const result = await client.callTool({
        ...params,
        _meta: { threadId: routedThread },
      });
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(result),
      });
    });
    await page.route("**/tour-test-host", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html",
        body: '<!doctype html><iframe sandbox="allow-scripts" style="width:660px;height:850px;border:0"></iframe>',
      }),
    );
    await page.goto("/tour-test-host");
    await page.evaluate((value) => {
      (window as any).tourHtml = value;
    }, html);
    await page.addScriptTag({ content: host.outputFiles[0].text });
    const reader = page.frameLocator("iframe");
    await expect(
      reader.getByRole("region", { name: "Code tour" }),
    ).toBeVisible();
    const film = reader.getByRole("region", { name: "Making of" });
    await expect(film).toBeVisible();
    await expect(film.locator(".current")).toHaveText(/Worker/);
    await expect(film.locator(".selected")).toHaveText("Input");
    const cc = film.getByRole("button", { name: "Captions during narration" });
    await cc.click();
    await expect(film.locator(".mo-sub")).toBeHidden();
    await cc.click();
    await expect(film.locator(".mo-sub")).toBeVisible();
    const photo = await page.locator("iframe").screenshot();
    await writeFile(f.repo + "/capture.png", photo);
    const tourId = (published.structuredContent as { tourId: string }).tourId;
    const attach = (files: unknown[]) =>
      client.callTool({
        name: "tour_attach_media",
        _meta: { threadId: "browser-test-thread" },
        arguments: { tourId, files },
      });
    expect(
      (
        await attach([
          {
            path: "capture.png",
            scene: 1,
            cue: 1,
            alt: "Example table",
            annotations: [
              { x: 0.1, y: 0.4, width: 0.8, height: 0.1, label: "SID 18432" },
            ],
          },
        ])
      ).isError,
    ).not.toBeTruthy();
    await expect(film.locator(".mo-enlarge img")).toBeVisible();
    await expect(film.locator(".mo-row-mark")).toHaveText("SID 18432");
    await expect(film.locator(".mo-row-mark")).toHaveCSS("opacity", "1");
    await film.getByRole("button", { name: "Expand application view" }).click();
    const marked = reader.getByRole("dialog").locator(".mo-row-mark");
    await expect(marked).toBeVisible();
    const offset = await marked.evaluate((el) => {
      const image = el
        .parentElement!.querySelector("img")!
        .getBoundingClientRect();
      return (
        (el.getBoundingClientRect().top +
          el.getBoundingClientRect().height / 2 -
          image.top) /
        image.height
      );
    });
    expect(offset).toBeCloseTo(0.45, 2);
    await expect(
      reader.getByRole("dialog").getByRole("img", { name: "Example table" }),
    ).toBeVisible();
    await reader.getByRole("button", { name: "Close preview" }).click();

    // A screenshot follows the film clock through expansion and the next cue.
    await film.getByRole("button", { name: "Mute", exact: true }).click();
    await film.locator(".mo-play").click();
    await film.locator(".mo-enlarge").first().click();
    await expect(film).toHaveAttribute("data-playing", "true");
    const expandedFilm = film.getByRole("dialog");
    await expandedFilm
      .getByRole("button", { name: "Next", exact: true })
      .click();
    await expect(expandedFilm.locator("output")).toHaveText(/^2 /);
    await expect(film).toHaveAttribute("data-playing", "true");
    await expandedFilm.locator(".mo-play").click();
    await expect(film).toHaveAttribute("data-playing", "false");
    await expandedFilm
      .getByRole("button", { name: "Previous", exact: true })
      .click();
    await expandedFilm.locator(".mo-play").click();
    await expandedFilm.getByRole("button", { name: "Close preview" }).click();
    await expect(film).toHaveAttribute("data-playing", "true");
    await film.locator(".mo-play").click();
    await film.locator(".mo-strip button").first().click();
    await film.getByRole("button", { name: "Mute", exact: true }).click();

    // Two seconds of VP8, first red then blue. Seek while the narration is paused.
    await writeFile(
      f.repo + "/click.webm",
      await readFile("tests/fixtures/click.webm"),
    );
    const video = await attach([
      { path: "click.webm", scene: 1, cue: 1, alt: "Click preview" },
    ]);
    expect(video.isError).not.toBeTruthy();
    const preview = film.locator(".mo-enlarge canvas");
    const pixel = (loc: typeof preview) =>
      loc.evaluate((el: HTMLCanvasElement) => {
        const [r, , b] = el.getContext("2d")!.getImageData(4, 4, 1, 1).data;
        return r - b;
      });
    await expect.poll(() => pixel(preview)).toBeGreaterThan(180);
    await film.getByRole("button", { name: "Expand application view" }).click();
    const full = reader.getByRole("dialog");
    await full.getByRole("slider").fill("0.8");
    await expect.poll(() => pixel(full.locator("canvas"))).toBeLessThan(-180);
    await reader.getByRole("button", { name: "Close preview" }).click();
    await expect.poll(() => pixel(preview)).toBeGreaterThan(180);
    await attach([]);
    await expect(film.locator(".current")).toHaveText(/Worker/);
    const openVoices = film.getByRole("button", { name: "Choose voice" });
    await openVoices.click();
    const dialog = reader.getByRole("dialog", { name: "Narration settings" });
    await expect(dialog.locator(".mv-picks button span")).toHaveText([
      "Wilga PL + EN · Emma",
      "Reverb-TTS · Standard PL",
      "Supertonic 3 · F2",
      "Piper · Lessac",
    ]);
    await dialog.getByRole("button", { name: /Supertonic/ }).click();
    await expect(dialog.getByLabel("Voice", { exact: true })).toHaveValue("F2");
    await dialog.getByLabel("Voice", { exact: true }).selectOption("F5");
    await expect(film.locator(".mv-open")).toContainText("F5");
    expect(speechCalls).toBe(0);
    await dialog.getByRole("button", { name: /Download ·/ }).click();
    await expect(
      dialog.getByRole("button", { name: /Supertonic/ }),
    ).toContainText("Downloaded");
    await dialog.getByRole("button", { name: /Wilga/ }).click();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(openVoices).toContainText("Emma");
    // A native <img> would loop the WebP even while the player is idle.
    // Exercise the same path as an embedded host without ImageDecoder.
    await film.evaluate(() => {
      Object.defineProperty(window, "ImageDecoder", {
        value: undefined,
        configurable: true,
      });
    });
    await writeFile(
      f.repo + "/start.webp",
      await readFile("tests/fixtures/start.webp"),
    );
    const animation = await attach([
      { path: "start.webp", scene: 1, cue: 1, alt: "Paused capture" },
    ]);
    expect(animation.isError).not.toBeTruthy();
    await expect.poll(() => pixel(preview)).toBeGreaterThan(180);
    await page.waitForTimeout(500);
    await expect(film).toHaveAttribute("data-playing", "false");
    expect(await pixel(preview)).toBeGreaterThan(180);
    expect(speechCalls).toBe(1);
    await film.getByRole("button", { name: "Play", exact: true }).click();
    await expect(film).toHaveAttribute("data-audio", "captions");
    await expect.poll(() => pixel(preview)).toBeLessThan(-180);
    await film.getByRole("button", { name: /Show code/ }).click();
    await expect(
      reader.locator(".cm-tour-focus").filter({ hasText: "return 3" }),
    ).toBeVisible();
    await reader.getByRole("button", { name: "Making of" }).click();
    await expect(film).toHaveAttribute("data-playing", "true");
    await film.getByRole("button", { name: "Pause" }).click();
    await expect.poll(() => pixel(preview)).toBeLessThan(-180);
    await attach([]);
    await expect(film.locator(".current")).toHaveText(/Worker/);
    await film.getByRole("button", { name: "Next", exact: true }).click();
    await film.getByRole("button", { name: /Show code/ }).click();
    await expect(
      reader.locator(".cm-tour-focus").filter({ hasText: "return 1" }),
    ).toBeVisible();
    await reader.getByRole("button", { name: "Making of" }).click();
    await film.getByRole("button", { name: /02 · Look/ }).click();
    const insert = film.locator('.mo-art[aria-hidden="false"] .mo-code');
    await expect(insert.locator("pre")).toContainText("return 2");
    await expect(insert.locator(".mo-key")).toHaveAttribute("data-line", "2");
    await expect(insert.locator(".mo-context")).toHaveCount(2);
    await expect(insert.locator(".mo-file")).toContainText("value.ts");
    await film.getByRole("button", { name: "Next", exact: true }).click();
    await expect(insert.locator(".mo-key")).toHaveCount(2);
    await expect(insert.locator(".mo-key").last()).toContainText("return 3");
    await expect(insert.locator(".mo-file")).toContainText("worker.ts");
    await film.getByRole("button", { name: "Previous", exact: true }).click();
    await expect(insert.locator(".mo-key")).toContainText("return 2");
    await film.getByRole("button", { name: /03 · Choose/ }).click();
    const canvas = film.locator("canvas");
    const frame = () =>
      canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
    await expect(canvas).toBeVisible();
    await expect(film.locator(".mo-rank")).toHaveCount(2);
    await film.getByRole("button", { name: "Next", exact: true }).click();
    await expect(film.locator("[data-node][aria-current]")).toContainText(
      "Retry",
    );
    const parent = film.locator('[data-node="1"]');
    await expect(parent).toHaveAttribute("aria-flowto", /-2 .*?-3$/);
    const start = await frame();
    await film.getByRole("button", { name: "Mute", exact: true }).click();
    await film.getByRole("button", { name: "Play", exact: true }).click();
    await expect.poll(frame).not.toBe(start);
    await film.getByRole("button", { name: "Pause" }).click();
    const paused = await frame();
    await film.getByRole("button", { name: /Show code/ }).click();
    await expect(
      reader.locator(".cm-tour-focus").filter({ hasText: "return 3" }),
    ).toBeVisible();
    await reader.getByRole("button", { name: "Making of" }).click();
    await expect.poll(frame).toBe(paused);
    await film.getByRole("button", { name: /04 · Time/ }).click();
    const stripColors = () =>
      canvas.evaluate((el: HTMLCanvasElement) => {
        const ctx = el.getContext("2d")!;
        return [0.7, 0.8].map((x) =>
          Array.from(ctx.getImageData(el.width * x, el.height / 2, 1, 1).data),
        );
      });
    await expect.poll(stripColors).toEqual([
      [146, 185, 234, 255],
      [expect.any(Number), expect.any(Number), expect.any(Number), 64],
    ]);
    await film.getByRole("button", { name: "Next", exact: true }).click();
    await expect.poll(stripColors).toEqual([
      [146, 185, 234, 255],
      [88, 209, 197, 255],
    ]);
    await film.getByRole("button", { name: /05 · Compare/ }).click();
    const cards = film.locator('[data-visual="remotion"]');
    const activeCard = cards.locator('[aria-current="true"]');
    await expect(cards.locator(".mo-remotion-card")).toHaveCount(2);
    await expect(cards.locator(".mo-remotion-tiles")).toHaveCSS(
      "display",
      "grid",
    );
    await expect
      .poll(() =>
        cards
          .locator(".mo-remotion-card")
          .evaluateAll((items) =>
            items.map((item) => (item as HTMLElement).offsetTop),
          ),
      )
      .toEqual([14, 14]);
    await expect(activeCard).toContainText("value: 1");
    const skipIntro = film.getByRole("button", {
      name: "Skip service introduction",
    });
    await skipIntro.click();
    await expect(activeCard).toContainText("value: 2");
    await expect(skipIntro).toHaveCount(0);
    await film.getByRole("button", { name: "Previous", exact: true }).click();
    await expect(activeCard).toContainText("value: 1");
    await film.getByRole("button", { name: "Play", exact: true }).click();
    await expect
      .poll(
        async () => {
          const opacity = Number(
            await activeCard.evaluate((el: HTMLElement) => el.style.opacity),
          );
          return opacity > 0.65 && opacity < 1;
        },
        { intervals: [20], timeout: 2000 },
      )
      .toBe(true);
    await film.getByRole("button", { name: "Pause", exact: true }).click();
    const pausedTransform = await activeCard.evaluate(
      (el: HTMLElement) => el.style.transform,
    );
    await page.waitForTimeout(140);
    expect(
      await activeCard.evaluate((el: HTMLElement) => el.style.transform),
    ).toBe(pausedTransform);
    await film.getByRole("button", { name: "Next", exact: true }).click();
    await expect(activeCard).toContainText("value: 2");
    await film.getByRole("button", { name: /06 · Focus/ }).click();
    await expect(cards.locator(".mo-remotion-card")).toHaveCount(1);
    await expect(activeCard).toContainText("value: 2");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await film.getByRole("button", { name: /03 · Choose/ }).click();
    await film.getByRole("button", { name: "Next", exact: true }).click();
    const reduced = await frame();
    await film.getByRole("button", { name: "Play", exact: true }).click();
    await expect
      .poll(() =>
        film
          .locator(".mo-strip [aria-current] span")
          .evaluate((el) => parseFloat((el as HTMLElement).style.width)),
      )
      .toBeGreaterThan(5);
    expect(await frame()).toBe(reduced);
    await film.getByRole("button", { name: "Pause" }).click();
    const resizeFrame = (width: number) =>
      page
        .locator("iframe")
        .evaluate((el, w) => (el.style.width = w + "px"), width);
    await resizeFrame(330);
    await expect
      .poll(() => canvas.evaluate((el) => el.clientWidth))
      .toBeLessThan(330);
    await expect(film.locator("[aria-current][data-node]")).toContainText(
      "Retry",
    );
    await resizeFrame(660);
    await expect.poll(frame).toBe(reduced);
    await film.getByRole("button", { name: /02 · Look/ }).click();
    await expect(insert.locator(".mo-key i")).toHaveCSS("transform", "none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    // Record a real transition without requiring a test click inside the short dissolve.
    await film.evaluate((el) => {
      const state = { fade: false, sweep: false, back: false };
      (el as any).transitions = state;
      const observer = new MutationObserver(() => {
        const out = el.querySelector(".mo-outgoing");
        if (out?.querySelector(".mo-selection")) state.fade = true;
        const mark = el.querySelector<HTMLElement>(
          '.mo-art[aria-hidden="false"] .mo-key i',
        );
        if (mark && /^scaleX\(0\./.test(mark.style.transform))
          state.sweep = true;
        if (out?.querySelector(".mo-code")) {
          state.back = true;
          observer.disconnect();
        }
      });
      observer.observe(el, {
        subtree: true,
        attributes: true,
        childList: true,
      });
    });
    await film.getByRole("button", { name: "Previous", exact: true }).click();
    await film.getByRole("button", { name: "Play", exact: true }).click();
    await expect
      .poll(() => film.evaluate((el) => (el as any).transitions), {
        timeout: 15000,
      })
      .toEqual({ fade: true, sweep: true, back: true });
    await film.getByRole("button", { name: "Pause" }).click();
    await film.getByRole("button", { name: /02 · Look/ }).click();
    await film.getByRole("button", { name: "Skip to tour" }).click();
    await expect(
      reader.getByLabel("Change map", { exact: true }),
    ).toBeVisible();
    await expect(
      reader.getByLabel("Change map", { exact: true }),
    ).toContainText("src/");
    await expect(
      reader.getByLabel("Change map", { exact: true }),
    ).toContainText("Shared export result.");
    await expect(reader.locator(".cm-editor")).toHaveCount(0);
    await reader.getByRole("button", { name: "Play auto advance" }).click();
    await expect(
      reader.getByRole("button", { name: "Pause auto advance" }),
    ).toBeVisible();
    await reader.getByLabel("Change map", { exact: true }).hover();
    await page.mouse.wheel(0, 80);
    await expect(
      reader.getByRole("button", { name: "Play auto advance" }),
    ).toBeVisible();
    await expect(
      reader.getByRole("button", { name: "Diff", exact: true }),
    ).toBeDisabled();
    await expect
      .poll(() =>
        page.evaluate(() => (window as any).tourContext?.content?.[0]?.text),
      )
      .toContain("Code Tour introduction: Mapa zmian");
    await page
      .locator("iframe")
      .screenshot({ path: test.info().outputPath("change-map.png") });
    await reader
      .getByLabel("Change map", { exact: true })
      .getByRole("button", { name: /result.ts/ })
      .click();
    await expect(reader.getByLabel("Change map", { exact: true })).toBeHidden();
    await expect(reader.locator(".cm-content")).toContainText(
      "interface ExportResult",
    );
    await expect
      .poll(() =>
        page.evaluate(() => (window as any).tourContext?.content?.[0]?.text),
      )
      .toContain("src/result.ts:1-3");
    await reader
      .getByRole("button", { name: "Mapa zmian", exact: true })
      .click();
    await expect(
      reader.getByLabel("Change map", { exact: true }),
    ).toBeVisible();
    await reader.getByRole("button", { name: "Next step" }).click();
    await expect(
      reader.getByLabel("Concept glossary", { exact: true }),
    ).toBeVisible();
    await expect(
      reader.getByLabel("Concept glossary", { exact: true }),
    ).toContainText("ExportResult");
    await expect(
      reader.getByLabel("Concept glossary", { exact: true }),
    ).toContainText("Describes the completed result.");
    await expect(reader.locator(".cm-editor")).toHaveCount(0);
    await page
      .locator("iframe")
      .screenshot({ path: test.info().outputPath("concept-glossary.png") });
    await reader
      .getByRole("button", { name: "Open definition", exact: true })
      .click();
    await expect(reader.locator(".cm-content")).toContainText(
      "interface ExportResult",
    );
    await expect(reader.getByLabel("Step explanation")).toContainText(
      "ExportResult",
    );
    await reader
      .getByRole("button", { name: "Słownik pojęć", exact: true })
      .click();
    await expect(
      reader.getByLabel("Concept glossary", { exact: true }),
    ).toBeVisible();
    await reader
      .getByRole("button", {
        name: "Choose chapter: Słownik pojęć",
        exact: true,
      })
      .click();
    await reader
      .getByRole("menuitem")
      .filter({ hasText: "Mapa zmian" })
      .click();
    await expect(
      reader.getByLabel("Change map", { exact: true }),
    ).toBeVisible();
    await reader
      .getByRole("button", { name: "Choose chapter: Mapa zmian", exact: true })
      .click();
    await reader
      .getByRole("menuitem")
      .filter({ hasText: "Słownik pojęć" })
      .click();
    await expect(
      reader.getByLabel("Concept glossary", { exact: true }),
    ).toBeVisible();
    await reader.getByRole("button", { name: "Chapters", exact: true }).click();
    await expect(reader.getByRole("menuitem").nth(0)).toContainText(
      "Mapa zmian",
    );
    await expect(reader.getByRole("menuitem").nth(1)).toContainText(
      "Słownik pojęć",
    );
    await reader.getByRole("button", { name: "Chapters", exact: true }).click();
    await reader.getByRole("button", { name: "Next step" }).click();
    await expect(
      reader.locator(".cm-tour-focus").filter({ hasText: "return 2" }),
    ).toHaveCount(1);
    await expect(reader.locator(".tour-note")).toContainText("One became two");
    await expect(reader.getByLabel("Source directory")).toHaveText(
      "src/value.ts",
    );
    await expect(
      reader.getByLabel("Line comments", { exact: true }),
    ).toContainText("2 comments");
    await expect(reader.getByLabel("Overall task context")).toHaveCount(0);
    await reader
      .getByRole("button", { name: "Task context", exact: true })
      .hover();
    await expect(reader.getByLabel("Overall task context")).toContainText(
      "Compare captured versions.",
    );
    await reader
      .getByRole("button", { name: "Task context", exact: true })
      .click();
    await reader
      .getByRole("button", { name: "Happy Path", exact: true })
      .hover();
    await expect(reader.getByLabel("Overall task context")).toBeVisible();
    await reader.getByRole("button", { name: "Close task context" }).click();
    await expect(
      reader.getByRole("button", { name: "Happy Path", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
    await expect(reader.locator(".cm-happy-dim")).toHaveCount(0);
    await reader
      .getByRole("button", { name: "Happy Path", exact: true })
      .click();
    await expect(reader.locator(".cm-happy-dim").first()).toBeVisible();
    await expect(
      reader.locator(".cm-tour-focus").filter({ hasText: "return 2" }),
    ).not.toHaveClass(/cm-happy-dim/);
    await expect(
      reader.locator(".cm-tour-focus").filter({ hasText: "export function" }),
    ).toHaveClass(/cm-happy-dim/);
    await expect(
      reader.getByRole("button", { name: "Comment on line 1", exact: true }),
    ).toBeVisible();
    await reader
      .getByRole("button", { name: "Happy Path visual options" })
      .click();
    await reader
      .getByRole("menuitemradio", { name: "Blur", exact: true })
      .click();
    await expect(reader.locator(".cm-happy-blur").first()).toBeVisible();
    await reader
      .getByRole("button", { name: "Happy Path visual options" })
      .click();
    await reader.getByRole("menuitemradio", { name: "Hide with gaps" }).click();
    await expect(reader.locator(".cm-happy-gap").first()).toContainText(
      "hidden",
    );
    await expect(reader.locator(".cm-tour-focus")).toContainText("return 2");
    await reader.locator(".cm-happy-gap").first().getByRole("button").click();
    await expect(
      reader.getByRole("button", { name: "Happy Path", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
    await expect(reader.locator(".cm-happy-gap")).toHaveCount(0);
    const note = reader.getByLabel("Step explanation");
    const noteBox = await note.boundingBox();
    const handle = await reader
      .getByRole("button", { name: "Move guide note" })
      .boundingBox();
    if (!noteBox || !handle)
      throw new Error("Expected a draggable guide note.");
    await page.mouse.move(handle.x + 40, handle.y + 10);
    await page.mouse.down();
    await page.mouse.move(
      handle.x + 40 + (28 - noteBox.x),
      handle.y + 10 + (358 - noteBox.y),
      {
        steps: 8,
      },
    );
    await page.mouse.up();
    expect((await note.boundingBox())!.x).toBeLessThan(100);
    await expect(
      note.getByText("The captured after version returns two.", {
        exact: false,
      }),
    ).not.toBeVisible();
    await note.getByText("Read more", { exact: true }).click();
    await expect(note).toContainText(
      "This avoids reading a later working-tree edit",
    );
    const positionBeforeSelect = await note.boundingBox();

    await expect(
      reader.getByRole("button", { name: "Comment on line 2", exact: true }),
    ).toBeVisible();
    await reader
      .locator(".cm-line")
      .filter({ hasText: "return 2" })
      .hover({ position: { x: 75, y: 12 } });
    await expect(reader.getByRole("tooltip")).toContainText(
      "no mutation is performed",
    );
    await reader
      .getByRole("tooltip")
      .getByRole("button", { name: "Discuss this line" })
      .click();
    await expect(reader.getByLabel("Discuss selected code")).toContainText(
      "L2",
    );
    await expect(note).toBeVisible();
    expect(
      Math.abs((await note.boundingBox())!.x - positionBeforeSelect!.x),
    ).toBeLessThan(2);
    await expect(
      reader.getByLabel("Question about selected lines"),
    ).toHaveValue("Explain me this more");
    await reader
      .getByLabel("Question template")
      .selectOption("explain me step by step how it works");
    await expect(
      reader.getByLabel("Question about selected lines"),
    ).toHaveValue("explain me step by step how it works");
    await reader
      .getByLabel("Question template")
      .selectOption("Is that really needed?");
    await expect(
      reader.getByLabel("Question about selected lines"),
    ).toHaveValue("Is that really needed?");
    await page.locator("iframe").screenshot({
      path: test.info().outputPath("guide-and-line-discussion.png"),
    });

    await reader
      .getByLabel("Question about selected lines")
      .fill("Why is this an immediate return?");
    await reader
      .getByRole("button", { name: "Discuss in Codex", exact: true })
      .click();
    await expect
      .poll(() => page.evaluate(() => (window as any).tourRawMessage))
      .toMatchObject({
        _meta: { "openai/message": { target: "active", send: false } },
      });
    await expect
      .poll(() =>
        page.evaluate(() => (window as any).tourRawMessage?.content[0].text),
      )
      .toContain("Why is this an immediate return?");
    const message = await page.evaluate(
      () => (window as any).tourRawMessage.content[0].text,
    );
    expect(message).toContain("src/value.ts:L2–2");
    expect(message).toContain("return 2;");
    expect(message).toContain("Revision: worktree:");
    expect(message).not.toContain("return 1;");
    await expect
      .poll(() =>
        page.evaluate(() => (window as any).tourContext?.content?.[0]?.text),
      )
      .toContain("src/value.ts:L2–2");
    await reader.getByRole("button", { name: "Close line discussion" }).click();
    await reader.getByRole("button", { name: "Before", exact: true }).click();
    await expect(
      reader.locator(".cm-line").filter({ hasText: "return 1" }),
    ).toBeVisible();
    await expect(
      reader.getByRole("button", { name: "Comment on line 2", exact: true }),
    ).toHaveCount(0);
    await reader.getByRole("button", { name: "After", exact: true }).click();
    await expect(
      reader.locator(".cm-line").filter({ hasText: "return 2" }),
    ).toBeVisible();
    // Native DOM selection in a read-only editor must select actual source lines too.
    const code = reader.locator(".cm-line").filter({ hasText: "return 2" });
    await code.click();
    await expect(reader.getByLabel("Discuss selected code")).toContainText(
      "L2",
    );
    await reader.getByRole("button", { name: "Close line discussion" }).click();
    const firstCode = await reader
      .locator(".cm-line")
      .filter({ hasText: "export function" })
      .boundingBox();
    const secondCode = await code.boundingBox();
    if (!firstCode || !secondCode) throw new Error("Expected source lines.");
    const gutter = await reader.locator(".cm-gutters").boundingBox();
    if (!gutter) throw new Error("Expected line numbers.");
    await page.mouse.move(gutter.x + gutter.width + 12, firstCode.y + 12);
    await page.mouse.down();
    await page.mouse.move(gutter.x + gutter.width + 100, secondCode.y + 12, {
      steps: 8,
    });
    await page.mouse.up();
    await expect(reader.getByLabel("Discuss selected code")).toContainText(
      "L1–2",
    );
    expect(
      await code.evaluate(
        (el) =>
          getComputedStyle(el.querySelector("span") ?? el, "::selection")
            .backgroundColor,
      ),
    ).toBe("rgb(56, 83, 111)");
    await page
      .locator("iframe")
      .screenshot({ path: test.info().outputPath("dark-text-selection.png") });
    await reader
      .getByRole("button", { name: "Discuss in Codex", exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(() => (window as any).tourRawMessage?.content[0].text),
      )
      .toContain("src/value.ts:L1–2");
    await expect
      .poll(() =>
        page.evaluate(() => (window as any).tourRawMessage?.content[0].text),
      )
      .toContain("export function answer()");
    await reader.getByRole("button", { name: "Close line discussion" }).click();
    await reader.getByRole("button", { name: "Diff", exact: true }).click();
    await expect(reader.getByLabel("Code diff")).toContainText("return 1");
    await expect(reader.getByLabel("Code diff")).toContainText("return 2");
    await reader.getByRole("button", { name: "Diff", exact: true }).click();
    await reader.getByRole("button", { name: "Play auto advance" }).click();
    await expect(
      reader.getByRole("button", { name: "Pause auto advance" }),
    ).toBeVisible();
    await expect(reader.locator(".tour-note")).toContainText("Return value", {
      timeout: 15000,
    });
    await reader.getByRole("button", { name: "Pause auto advance" }).click();
    await reader.getByRole("button", { name: "Previous step" }).click();
    await reader.getByRole("button", { name: "Next step" }).click();
    await expect
      .poll(
        async () =>
          (
            (
              await client.callTool({
                name: "tour_state",
                arguments: {},
                _meta: { threadId: "browser-test-thread" },
              })
            ).structuredContent as {
              tour: unknown;
            }
          ).tour,
      )
      .toMatchObject({ selection: { stepId: "stop-2-after", side: "after" } });
    await reader
      .getByRole("button", { name: "Ask Codex about this step" })
      .click();
    await expect
      .poll(() => page.evaluate(() => (window as any).tourRawMessage))
      .toMatchObject({
        role: "user",
        _meta: { "openai/message": { target: "active", send: false } },
      });
    await expect
      .poll(() =>
        page.evaluate(() => (window as any).tourContext?.content?.[0]?.text),
      )
      .toContain("Return value");
    await expect(reader.getByLabel("Files in this chapter")).toBeVisible();
    await reader
      .getByLabel("Files in this chapter")
      .getByRole("button", { name: /worker.ts/ })
      .click();
    await expect(reader.getByLabel("Source directory")).toHaveText(
      "src/worker.ts",
    );
    await expect(
      reader.getByRole("button", { name: "Comment on line 52", exact: true }),
    ).toBeVisible();
    await expect(
      reader.locator(".cm-tour-focus").filter({ hasText: "return 3" }),
    ).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => (window as any).tourContext?.content?.[0]?.text),
      )
      .toContain("src/worker.ts");
    await reader
      .getByRole("button", { name: "Ask Codex about this step" })
      .click();
    await expect
      .poll(() =>
        page.evaluate(() => (window as any).tourRawMessage?.content[0]?.text),
      )
      .toContain("src/worker.ts");
    await reader.getByRole("button", { name: "Diff", exact: true }).click();
    await expect(reader.getByLabel("Code diff")).toContainText(
      "No textual changes",
    );
    await reader.getByRole("button", { name: "Diff", exact: true }).click();
    await reader
      .getByRole("button", { name: "Happy Path visual options" })
      .click();
    await reader
      .getByRole("menuitemradio", { name: "Dim", exact: true })
      .click();
    await expect(reader.locator(".cm-happy-key")).toContainText("return 3");
    await expect(
      reader.locator(".cm-tour-focus").filter({ hasText: "export function" }),
    ).toHaveClass(/cm-happy-dim/);
    await reader
      .getByRole("button", { name: "Happy Path", exact: true })
      .click();
    await reader
      .getByLabel("Files in this chapter")
      .getByRole("button", { name: /value.ts/ })
      .click();
    await expect(
      reader.locator(".cm-tour-focus").filter({ hasText: "return 2" }),
    ).toBeVisible();

    routedThread = "legacy-backend";
    await expect(reader.getByRole("status")).toContainText("older backend");
    await expect(
      reader.getByRole("button", {
        name: "Prepare tour for this conversation",
      }),
    ).toHaveCount(0);
    await expect(reader.getByRole("region", { name: "Code tour" })).toHaveCount(
      0,
    );
    routedThread = "another-conversation";
    await page.reload();
    await page.evaluate((value) => {
      (window as any).tourHtml = value;
    }, html);
    await page.addScriptTag({ content: host.outputFiles[0].text });
    await expect(reader.getByRole("region", { name: "Code tour" })).toHaveCount(
      0,
    );
    await expect(reader.getByRole("status")).toContainText(
      "another conversation",
    );
    await reader
      .getByRole("button", { name: "Prepare tour for this conversation" })
      .click();
    await expect
      .poll(() => page.evaluate(() => (window as any).tourRawMessage))
      .toMatchObject({
        _meta: { "openai/message": { target: "active", send: true } },
      });
  } finally {
    await client.close();
    await f.dispose();
  }
});
