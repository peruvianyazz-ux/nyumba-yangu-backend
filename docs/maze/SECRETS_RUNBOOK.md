# Production secrets runbook (Cloudflare Worker secrets)

Secrets covered (seven, each with its own independent random value): `DARAJA_KEK_SECRET`, `CARD_ECR_KEK_SECRET`, `ETIMS_KEK_SECRET`, `MAZE_LICENSE_SECRET`, `R2_SIGNING_SECRET`, `AD_CLICK_SECRET`, `PARTNER_CLICK_SECRET`.

Goal: no key material in the database. `AD_CLICK_SECRET` and `PARTNER_CLICK_SECRET` are new dedicated secrets so ad clicks, partner clicks and storage links no longer share one signing key.

## Why

The Worker looks for each secret in its Cloudflare environment first. If it is missing, a copy can be read from, or generated into, the database table `kv_store` (keys `sys:daraja_kek`, `sys:etims_kek`, `sys:card_ecr_kek`, `sys:license_hmac_key`, `sys:r2_signing_hmac_key`, `sys:ad_click_hmac_key`, `sys:partner_click_hmac_key`). A key kept in the same database as the data it protects gives little protection. Cloudflare secrets live outside the database, are encrypted by Cloudflare and are never shown again after they are set.

## What changes when you rotate (read this before running anything)

| Secret | Effect of a new value |
|---|---|
| DARAJA_KEK_SECRET | Stored M-Pesa credentials (`users.vendor_profile` field `daraja_secrets_enc`) cannot be decrypted. Re-enter them in each business. |
| ETIMS_KEK_SECRET | Stored eTIMS credentials cannot be decrypted. Re-enter them. |
| CARD_ECR_KEK_SECRET | Stored card terminal (ECR) credentials cannot be decrypted. Re-enter them. |
| MAZE_LICENSE_SECRET | Previously issued licence tokens fail verification. Re-issue licences. |
| R2_SIGNING_SECRET | Previously signed storage links stop working (they are short lived). |
| AD_CLICK_SECRET, PARTNER_CLICK_SECRET | Previously issued ad and partner click links stop validating (short lived). |

With only test accounts and no clients this is acceptable. With real clients you would first add a re-encryption step. Do not rotate again after launch without one.

Also note: the code falls back from `R2_SIGNING_SECRET` to the licence and KEK secrets when it is missing. Setting all five, each with its own random value, removes that sharing.

## Before (read only, safe)

1. `npx wrangler secret list --name nyumba-yangu-backend` shows names only. Note which already exist.
2. Optional impact check in the D1 console (read only):
   - `SELECT k FROM kv_store WHERE k LIKE 'sys:%';` lists the database copies.
   - `SELECT COUNT(*) FROM users WHERE vendor_profile LIKE '%daraja_secrets_enc%';` counts businesses with stored M-Pesa credentials.

## Run

On your own computer, logged in with `npx wrangler login`, from the repository root:

```
bash scripts/rotate-cloudflare-secrets.sh
```

It asks you to type ROTATE, generates five independent random values with `openssl`, and pipes each straight into `wrangler secret put`. Values are never printed, saved or pasted anywhere. Never paste a secret value into chat, an issue or a commit.

## After the secrets are set

1. Wait about a minute (each secret change deploys a new Worker version).
2. Check the app: sign in, load a business dashboard, open a storage-backed page. Then re-enter the M-Pesa, eTIMS and card terminal credentials of any test business that uses them and confirm they save and read back.
3. Only after step 2 passes, remove the old copies from the database (D1 console):
   `DELETE FROM kv_store WHERE k IN ('sys:daraja_kek','sys:etims_kek','sys:card_ecr_kek','sys:license_hmac_key','sys:r2_signing_hmac_key','sys:ad_click_hmac_key','sys:partner_click_hmac_key');`
   Then confirm none remain: `SELECT k FROM kv_store WHERE k LIKE 'sys:%hmac%' OR k LIKE 'sys:%kek%';` must return no rows.
4. In production the Worker never generates or stores these keys itself: a missing secret stops the request with an error instead of creating a key in the database. That fail-closed behaviour is why the database copies can be deleted safely.
5. Set `REQUIRE_STAFF_TOKEN` only after the till sign-in test (separate task).

## Rules

- Rotate on suspicion of exposure, or on a schedule you choose once you have clients (and a re-encryption step).
- Keep no copy of the values. Cloudflare does not show them again; rotation replaces them.
- Never put these names in `wrangler.toml` `[vars]` (that would make them plain text).
