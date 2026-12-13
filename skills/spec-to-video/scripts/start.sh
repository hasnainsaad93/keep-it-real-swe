#!/usr/bin/env bash
# Run from the workspace where the user wants the new project.
set -euo pipefail
unset CDPATH
# Only a separate, explicitly requested ElevenLabs build needs this key.
unset ELEVENLABS_API_KEY
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
hf=hyperframes@0.10.41
usage() {
  cat <<'HELP'
Usage: bash start.sh check | demo [NEW_FOLDER] | init NEW_FOLDER
  check   Check prerequisites without installing anything.
  demo    Make the bundled example and render renders/video.mp4.
  init    Prepare an empty project for your own story.json and scenes/.
Add --provider say on macOS to skip Kokoro. For init or check only,
--provider elevenlabs skips local voice setup and requires a key at build time.
HELP
}
die() { echo "$*" >&2; exit 1; }
action="${1:-help}"
case "$action" in
  check|demo|init) shift ;;
  help|-h|--help) usage; exit 0 ;;
  *) usage >&2; exit 1 ;;
esac
provider=kokoro
dest=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --provider) provider="${2:?Choose kokoro, say or elevenlabs}"; shift 2 ;;
    -*) die "Unknown option $1. See bash start.sh --help." ;;
    *) [ -z "$dest" ] && [ "$action" != check ] || die "Unexpected argument $1"
       dest="$1"; shift ;;
  esac
done
if [ "$action" = init ] && [ -z "$dest" ]; then die "Choose a new folder, e.g. bash start.sh init my-video"; fi
if [ "$action" = demo ] && [ -z "$dest" ]; then
  dest=spec-to-video-demo
  n=1
  while [ -e "$dest" ] || [ -L "$dest" ]; do
    n=$((n + 1))
    dest="spec-to-video-demo-$n"
  done
fi
if [ -n "$dest" ]; then
  [ ! -e "$dest" ] && [ ! -L "$dest" ] || die "$dest already exists. Choose a new directory."
  name="$(basename "$dest")"
  [[ "$name" =~ ^[[:alnum:]][[:alnum:]_-]*$ ]] || die "Use a simple directory name such as my-video."
fi

missing=0
need() { echo "Missing $*" >&2; missing=1; }
if ! command -v node >/dev/null || ! node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22 || (a===22 && b>=19) ? 0 : 1)'; then
  need "Node.js >=22.19.0. Install Node 24 LTS from https://nodejs.org/"
fi
command -v npx >/dev/null || need "npx (included with npm and Node.js)"
command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null || need "FFmpeg with ffprobe (brew install ffmpeg or sudo apt install ffmpeg)"
case "$provider" in
  kokoro)
    python="$HOME/.cache/spec-to-video/ttsenv/bin/python"
    if ! command -v uv >/dev/null && ! "$python" -B -c 'import kokoro_onnx, soundfile' 2>/dev/null; then
      need "uv for the local voice (https://docs.astral.sh/uv/getting-started/installation/)"
    fi ;;
  say) [ "$(uname -s)" = Darwin ] && command -v say >/dev/null || need "macOS say. Use the default Kokoro voice on Linux." ;;
  elevenlabs) [ "$action" != demo ] || die "The demo uses local speech. Run it without --provider elevenlabs." ;;
  *) die "Choose --provider kokoro, say or elevenlabs." ;;
esac
if [ "$(uname -sm)" = "Linux aarch64" ] && [ -z "${HYPERFRAMES_BROWSER_PATH:-}" ]; then
  if command -v chromium >/dev/null; then
    export HYPERFRAMES_BROWSER_PATH="$(command -v chromium)"
  else
    need "Chromium for ARM Linux (sudo apt install chromium on Debian)"
  fi
fi
if [ "$missing" -ne 0 ]; then
  if [ "$(uname -s)" = Darwin ]; then echo "With Homebrew: brew install node ffmpeg uv" >&2; fi
  die "Install the missing tools and run this command again."
fi
echo "Prerequisites ready. Node $(node -v), FFmpeg, $provider narration."
if [ "$action" = check ]; then exit 0; fi

# Keep setup separate from the user's system Python and leave their agent settings alone.
if [ "$provider" = kokoro ]; then bash "$here/setup-voice.sh"; fi
export HYPERFRAMES_NO_TELEMETRY=1
mkdir -p "$(dirname "$dest")"
cd "$(dirname "$dest")"
echo "Creating $name with $hf. First use may take a few minutes."
if ! result=$(npx --yes "$hf" init "$name" --non-interactive --skip-skills --resolution landscape --example blank); then
  die "Could not create the project. $result"
fi
cd "$name"
cp "$here/build.mjs" .
mkdir -p scenes
if [ "$action" = init ]; then
  echo "Project ready at $PWD"
  echo "Add story.json and scenes/*.svg, then run these commands inside the project."
  if [ -n "${HYPERFRAMES_BROWSER_PATH:-}" ]; then printf 'export HYPERFRAMES_BROWSER_PATH=%q\n' "$HYPERFRAMES_BROWSER_PATH"; fi
  echo "node build.mjs --validate"
  echo "node build.mjs --provider $provider"
  exit 0
fi

cp "$here/../assets/example/story.json" .
cp "$here"/../assets/example/scenes/*.svg scenes/
echo "Recording the demo with $provider..."
node build.mjs --provider "$provider" > build-report.json
echo "Checking the video in a browser..."
if ! npx --yes "$hf" check > check.log 2>&1; then
  cat check.log >&2
  die "Video check failed. See $PWD/check.log"
fi
out=renders/video.mp4
echo "Rendering the MP4..."
npx --yes "$hf" render --output "$out" --quality standard --quiet
for stream in video audio; do
  ffprobe -v error -show_entries stream=codec_type -of csv=p=0 "$out" | grep -qx "$stream" || die "Missing $stream stream in $out"
done
echo "Video ready at $PWD/$out"
