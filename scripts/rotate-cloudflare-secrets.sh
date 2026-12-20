#!/usr/bin/env bash
# Creates an encrypted local recovery vault, then installs seven independent Cloudflare Worker secrets.
# The vault is gitignored; the separate master key is shown once for offline storage.
set -euo pipefail
cd "$(dirname "$0")/.."
command -v node >/dev/null || { echo "Node.js 22 or newer is required."; exit 1; }
node scripts/rotate-cloudflare-secrets.mjs "$@"
