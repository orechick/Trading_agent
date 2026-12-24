#!/bin/bash
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null || { echo "Install Node.js first: https://nodejs.org"; read -r; exit 1; }
[ -d node_modules ] || npm ci --omit=dev || { read -r; exit 1; }
node collector.mjs
