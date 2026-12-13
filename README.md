# keep-it-real-swe

[**spec-to-video**](skills/spec-to-video/SKILL.md) turns a spec, PRD, audit or plan into a
narrated MP4 with animated diagrams and captions. The included 34-second demo shows how a
bakery replaces paper orders with a tablet. You don't need a document or API key to try it.

## Quick start

1. **Get the tools.** Use Bash on macOS, Linux or Windows through WSL2. You'll need
   [Node.js](https://nodejs.org/) **22.19.0 or newer** with npm/npx (24 LTS recommended),
   [FFmpeg](https://ffmpeg.org/download.html) with ffprobe, and
   [uv](https://docs.astral.sh/uv/getting-started/installation/) for local narration.
   On macOS with Homebrew, run `brew install node ffmpeg uv`. On Debian or Ubuntu, install
   FFmpeg with `sudo apt install ffmpeg` and check `node -v` against the minimum above.
2. **Install once** with the [skills CLI](https://github.com/vercel-labs/skills).
   Select your coding agent and review the installation prompts.

   ```bash
   npx skills add hasnainsaad93/keep-it-real-swe --skill spec-to-video -g
   ```

3. **Open a new agent session** in a writable workspace. Ask it to do the following.

   > Use spec-to-video to render the bundled demo with local narration. Show me the MP4.

The first run prepares a private Python environment and downloads HyperFrames, the voice model
and a browser as needed. Allow a few minutes. The demo prints its full output path, usually
`spec-to-video-demo/renders/video.mp4`. Running it again creates a numbered folder.

**Ready for your own video?** Give the agent a document that exists in your workspace, or
attach one. For example, in this repository you can ask the following.

> Use spec-to-video to turn README.md into a one-minute onboarding video for new contributors.
> Use local narration and show me the finished MP4.

## Run without an agent

From a clone of this repository, run the demo directly.

```bash
bash skills/spec-to-video/scripts/start.sh demo
```

After a global skills CLI install for Codex, use
`bash ~/.agents/skills/spec-to-video/scripts/start.sh demo`. Replace `demo` with
`check` to check prerequisites offline, or `init my-video` to prepare a blank project.
On macOS, add `--provider say` to use the system voice and skip uv.

## Other ways to install

Pick **one installation method per agent** to avoid duplicate skills. The quick start's
`-g` installs for your user. Omit it for the current project or add `-a codex` to select
an agent. After installing, start a new session and try the demo prompt above.

<details>
<summary>Claude Code plugin</summary>

```bash
claude plugin marketplace add hasnainsaad93/keep-it-real-swe
claude plugin install keep-it-real-swe@keep-it-real-swe
```

Check `claude plugin list`. Use `/keep-it-real-swe:spec-to-video render the bundled demo`
inside Claude Code. Manage updates in `/plugin`.

</details>

<details>
<summary>Codex plugin</summary>

```bash
codex plugin marketplace add hasnainsaad93/keep-it-real-swe
codex plugin add keep-it-real-swe@keep-it-real-swe
```

Check `codex plugin list --marketplace keep-it-real-swe`. If your Codex version lacks
plugin commands, use the quick start instead.

</details>

<details>
<summary>Gemini CLI</summary>

```bash
gemini skills install https://github.com/hasnainsaad93/keep-it-real-swe.git --path skills
gemini skills list
```

</details>

<details>
<summary>Shell installer or manual copy</summary>

From a clone, run `./install.sh`. To review the installer before running it without a clone,
download it to a new folder and inspect it first.

```bash
curl -fsSL https://raw.githubusercontent.com/hasnainsaad93/keep-it-real-swe/main/install.sh -o install.sh
less install.sh
bash install.sh
```

The installer detects Claude Code and agents using the shared skills folder. It prints the
exact command to run the demo. Copying the files alone requires no Node installation.

| Option | Effect |
| - | - |
| `--agent claude` / `agents` / `all` | Choose `~/.claude/skills`, `~/.agents/skills` or both |
| `--dir PATH` | Use a custom skills folder |
| `--project` | Install in the current project for both locations |
| `--skill spec-to-video` | Choose a specific skill |
| `--uninstall` | Remove installer-managed copies from the selected locations |
| `--list` | Show the available skills |

For other [Agent Skills](https://agentskills.io) clients, copy the entire
`skills/spec-to-video/` folder into the client's skills directory.

</details>

## Troubleshooting and privacy

- **Can't find the skill?** Restart the agent, check `npx skills list -g` for a global CLI
  install, or use the list command for your plugin above. Install and run inside the same
  environment, including when using WSL.
- **Browser won't launch?** Minimal Linux systems may need browser libraries. On ARM Linux
  install Chromium (`sudo apt install chromium` on Debian). For manual renders set
  `HYPERFRAMES_BROWSER_PATH` to the browser executable.
- **Upgrading an older video?** Update the skill and replace the old project's copy of
  `build.mjs` with the new `scripts/build.mjs` if you haven't customized it. Run
  `node build.mjs --validate` there. It checks the story and drawings without recording or
  writing files. Use simple local SVGs without scripts, styles, external resources or links.
- **What leaves my machine?** Kokoro and macOS `say` generate speech locally. Rendering
  can download packages, browser assets, fonts and GSAP. Only explicitly selecting ElevenLabs
  sends narration text and your API key to that service. Keep keys in your environment.
  Work in a trusted workspace and review third-party projects before running their code.

## Adding a skill

1. Make `skills/<name>/SKILL.md`. The folder name is the skill name: lowercase letters, digits
   and hyphens. The frontmatter needs `name` (same as the folder) and `description` (what it
   does and when to use it, under 1024 characters; this is what the agent reads to decide when
   to use the skill).
2. Put helper scripts in `skills/<name>/scripts/` and examples or templates in
   `skills/<name>/assets/`. Refer to them by relative path from the `SKILL.md`.
3. Add `"./skills/<name>"` to the `skills` list in `.claude-plugin/plugin.json`, and bump its
   `version` so plugin users get the update.
4. Run `./scripts/check-skills.sh`, `node --test scripts/spec-to-video.test.mjs` and `claude plugin validate .`.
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
