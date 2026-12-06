#!/usr/bin/env bash
# Checks every skill before it ships: run it after adding or changing a skill.
#   - skills/<name>/SKILL.md exists, starts with frontmatter, and its `name` equals the folder name
#   - `description` is present and at most 1024 characters (the Agent Skills limit)
#   - the skill is listed in .claude-plugin/plugin.json, so plugin installs get it too
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
manifest="$root/.claude-plugin/plugin.json"
errors=0
err() { echo "  ✗ $*"; errors=$((errors + 1)); }

for dir in "$root"/skills/*/; do
  name="$(basename "$dir")"
  file="$dir/SKILL.md"
  echo "$name"
  if [ ! -f "$file" ]; then err "missing SKILL.md"; continue; fi
  [ "$(head -n 1 "$file")" = "---" ] || err "SKILL.md must start with a '---' frontmatter line"
  front="$(awk 'NR==1{next} /^---$/{exit} {print}' "$file")"
  fm_name="$(printf '%s\n' "$front" | sed -n 's/^name:[[:space:]]*//p' | head -n 1)"
  desc="$(printf '%s\n' "$front" | sed -n 's/^description:[[:space:]]*//p' | head -n 1)"
  [ "$fm_name" = "$name" ] || err "frontmatter name '$fm_name' must equal the folder name '$name'"
  printf '%s' "$name" | grep -Eq '^[a-z0-9]+(-[a-z0-9]+)*$' || err "name must be lowercase letters, digits and hyphens"
  [ -n "$desc" ] || err "description is missing"
  [ ${#desc} -le 1024 ] || err "description is ${#desc} characters; the limit is 1024"
  grep -q "\"./skills/$name\"" "$manifest" || err "not listed in .claude-plugin/plugin.json \"skills\""
done

if [ "$errors" -gt 0 ]; then echo; echo "$errors problem(s) found"; exit 1; fi
echo; echo "All skills OK"
