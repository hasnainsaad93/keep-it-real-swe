---
name: spec-to-video
description: Turn a spec, plan, audit, PRD, report, roadmap or any long document into a narrated explainer video (MP4) that tells it as a story - a plain-language script, a natural voice (local Kokoro, or ElevenLabs on request), drawn scenes that move in time with the narration, and captions - built with HyperFrames. Use this whenever the user wants a document "as a video", "visualized", "explained like a story", "narrated", "with a voiceover", as a "walkthrough" or "explainer" for people who will not read it, or mentions HyperFrames, a voice agent or a video agent for presenting a plan - even if they never say the word "spec".
---

# Spec to video

Turn a document people will not read into a three-to-four minute video they will watch.

The pipeline: **story → drawings → narration → timed composition → checks → MP4.** A bundled
script does the mechanical middle (recording, measuring, timing, writing the HyperFrames file).
Your work is the two parts a script cannot do: finding the story, and drawing scenes that mean
something.

Why this shape works: the narration is recorded one sentence group at a time and measured, so
every drawing step and caption can start on the exact frame its sentence starts. That sync is
what makes it feel like a video instead of a slideshow with a voice on top.

## Before you start

**Is the content sensitive?** Read the source with that question in mind. Unfixed security
findings, credentials, customer data or unreleased plans change which voice you may use: an
outside voice service receives the narration text. Use the local voice unless the user asked
for an outside one, and when they did, tell them once what will leave the machine. Offer to
drop names of products or people from the spoken text if it helps.

**Check the machine once:** run `npx --yes hyperframes doctor`. Rendering needs Node, FFmpeg
and Chrome (HyperFrames fetches its own). Docker and the optional items are not needed.

**Know the limits you must be honest about.** You cannot hear audio. You can prove the sound
track exists and is at a normal level, and you can look at frames, but you cannot judge how the
voice sounds. Say so when you hand the video over.

## 1. Write the story

Read the whole source first. Then decide three things before writing a word of script:

- **Who is watching** and what they should do afterwards. A founder deciding priorities needs
  different scenes than an engineer doing the work.
- **One picture for the whole thing.** A single everyday metaphor that the subject maps onto,
  carried from the first scene to the last. A security audit became a walk through a market
  hall with six open doors; a migration could be moving house; a roadmap could be a road with
  stops. One metaphor, held consistently, is what makes it a story. Mixing several makes it a
  list again.
- **What to leave out.** A video carries perhaps ten ideas. Name the document for the rest.

A shape that works for most plans, in 7 to 10 scenes:

1. Set the scene (the metaphor, and what was done).
2. What is fine (earns trust, and it is usually true).
3. The main problems, three per scene at most.
4. The next tier, briefly.
5. The plan, one scene per step or batch.
6. What is already done, and the habit that keeps it fixed.

Write it into `story.json` in the project folder:

```json
{
  "title": "Six open doors in the market hall",
  "subtitle": "The security plan, told as a walk through a building",
  "brand": "Security plan · the story",
  "outro": { "title": "Six doors first.", "sub": "The full plan is in SECURITY_AUDIT.md" },
  "say": { "DevMarketplace": "Dev Marketplace" },
  "scenes": [
    { "title": "The market hall", "art": "scenes/00.svg",
      "segs": ["Picture the product as a busy market hall.", "There are stalls, a workshop, a storeroom and a cash desk."] }
  ]
}
```

- A **segment** (`segs` entry) is one or two sentences that belong to one thing appearing on
  screen. It is recorded as one clip, shown as one caption, and lights up one drawing step. So
  cut segments where the picture should change.
- Write for the ear. Short sentences, plain words, the subject first. Read each one as if
  saying it aloud; if you would run out of breath, split it. Keep a segment under about 200
  characters, or its caption runs to four lines (the build warns).
