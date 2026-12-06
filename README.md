# keep-it-real-swe

Software engineering workflow skills for coding agents. They take the grind out of the parts of
the job that eat your day before you write any code: understanding a spec, finding your way
around a codebase, and turning a rough idea into something you can start building.

The skills follow the open [Agent Skills](https://agentskills.io) format (a folder with a
`SKILL.md`), so the same files work in Claude Code, Codex and any other harness that reads
skills.

## Skills

| Skill | What it does | Try saying |
| - | - | - |
| [`spec-to-video`](skills/spec-to-video/SKILL.md) | Turns a spec, PRD, plan or audit into a 3–4 minute narrated explainer video (MP4) with drawn scenes and captions, for when nobody is going to read the whole thing. | "Turn `docs/SPEC.md` into a video I can watch" |

More are on the way.

## Install

Pick **one** way per agent. Installing the same skill two ways makes it show up twice.

### Claude Code

```bash
claude plugin marketplace add hasnainsaad93/keep-it-real-swe
```

```bash
claude plugin install keep-it-real-swe@keep-it-real-swe
```

Or inside a session: `/plugin marketplace add hasnainsaad93/keep-it-real-swe`, then
`/plugin install keep-it-real-swe@keep-it-real-swe`. Updates come through `/plugin`. Plugin
skills are namespaced, so the skill appears as `keep-it-real-swe:spec-to-video`.

### Codex

```bash
codex plugin marketplace add hasnainsaad93/keep-it-real-swe
```

```bash
codex plugin add keep-it-real-swe@keep-it-real-swe
```

Codex reads the same `.claude-plugin` manifest. If your Codex version has no plugin commands,
use the installer below; it puts the skills in `~/.agents/skills`, which Codex reads.

### Any agent: the skills CLI

The [skills CLI](https://github.com/vercel-labs/skills) knows the skill folder of dozens of
agents (Claude Code, Codex, Cursor, Gemini CLI, OpenCode, Copilot and more) and detects which
ones you have:

```bash
npx skills add hasnainsaad93/keep-it-real-swe -g
```

Leave out `-g` to install into the current project instead; add `-a codex` (or another agent
name) to pick one agent.

### Any agent: the install script

No Node needed. It copies the skills into `~/.claude/skills` and/or `~/.agents/skills`
depending on which agents it finds:

```bash
curl -fsSL https://raw.githubusercontent.com/hasnainsaad93/keep-it-real-swe/main/install.sh | bash
```

Useful options (put them after `bash -s --`, or run `./install.sh` from a clone):

| Option | Effect |
| - | - |
| `--agent claude` / `agents` / `all` | Choose the target instead of detecting it |
| `--dir PATH` | Install into another harness's skills folder |
| `--project` | Install into `./.claude/skills` and `./.agents/skills` of the current repo, so the team gets them through git |
| `--skill spec-to-video` | Only one skill |
| `--uninstall` | Remove what the installer added; anything else is left alone |
| `--list` | Show the skills |

Example: `curl -fsSL …/install.sh | bash -s -- --project --skill spec-to-video`

### Gemini CLI

```bash
gemini skills install https://github.com/hasnainsaad93/keep-it-real-swe.git --path skills
```

### Anything else

Copy `skills/<name>/` into the folder your harness loads skills from. A skill is just that
folder; nothing else in this repo is needed at run time.

## What each skill needs

| Skill | Needs on your machine |
| - | - |
| `spec-to-video` | Node 18+, FFmpeg, and Chrome (HyperFrames fetches its own). For the natural local voice, [uv](https://docs.astral.sh/uv/) once, to run `scripts/setup-voice.sh`. macOS can use its built-in `say` voice with no setup. ElevenLabs is optional and needs your own `ELEVENLABS_API_KEY`. |

The agent checks these when the skill starts and tells you what is missing.

## Adding a skill

1. Make `skills/<name>/SKILL.md`. The folder name is the skill name: lowercase letters, digits
   and hyphens. The frontmatter needs `name` (same as the folder) and `description` (what it
   does and when to use it, under 1024 characters; this is what the agent reads to decide when
   to use the skill).
2. Put helper scripts in `skills/<name>/scripts/` and examples or templates in
   `skills/<name>/assets/`. Refer to them by relative path from the `SKILL.md`.
3. Add `"./skills/<name>"` to the `skills` list in `.claude-plugin/plugin.json`, and bump its
   `version` so plugin users get the update.
4. Run `./scripts/check-skills.sh` and `claude plugin validate .`.
5. Try it locally without publishing: `./install.sh --link` symlinks your working copy into
   your agents' skill folders, so edits show up in the next session.

Write skills so they work in any harness: plain shell and Node in scripts, no tool names that
only exist in one agent, and say in the `SKILL.md` what to do when something is missing.

## Layout

```
.claude-plugin/
  marketplace.json   catalog for `plugin marketplace add` (Claude Code, Codex)
  plugin.json        the plugin: name, version, list of skills
skills/<name>/       one folder per skill: SKILL.md + scripts/ + assets/
install.sh           installer for any harness
scripts/check-skills.sh
```

## License

MIT
