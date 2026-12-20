#!/usr/bin/env bash
# Generates seven fresh random secrets on THIS machine and stores each directly as a Cloudflare Worker secret.
# Values are piped from openssl into wrangler: never printed, never written to a file, never in shell history.
# Run it yourself, logged in to Cloudflare (npx wrangler login). Read docs/maze/SECRETS_RUNBOOK.md first.
set -euo pipefail
umask 077

WORKER_NAME="${WORKER_NAME:-nyumba-yangu-backend}"
SECRETS=(DARAJA_KEK_SECRET CARD_ECR_KEK_SECRET ETIMS_KEK_SECRET MAZE_LICENSE_SECRET R2_SIGNING_SECRET AD_CLICK_SECRET PARTNER_CLICK_SECRET)

command -v openssl >/dev/null || { echo "openssl is required"; exit 1; }
command -v npx >/dev/null || { echo "npx (Node) is required"; exit 1; }

echo "Worker: ${WORKER_NAME}"
echo "Secrets that already exist on the Worker (names only):"
npx wrangler secret list --name "${WORKER_NAME}" 2>/dev/null | grep -oE '"name": *"[A-Z0-9_]+"' | sed 's/"name": *//' || echo "(none listed)"
echo
echo "This will CREATE OR REPLACE: ${SECRETS[*]}"
echo "Anything already encrypted or signed with the old values (stored M-Pesa, eTIMS and card terminal credentials, issued licences, signed storage links) stops working and must be re-entered or re-issued."
read -r -p "Type ROTATE to continue: " confirm
[ "${confirm}" = "ROTATE" ] || { echo "Cancelled."; exit 1; }

for name in "${SECRETS[@]}"; do
  # 48 random bytes, base64, no newline: about 384 bits. Each secret gets its own independent value.
  openssl rand -base64 48 | tr -d '\n' | npx wrangler secret put "${name}" --name "${WORKER_NAME}" >/dev/null
  echo "set: ${name}"
done

echo
echo "Done. Next: follow 'After the secrets are set' in docs/maze/SECRETS_RUNBOOK.md (verify, then remove the old copies from the database)."
