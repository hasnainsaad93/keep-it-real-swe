#!/usr/bin/env bash
# keep-it-real-swe installer: copies the skills into the folders your coding agents read.
#
# From a clone:   ./install.sh [options]
# Without one:    curl -fsSL https://raw.githubusercontent.com/hasnainsaad93/keep-it-real-swe/main/install.sh | bash -s -- [options]
#
# Options
#   --agent NAME    Where to install. Repeatable. NAME is one of:
#                     claude   ~/.claude/skills   (Claude Code, Claude desktop Code tab)
#                     agents   ~/.agents/skills   (Codex and other agents that read the shared folder)
#                     all      both of the above
#                   Default: every one of those whose agent is found on this machine.
#   --dir PATH      Install into any other skills folder (for a harness not listed above). Repeatable.
#   --project       Install into the current repository (./.claude/skills, ./.agents/skills)
#                   instead of your home folder, so the whole team gets the skills from git.
#   --skill NAME    Only this skill. Repeatable. Default: all skills.
#   --link          Symlink instead of copy, so edits in this clone show up at once (for skill authors).
#   --force         Replace a folder of the same name that this installer did not create.
#   --uninstall     Remove the skills this installer put there (leaves anything else alone).
#   --list          List the skills and exit.
#   --ref REF       Branch or tag to download when run without a clone. Default: main.
#   -h, --help      Show this help.
set -euo pipefail

REPO="${KEEP_IT_REAL_REPO:-hasnainsaad93/keep-it-real-swe}"
REF="main"
MARKER=".keep-it-real-swe"

agents=() dirs=() only=()
project=0 link=0 force=0 uninstall=0 list=0

usage() { sed -n '2,24p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//' || echo "See README.md"; }
die() { echo "error: $*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --agent) [ $# -ge 2 ] || die "--agent needs a value"; agents+=("$2"); shift 2 ;;
    --dir) [ $# -ge 2 ] || die "--dir needs a value"; dirs+=("$2"); shift 2 ;;
    --skill) [ $# -ge 2 ] || die "--skill needs a value"; only+=("$2"); shift 2 ;;
    --ref) [ $# -ge 2 ] || die "--ref needs a value"; REF="$2"; shift 2 ;;
    --project) project=1; shift ;;
    --link) link=1; shift ;;
    --force) force=1; shift ;;
    --uninstall) uninstall=1; shift ;;
    --list) list=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown option: $1 (try --help)" ;;
  esac
done

# --- Find the skills: this clone, or a fresh download --------------------------------------
src=""
script_path="${BASH_SOURCE[0]:-}"
if [ -n "$script_path" ] && [ -f "$script_path" ]; then
  here="$(cd "$(dirname "$script_path")" && pwd)"
  [ -d "$here/skills" ] && src="$here"
fi
if [ -z "$src" ]; then
  [ "$link" -eq 1 ] && die "--link needs a local clone (git clone https://github.com/$REPO)"
  command -v curl >/dev/null 2>&1 || die "curl is needed to download the skills"
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  echo "Downloading $REPO@$REF ..."
  curl -fsSL "https://codeload.github.com/$REPO/tar.gz/$REF" | tar -xz -C "$tmp" \
    || die "could not download https://github.com/$REPO (ref $REF)"
  src="$(find "$tmp" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  [ -d "$src/skills" ] || die "the download has no skills/ folder"
fi

# A skill is any skills/<name>/ folder with a SKILL.md.
all_skills=()
for d in "$src"/skills/*/; do
  [ -f "$d/SKILL.md" ] && all_skills+=("$(basename "$d")")
done
[ ${#all_skills[@]} -gt 0 ] || die "no skills found in $src/skills"

if [ "$list" -eq 1 ]; then
  for s in "${all_skills[@]}"; do
    desc="$(awk '/^description:/{sub(/^description:[ ]*/,""); print; exit}' "$src/skills/$s/SKILL.md")"
    printf '%-20s %s\n' "$s" "$(printf '%s' "$desc" | cut -c1-100)..."
  done
  exit 0
