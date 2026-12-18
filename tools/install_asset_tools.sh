#!/usr/bin/env bash
# Installs meshopt (gltf-transform) and KTX2 (Khronos KTX-Software) encoders under /root/asset-tools on the GPU pod.
set -euo pipefail
ROOT_DIR="/root/asset-tools"
mkdir -p "$ROOT_DIR"
cd "$ROOT_DIR"

if [ ! -x "$ROOT_DIR/node_modules/.bin/gltf-transform" ]; then
  [ -f package.json ] || npm init -y >/dev/null 2>&1
  npm install --no-audit --no-fund \
    @gltf-transform/cli \
    @gltf-transform/core \
    @gltf-transform/extensions \
    @gltf-transform/functions \
    meshoptimizer \
    sharp >/dev/null
fi

if [ ! -x "$ROOT_DIR/ktx/bin/ktx" ]; then
  curl -sSL -L "https://github.com/KhronosGroup/KTX-Software/releases/download/v4.3.2/KTX-Software-4.3.2-Linux-x86_64.tar.bz2" -o /tmp/ktx-software.tar.bz2
  mkdir -p "$ROOT_DIR/ktx"
  tar -xjf /tmp/ktx-software.tar.bz2 -C "$ROOT_DIR/ktx" --strip-components=1
  rm -f /tmp/ktx-software.tar.bz2
fi

"$ROOT_DIR/node_modules/.bin/gltf-transform" --version
"$ROOT_DIR/ktx/bin/ktx" --version
