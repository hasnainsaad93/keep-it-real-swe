#!/bin/bash
# One-time setup for Kokoro. Models and packages download, narration stays local.
# It needs Python 3.10+; macOS ships 3.9, so this makes a private Python 3.12 environment with uv.
# build.mjs finds this environment by itself; nothing has to be added to PATH by hand.
set -euo pipefail

ENV_DIR="$HOME/.cache/spec-to-video/ttsenv"

if [ -x "$ENV_DIR/bin/python" ] && "$ENV_DIR/bin/python" -c "import kokoro_onnx, soundfile" 2>/dev/null; then
  echo "Kokoro voice already set up at $ENV_DIR"
  exit 0
fi

if ! command -v uv >/dev/null 2>&1; then
  echo "uv is not installed. Install it (https://docs.astral.sh/uv/), or use: node build.mjs --provider say" >&2
  exit 1
fi

mkdir -p "$(dirname "$ENV_DIR")"
if [ ! -x "$ENV_DIR/bin/python" ]; then uv venv --python 3.12 "$ENV_DIR"; fi
uv pip install --python "$ENV_DIR/bin/python" kokoro-onnx==0.6.1 soundfile==0.14.0
"$ENV_DIR/bin/python" -c "import kokoro_onnx, soundfile"
echo "Kokoro voice ready at $ENV_DIR"
echo "The voice model itself downloads the first time a sentence is recorded, if it is not cached yet."