- Numbers: say the few that matter and round the rest. Digits are fine in the text.
- `say` fixes pronunciation without changing the caption: the caption shows the left side, the
  voice reads the right side. Use it for product names, file names and acronyms.
- Expect about 2.5 spoken words per second. 550 to 600 words is about three and a half minutes.

Keep codes or ids from the source (finding numbers, ticket ids) visible in the drawings, so a
viewer can find the item in the document afterwards.

## 2. Draw the scenes

Each scene is one small SVG file, `scenes/NN.svg`: just the shapes, for a **960 × 540** box,
without an outer `<svg>` tag. The script places it on a 1920 × 1080 frame with the scene title
above and the caption below, so the drawing never needs to hold sentences.

Tie the drawing to the narration with `data-s`:

```svg
<g data-s="0">…appears with the first segment…</g>
<g data-s="1">…appears with the second…</g>
```

A step sits dimmed until its segment starts, then lights up. Anything without `data-s` is
always visible. Four motion classes add movement at that same moment, on the step itself or on
anything inside it:

| Class | What it does | Use it for |
| - | - | - |
| `draw` | The line draws itself on | Ticks, crosses, arrows, underlines (needs a stroke) |
| `swing` | Narrows from the left edge, like a door opening | Doors, lids, covers |
| `pop` | Lands with a small bounce | Numbers, badges, things that arrive |
| `travel` | Slides right by `data-dx` units (default 600) for as long as the sentence lasts | A figure walking, something being delivered |

Colours come from classes, so both themes work and nothing is hard-coded:

- Fills: `s-wall` `s-bay` `s-roof` `s-soft` `s-dark` `s-ink` `s-acc` `s-ok` `s-high` `s-crit`
- Lines: `s-line` (thin ink), `s-box` (outline), `st-ink` `st-acc` `st-ok` `st-high` `st-crit` (thick, for `draw`)
- Text: default ink, or `t-mut` `t-acc` `t-ok` `t-high` `t-crit`; on a coloured shape use `t-on-acc` `t-on-ok` `t-on-high` `t-on-crit`; `mono` for codes
- Meaning: `ok` is good or done, `high` is a warning, `crit` is a problem, `acc` is "look here". Keep those meanings fixed across the whole video.

What makes a drawing work:

- **One idea per step.** If a sentence names three things, draw three things and give each its
  own segment.
- **Few words, large.** Labels of two to four words at `font-size` 22 or more; headings 34 to
  40; a hero number 64 or more. The caption carries the sentence.
- **Simple shapes read better than detailed ones.** Rectangles, circles and a few lines are
  enough for doors, shelves, boxes, people and roads. A viewer has two seconds per step.
- **Reuse a layout when the content repeats.** Three doors, then three more doors. A plan with
  four steps shown as the same four-stop road in every plan scene, with the current stop lit.
  Repetition tells the viewer "same kind of thing, next item".
- Leave about 40 units of margin; keep everything inside 960 × 540.

`assets/example/` in this skill is a complete three-scene example that uses every class. Read
its `scenes/*.svg` before drawing your first scene; copy from it freely.

## 3. Build

Make the project once, then build as often as you like:

```bash
npx --yes hyperframes init <name> --non-interactive --skip-skills --resolution landscape
cp <this skill>/scripts/build.mjs <name>/
# put story.json and scenes/ in <name>/, then:
cd <name> && node build.mjs
```

Put the project inside the user's workspace so they can open the result. `build.mjs` records
the narration, writes `index.html`, and prints the total length, warnings, and the exact
`lint`, `snapshot` and `render` commands to run next. Recorded clips are cached, so after a
wording change only the changed segments are recorded again.

**Voices**

- **Kokoro (default).** A natural-sounding neural voice that runs locally: free, and nothing
  leaves the machine. Run `scripts/setup-voice.sh` once; it makes a private Python 3.12
  environment, because the system Python on macOS is too old for it. Good voices: `af_heart`
  (default), `am_michael`, `bf_emma`, `bm_george`. `npx hyperframes tts --list` shows more.
