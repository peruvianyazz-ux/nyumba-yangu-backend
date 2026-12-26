# Maze production Worker secrets: rotation and recovery

## What this manages

The script provisions seven independent Cloudflare Worker Secrets for `nyumba-yangu-backend`:

- `DARAJA_KEK_SECRET`
- `CARD_ECR_KEK_SECRET`
- `ETIMS_KEK_SECRET`
- `MAZE_LICENSE_SECRET`
- `R2_SIGNING_SECRET`
- `AD_CLICK_SECRET`
- `PARTNER_CLICK_SECRET`

The values are generated on the operator's computer and uploaded directly to Cloudflare. They are not committed, printed, put in D1, or uploaded to GitHub Actions.

## Rotation impact — read before confirming

Replacing these keys changes the ability to decrypt or validate data created with the previous keys:

| Key | Possible impact |
|---|---|
| DARAJA_KEK_SECRET | Existing encrypted M-Pesa/Daraja business credentials may need to be entered again. |
| ETIMS_KEK_SECRET | Existing encrypted eTIMS credentials may need to be entered again. |
| CARD_ECR_KEK_SECRET | Existing encrypted card/ECR credentials may need to be entered again. |
| MAZE_LICENSE_SECRET | Previously issued signed licence tokens may need to be reissued. |
| R2_SIGNING_SECRET | Previously issued signed storage links stop validating; they are normally short-lived. |
| AD_CLICK_SECRET / PARTNER_CLICK_SECRET | Previously signed ad/partner click links may stop validating; they are normally short-lived. |

Also verify any encrypted platform STK profiles in `platform_config`. If present, the relevant M-Pesa credentials may need to be re-entered after rotation. Do not perform this rotation after real customers are onboarded unless a tested re-encryption/migration process is available.

## Production key-rotation restriction

**The setup procedure below is for first-time provisioning or disposable test environments only. Do not use it to rotate keys already protecting production customer data.** Replacing `DARAJA_KEK_SECRET`, `ETIMS_KEK_SECRET`, or `CARD_ECR_KEK_SECRET` without a key-versioned re-encryption migration can make existing encrypted credentials permanently unreadable. Existing signed licence tokens and click signatures may also stop validating.

Before any production rotation, implement and test versioned key identifiers, dual-key decryption/verification, re-encryption of all affected records, rollback and recovery procedures, and a staged cutover. This script does not implement that migration and must not be treated as a production key-rotation mechanism.

## First-time setup

Requirements: Node.js 22+, repository checked out locally, Git Bash (or WSL) for the wrapper, and permission to manage Worker secrets.

From the repository root:

```bash
npx wrangler login
bash scripts/rotate-cloudflare-secrets.sh
```

The script asks for the confirmation word `ROTATE`. It then:

1. Generates seven independent random 384-bit values locally.
2. Generates a separate random 256-bit recovery master key.
3. Encrypts the seven values into an AES-256-GCM vault, with a scrypt-derived encryption key.
4. Saves the encrypted vault under `secure-backups/` (gitignored; file permissions restricted where supported).
5. Displays the master key once. It is not written into the vault or repository.
6. Uploads each value directly to Cloudflare with Wrangler and verifies that all seven secret names are listed.

### Protect the two recovery items separately

- **Master recovery key:** copy the 64-character hexadecimal key shown in the terminal. Store it offline in a locked physical safe or a trusted password manager. Do not put it in GitHub, the repository, D1, email, or the same USB/device as the only vault copy.
- **Encrypted vault:** keep the `.vault` file in `secure-backups/` and make a second copy on an encrypted USB or other secure backup. The vault alone cannot reveal the keys without the master key.
- Never paste either item into ChatGPT, a GitHub issue, a workflow log, or a support ticket.
- Do not delete the vault or master key after successful upload. Cloudflare does not reveal secret values again.

The `secure-backups/` folder is gitignored. Do not force-add it.

## Recover or reinstall from the vault

If the Worker must be rebuilt, or an upload was interrupted, use the existing encrypted vault and the separately stored master key:

```bash
bash scripts/rotate-cloudflare-secrets.sh --restore secure-backups/NAME-OF-YOUR-VAULT.vault
```

Replace the example filename with the exact filename shown when the vault was created. Paste the master key only into the local terminal prompt. The script decrypts locally and re-uploads the same seven values; it does not print them. If an upload fails, keep both recovery items and use this restore command rather than generating another set.

## After first installation

1. Wait for Cloudflare to finish applying the secret updates.
2. Sign in to Maze and check the consumer/business sign-in, business dashboard, POS/till flow, and a storage-backed page.
3. Re-enter and verify the M-Pesa/Daraja, eTIMS, card/ECR, and STK profile credentials for any test business that uses them. Reissue test licences if needed.
4. Check Cloudflare secret names with `npx wrangler secret list --name nyumba-yangu-backend`. This displays names, not values.
5. Keep the old D1 key records for now. Only remove them after the application checks pass and a separate read-only query confirms exactly which legacy rows exist. Never run a broad `DELETE` against `kv_store`.

## Safety rules

- Do not put any of these values in `wrangler.toml` `[vars]`; use Cloudflare's encrypted Secret type.
- Do not share the master key and vault in the same location.
- Do not rotate again casually. A future rotation with live customer data requires a tested re-encryption plan.
- The script does not delete D1 records, alter business data, or deploy application code.