fi

skills=()
if [ ${#only[@]} -gt 0 ]; then
  for want in "${only[@]}"; do
    found=0
    for s in "${all_skills[@]}"; do [ "$s" = "$want" ] && found=1; done
    [ "$found" -eq 1 ] || die "no skill named '$want' (try --list)"
    skills+=("$want")
  done
else
  skills=("${all_skills[@]}")
fi

# --- Decide where to install ----------------------------------------------------------------
base="$HOME"
[ "$project" -eq 1 ] && base="$(pwd)"

if [ ${#agents[@]} -eq 0 ] && [ ${#dirs[@]} -eq 0 ]; then
  if [ "$project" -eq 1 ]; then
    agents=(all)
  else
    { [ -d "$HOME/.claude" ] || command -v claude >/dev/null 2>&1; } && agents+=(claude)
    { [ -d "$HOME/.codex" ] || [ -d "$HOME/.agents" ] || [ -d "$HOME/.gemini" ] || command -v codex >/dev/null 2>&1 || command -v gemini >/dev/null 2>&1; } && agents+=(agents)
    [ ${#agents[@]} -gt 0 ] || die "no agent found. Pass --agent claude|agents|all or --dir PATH"
  fi
fi

targets=()
for a in ${agents[@]+"${agents[@]}"}; do
  case "$a" in
    claude) targets+=("$base/.claude/skills") ;;
    agents|codex) targets+=("$base/.agents/skills") ;;
    all) targets+=("$base/.claude/skills" "$base/.agents/skills") ;;
    *) die "unknown agent '$a' (use claude, agents or all, or --dir PATH)" ;;
  esac
done
for d in ${dirs[@]+"${dirs[@]}"}; do targets+=("$d"); done

# Ours = a copy carrying the marker file, or a symlink into a keep-it-real-swe clone.
is_ours() {
  [ -f "$1/$MARKER" ] && return 0
  [ -L "$1" ] && [ -f "$(cd "$1" 2>/dev/null && pwd -P)/../../.claude-plugin/plugin.json" ] \
    && grep -q '"keep-it-real-swe"' "$(cd "$1" && pwd -P)/../../.claude-plugin/plugin.json" && return 0
  return 1
}

# --- Install or uninstall -------------------------------------------------------------------
for t in "${targets[@]}"; do
  for s in "${skills[@]}"; do
    dest="$t/$s"
    if [ "$uninstall" -eq 1 ]; then
      if [ -e "$dest" ] || [ -L "$dest" ]; then
        if is_ours "$dest"; then rm -rf "$dest"; echo "removed   $dest"
        else echo "skipped   $dest (not installed by keep-it-real-swe)"; fi
      fi
      continue
    fi
    mkdir -p "$t"
    if [ -e "$dest" ] || [ -L "$dest" ]; then
      if is_ours "$dest" || [ "$force" -eq 1 ]; then rm -rf "$dest"
      else die "$dest already exists and was not installed by keep-it-real-swe. Use --force to replace it."; fi
    fi
    if [ "$link" -eq 1 ]; then
      ln -s "$src/skills/$s" "$dest"
      echo "linked    $dest -> $src/skills/$s"
    else
      cp -R "$src/skills/$s" "$dest"
      echo "$REPO@$REF" > "$dest/$MARKER"
      echo "installed $dest"
    fi
  done
done

if [ "$uninstall" -eq 0 ]; then
  echo
  echo "Done. Start a new agent session."
  if [ -f "${targets[0]}/spec-to-video/scripts/start.sh" ]; then
    echo 'Try "Use spec-to-video to render the bundled demo with local narration."'
    echo "Or run it directly with Node.js 22.19+, npx, FFmpeg and uv."
    printf '  bash %q demo\n' "${targets[0]}/spec-to-video/scripts/start.sh"
  fi
fi
