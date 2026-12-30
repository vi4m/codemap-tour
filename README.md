# CodeMap Tour

A guided code reader beside your Codex conversation. Read a change as a story, with highlighted source, notes, line discussions, and player controls.

## Install in Codex

Requirements: **Codex desktop with plugin UI support**, **Git**, and **Node.js 22.13 or newer** available on your PATH. No separate API key, account, CodeMap desktop app, or speech service is needed.

```sh
codex plugin marketplace add vi4m/codemap-tour
codex plugin add codemap-tour@codemap-tour
```

Restart Codex after the first installation. Mention the **Code Tour** skill (`$codemap-tour:code-tour`) in the conversation where you are working and ask for a tour of your code or changes. Codex prepares a source-cited route and requests its reader in the conversation side panel. You can also open **+ → Code Tour** in that conversation's tab bar. The application-sidebar entry opens a standalone reader.

The marketplace is defined in [`.agents/plugins/marketplace.json`](.agents/plugins/marketplace.json). Its plugin is [under `plugins/codemap-tour`](plugins/codemap-tour). Ready-to-run bundles are included: installation does **not** require `npm install` or a local build. Users of the earlier `codemap-tour-local` development marketplace should disable that older copy before enabling this one, to avoid two servers with the same name.

To refresh the Git-backed marketplace:

```sh
codex plugin marketplace upgrade codemap-tour
```

Install the updated plugin through Codex and restart the desktop app to replace an already running backend.

## Making of · 0.10.0

Ask the Code Tour skill for a PR walkthrough in your language. On nontrivial changes the skill adds an animated introduction. It chooses how to show each problem, writes captions, and connects every sentence to a captured fragment. A click on **Play** starts local narration. **Show code** pauses at the current sentence and opens its exact side and fragment. **Making of** returns to the same point. Use the scene titles and segments to replay individual parts. Existing tours without a movie still open in the reader.

The skill authors the story when Codex prepares the tour. Installing the plugin does not watch GitHub or retroactively generate stories. Ask the skill to add Making of to a saved tour to use its existing sources. See the [authoring guide](plugins/codemap-tour/skills/code-tour/references/author.md) for the available visual types and the one-based cue format.

### Guided testing and annotated screenshots

The narrator introduces tests in four parts covering the purpose, method, setup and expected behavior. Verified results can follow as a separate paragraph. Codex delegates preparation to a separate worker when available and publishes from the original conversation.

To highlight a row during a cue, include `annotations: [{x: 0.05, y: 0.4, width: 0.9, height: 0.08, label: "Selected row"}]` on its screenshot in `tour_attach_media`. Coordinates are fractions of the image from the top left. Use up to six rectangles per image.

### Show the application

**Making of** can replace a schematic cue with a screenshot or silent recording of the application. Opening the player or selecting a scene shows a still first frame until you press **Play**. Click a capture to expand the film without interrupting narration. The player stays expanded across cues. Press Escape or close the preview to return. The movie clock drives the clip, including after a jump back from code. The reader draws clips on a canvas and uses the narration clock for animated WebP. Pause narration to scrub an expanded clip independently. For hosts without video decoding, use animated WebP or a screenshot. The underlying diagram remains available if decoding fails.

After publishing a movie, call `tour_attach_media` with its `tourId` and a complete list such as `files: [{scene: 1, cue: 2, path: "test-results/menu.mp4", alt: "The row menu opens"}]`. Use repository-relative PNG, JPEG, WebP, MP4 or WebM files (6 MiB each, 24 MiB total). Both indexes start at one. Use synthetic data and inspect the capture before attaching. Only descriptions and file metadata travel with normal tour state. The local reader fetches the media in chunks. Updating the cue or changing its source hides a stale attachment. Use an empty list to detach everything. Local copies remain under the data directory in `media/<tourId>` until removed.

Mark each introductory cue with `section: "service"`, `"project"` or `"change"`. **Skip service introduction** jumps past consecutive service cues and preserves playback state. Use `"implementation"` and `"tests"` for subsequent sections. Introduce the test suite with its own slide showing which parts of the system each test exercises.

The captions button stores your narration subtitle preference per language. Muted playback and unavailable speech fall back to visible text. Polish speech expands common technical terms phonetically while captions retain the original spelling.

### Remotion scenes in Making of

