#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1
echo "正在启动属灵阅读进度手账..."
node src/server.mjs --open