- **ElevenLabs** (`--provider elevenlabs --voice <voice id>`). Only when the user asks. It
  needs `ELEVENLABS_API_KEY` in the environment; the user sets that themselves, so do not ask
  them to paste a key into the chat. The narration text is sent to ElevenLabs.
- **macOS `say`** (`--provider say`). No setup, least natural. Fine for a first timing draft.

Other options: `--speed 0.95`, `--theme light`, `--project <dir>`.

## 4. Check before rendering

A render takes minutes; a look at frames takes seconds. Run the two commands the build printed:

```bash
npx --yes hyperframes lint
npx --yes hyperframes snapshot --at <the times the build printed>
```

`lint` should report 0 errors. Warnings named `nested_structure_needs_subcomposition` are
expected here: they are about how the project looks in HyperFrames' own editor and do not
affect the render.

`snapshot` writes PNG frames and contact sheets; **open the contact sheets and look.** The
build picks two moments per scene: the middle (some steps still dimmed, which proves the timing
works) and near the end (everything lit). Check each scene for:

- text that overlaps or runs off the stage,
- a step that never lights up, or lights up on the wrong sentence,
- a caption longer than three lines,
- colours that carry the wrong meaning.

Fix the scene file or the story and build again. Build warnings point at the usual causes: a
`data-s` number with no matching segment, a segment with nothing to show, a caption too long.

## 5. Render and verify

```bash
npx --yes hyperframes render --output renders/<name>.mp4 --quality standard
```

Run it in the background if the video is long. Then check the file instead of assuming:

```bash
ffprobe -v error -show_entries format=duration:stream=codec_name,width,height -of default=nw=1 renders/<name>.mp4
ffmpeg -hide_banner -i renders/<name>.mp4 -af volumedetect -vn -f null - 2>&1 | grep -E "mean_volume|max_volume"
```

The length should match the build's total. A mean volume around −20 to −25 dB means the voice
is there; near −90 dB means silence. Pull one or two frames out of the MP4 and look at them.

## Handing it over

Tell the user, in plain words:

- where the MP4 is, its length and size, and send or show the file;
- which voice was used and whether anything left the machine;
- that you checked frames and sound level but **could not listen to it**, so the voice quality
  is theirs to judge;
- how to change it: edit `story.json` or a scene file and run the build again; a different
  voice is one flag.

## Things that have gone wrong before

- **A slow or failing `kokoro-onnx` install** means the Python is too old. `setup-voice.sh`
  handles it with uv; do not install into the system Python.
- **Two tweens on one property.** Inside the composition, a later "fade out" written as a plain
  `fromTo` forces its start value at time zero, so captions show before they should. The script
  uses `immediateRender: false` on every "out" tween. Keep that if you edit the timeline.
- **A shape that ends up shifted after a scale animation.** When `transformOrigin` is given only
  in the second half of a `fromTo`, GSAP moves the shape to compensate and it stays moved. The
  script gives the origin in both halves. Do the same for any scale or rotation you add.
- **Hiding an SVG with the `hidden` attribute does nothing.** Use a class and `display`.
- **Audio clips that touch** can be reported as overlapping because of rounding. The script
  alternates their editor lane to avoid it.
- **Do not animate with CSS transitions or anything clock-based** in the composition. The
  renderer seeks to arbitrary frames; only the registered GSAP timeline is honoured.
- **Probing a live system to get facts for the story** is out of scope here. Work from the
  document; if a number is missing, ask or leave it out.

## Going further

For music, sound effects, footage, generated clips or a different layout, load the HyperFrames
skills if the user has them (`/hyperframes`, `/media-use`), or read
`https://hyperframes.heygen.com/llms.txt` for the current documentation index. AI-generated
video clips are a few seconds long and cannot carry exact text, so they suit backdrops, not the
explanation itself; the prompt you send for one should contain no private details.
