#!/usr/bin/env bash
# Installs and starts the web app at http://localhost:5199. Needs Node 22.12+.
# No wallet, keys or environment variables: it talks to Stellar testnet.
set -euo pipefail
cd "$(dirname "$0")/../web"
[ -d node_modules ] || npm ci
exec npm run dev