Use `visual: "remotion"` with `remotion: {layout: "cards"}` to compare short results side by side or `remotion: {layout: "spotlight"}` to show one result at a time. Optional `details` supplies one short description per item. Each cue's `focus` identifies the result to emphasize.

[Remotion Player](https://www.remotion.dev/docs/player/player) renders the scene inside the reader. The local narration or caption clock advances the animation. Cue navigation, pause, attached captures, and **Show code** use the same controls as the other scene types.

### Inline code in Making of

The film can cut from a diagram to the statement that explains it and back again. Each narrated cue can highlight one to three lines in a captured source fragment. The player shows up to six numbered lines, dims the surrounding context and reveals the highlight in time with speech or captions. **Show code** opens the full citation.

Saved code scenes also work. When no explicit range is given, the player uses the first matching Happy Path line, or shows the excerpt without emphasis if none is available. Manual seeking and reduced motion skip the crossfade.

### Canvas animation

A Making of scene can draw a branching diagram or a proportional time strip. In a diagram, a marker follows the active connection as the narrator explains it. In a strip, segment widths represent the supplied values and the playhead moves within the segment for the current sentence. For example, 72, 6, 72 and 19 hours can be compared even if the spoken captions have similar lengths.

The built-in Canvas 2D renderer uses the same playback position as local speech and timed captions. Pause, jump between sentences or inspect code without losing the animation position. Reduced motion keeps the diagram static within each sentence. Labels remain readable HTML. Tours supply only validated data. There is no user script, external animation runtime or network asset to load.

### Choose a local voice

Select the voice in the Making of header. Choose a recommended preset or use the model and voice menus. **Preview sentence** plays the current caption once. The setting is remembered per narration language on this computer. Switching a Polish film to Gosia keeps the English preference unchanged.

On supported Macs, Polish starts with **Wilga · Marta** and English with **Wilga · Emma**. Opening the reader, changing preferences and playing with sound muted do not fetch models. The first voiced Play or Preview automatically installs the selected engine. **Download** prepares it in advance. The picker shows model sizes in decimal MB. Allow extra space for the local runtime and libraries.

| Recommended preset for Polish | Model download | Availability |
| --- | ---: | --- |
| [Wilga PL + EN · Marta](https://huggingface.co/lion-ai/wilga) | 48 MB | Both languages in one download. Seven Polish and three English voices. |
| [Reverb-TTS · Standard PL](https://huggingface.co/software-mansion/Reverb-TTS) | 1,115 MB | Apple Silicon. INT8 weights plus the shared audio tokenizer. |
| [Supertonic 3 · F2](https://huggingface.co/Supertone/supertonic-3) | 401 MB | Ten voices including F2 and F5. |
| [Piper · Gosia](https://huggingface.co/rhasspy/piper-voices/tree/main/pl/pl_PL/gosia/medium) | 63 MB | English uses a separate 63 MB Lessac download. |

Also available on Apple Silicon with macOS 15+ is [OmniVoice MLX](https://huggingface.co/mlx-community/OmniVoice-bfloat16) with three synthetic profiles and a 2,042 MB package. Reverb and OmniVoice reuse the same 806 MB codec. The packages for Wilga, Supertonic and Piper support Intel and Apple Silicon Macs on macOS 13+. The system option uses installed macOS voices or Linux espeak-ng. Language support in the model picker is currently Polish and English. Other languages retain the system and custom Piper paths.

**Usage terms.** Wilga by lion-ai and Reverb weights by Software Mansion AI Labs use [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/). Use those models for non-commercial work only. Check each model's terms before use. Model weights are downloaded separately from the MIT-licensed plugin.

### Downloads, storage and privacy

The local MCP server fetches versioned files from Hugging Face, a pinned uv binary and Python runtime from GitHub, and pinned binary wheels from PyPI. It verifies model files and uv with SHA-256 and requires hashes for Python packages. No Python installation or macOS Accessibility permission is required. Models and isolated runtimes stay under `~/.codemap-tour/voices/` (or `CODEMAP_TOUR_DATA_DIR/voices/`). Switching preserves downloaded models. Once a voice is installed, synthesis works offline. To reclaim all voice storage, quit Codex and remove only that voices directory. This also clears voice preferences.

Audio is generated locally from the saved caption text. Requests for model files contain no narration or source. The UI displays download progress and can fall back to timed captions on failure. Select a different voice or retry once connected. The reader preloads one cue and keeps a bounded audio cache in memory.

For a separately configured Piper installation, set absolute paths in the environment launching Codex and choose **Piper · custom**. Replace PL with the matching two-letter language code.

```sh
export CODEMAP_TOUR_PIPER=/absolute/path/to/piper
export CODEMAP_TOUR_VOICE_PL=/absolute/path/to/pl_PL-gosia-medium.onnx
```

## What the reader does

- Includes **a change map** (directories, new/changed files, and their role in the existing system) and **a concept glossary** (new classes/structs, responsibilities, collaborations, and captured definitions). Both are chapters in the player; opening a source reference previews code with a return button.
- Organizes a tour into logical chapters that can connect several files. Switch files or source fragments without leaving the chapter.
- Captures exact Git revisions or working-tree snapshots. Before/after and diffs use those captured files.
- Shows directory breadcrumbs and overall task context when you hover or click the title.
- Keeps a movable **Guide Note** with a short description and a longer explanation under **Read more**. Move its header with the mouse, or focus the handle and use arrow keys; Home resets its position.
- Marks line comments with subtle gutter dots. Hover the source to read them; the file bar shows their count.
- Lets you select lines and draft a question in the active Codex conversation, including the file, revision, and captured excerpt. The guide note stays visible alongside discussion.
- Offers three editable question templates, starting with **Explain me this more**.
- Offers **Happy Path**: explicitly authored essential fragments in the normal execution path stay emphasized while other lines are dimmed, blurred, or hidden with gap indicators. Chapter highlights and comments do not automatically make a line essential. The effect starts off and has an explicit on/off control.

The code player advances chapters every 12 seconds. The film uses the duration of each local recording. Both are independent of Codex Voice.

Tours are saved separately for each conversation under `~/.codemap-tour/threads/`; the standalone sidebar can show the last prepared tour. Source capture is text-only and bounded; symbolic links and sensitive file names are excluded. Captured source and annotations are local, and are not included in this repository.

## Author a tour

The bundled [Code Tour skill](plugins/codemap-tour/skills/code-tour/SKILL.md) explains the workflow. Tools include:

| Tool                       | Purpose                                                                                                                          |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `tour_publish`             | Prepare a route with short/expanded notes, task context, multiple source files per chapter, line comments, and essential ranges. |
| `tour_open`                | Request the native reader beside the conversation.                                                                               |
| `tour_state`               | Read that conversation's tour and selection.                                                                                     |
| `tour_source`, `tour_diff` | Read captured source and compare versions.                                                                                       |
| `tour_select`              | Change chapter and side.                                                                                                         |
| `tour_annotate`            | Replace line comments for one chapter side.                                                                                      |
| `tour_describe`            | Update Making of, explanations, task context, or Happy Path ranges without recapturing code.                                                |

A chapter can cite `after: [{path, revision, startLine, endLine}, ...]` and the corresponding `before` array. Its essential fragments use `happyPath: [{side, path, startLine, endLine}, ...]`. Include a file `path` for comments in multi-file chapters.

New tours supply an `introduction` alongside their code stops. `orientation` contains a summary, directory purposes, and files with explicit change status, role and integration notes. `glossary` contains a summary and named concepts with kind, new/existing status, responsibility, collaboration and a source citation. The server captures these references along with the code route. For an existing tour, `tour_introduce` takes exact references to already captured source and preserves the current chapter unless `selectFirst: true` is requested.

## Develop

```sh
npm ci
npm run typecheck
npm test
npx playwright install chromium
npm run test:ui
npm run build
npm run check:bundle
```

`npm run build` bundles the reader and MCP server, and generates `THIRD_PARTY_NOTICES.md`. Release bundles live under `plugins/codemap-tour/dist/<version>/`; each server serves the reader beside its own versioned bundle. The portable `plugin.json` and `mcp.json` use plugin-root-relative paths supported by the Agent Plugins format.

To test a local checkout:

```sh
codex plugin marketplace add /absolute/path/to/codemap-tour
codex plugin add codemap-tour@codemap-tour
```

Codex CLI can load the tools and skill; displaying the code reader requires a desktop host with MCP Apps UI support.

## License

The reader includes [Mediabunny 1.66.8](https://www.npmjs.com/package/mediabunny/v/1.66.8) for in-memory video decoding. [Original package with source](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz) · [Bundled notices](THIRD_PARTY_NOTICES.md).


[MIT](LICENSE). Bundled dependencies retain their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
