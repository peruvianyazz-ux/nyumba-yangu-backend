# Maze Android Release Signing & Keystore Runbook

Maze distributes two Android flavors built by `.github/workflows/build-apps.yml`:
- **Consumer (`maze.apk`)**: `com.mazetechnologies.maze`
- **Business (`maze-business.apk`)**: `com.mazetechnologies.maze.business`

Both flavors must always be signed with the **same permanent release keystore** so new releases can update existing user installations in place. Never generate or commit a `.keystore` or `.jks` file inside the Git repository (`*.keystore` and `*.jks` are ignored in `.gitignore`).

---

## 1. Owner One-Time Keystore Creation (Run Locally Outside the Repo)

Run this **once** on a trusted owner machine with JDK 21 `keytool` installed, storing the keystore outside the repository directory. Omit `-storepass` and `-keypass` flags so `keytool` prompts interactively and does not record passwords in shell history:

```bash
mkdir -p ~/maze-secrets && chmod 700 ~/maze-secrets

keytool -genkeypair -v \
  -keystore ~/maze-secrets/maze-release.keystore \
  -alias maze \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000 \
  -dname "CN=Maze, OU=Mobile, O=Maze Technologies, L=Nairobi, S=Nairobi, C=KE"

chmod 600 ~/maze-secrets/maze-release.keystore
```

When prompted:
1. Enter a strong, unique **keystore password** (`>= 16` characters, randomly generated).
2. Enter a strong, unique **key password** for the `maze` alias (or press Enter to reuse the keystore password if PKCS12 prompts).
3. Record the certificate SHA-256 fingerprint for release verification:
   ```bash
   keytool -list -v -keystore ~/maze-secrets/maze-release.keystore -alias maze
   ```

---

## 2. Encrypted Backup & Recovery

Losing the release keystore permanently breaks in-place APK upgrades for sideloaded users (and requires an upload-key reset if using Google Play App Signing).

1. Store **all three items** together in at least **two independent encrypted locations**:
   - The `maze-release.keystore` file
   - The keystore password (`ANDROID_KEYSTORE_PASSWORD`) and key password (`ANDROID_KEY_PASSWORD`)
   - The key alias (`ANDROID_KEY_ALIAS`, e.g. `maze`) and recorded SHA-256 fingerprint
2. Recommended backup locations:
   - Organization password manager (encrypted vault entry + file attachment)
   - Dedicated encrypted offline backup volume / hardware security backup stored in a secure physical location
3. Verify the backup before deleting any temporary copy by testing a restore into a temporary directory and running `keytool -list` against the restored file, then shredding/removing the temporary test copy.

---

## 3. Configure GitHub Actions Secrets

Encode the keystore as single-line Base64 (without committing any output file):

- **macOS**:
  ```bash
  base64 -i ~/maze-secrets/maze-release.keystore | tr -d '\n'
  ```
- **Linux**:
  ```bash
  base64 -w 0 ~/maze-secrets/maze-release.keystore
  ```

Add these four repository secrets in GitHub (**Settings > Secrets and variables > Actions > New repository secret**):

| Secret Name | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Single-line Base64 contents of `maze-release.keystore` |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password chosen during `keytool -genkeypair` |
| `ANDROID_KEY_ALIAS` | Key alias (e.g. `maze`) |
| `ANDROID_KEY_PASSWORD` | Key password for the alias |

---

## 4. CI Workflow Behavior (`.github/workflows/build-apps.yml`)

- **Release tag builds (`v*` / `V*`)**: Fail immediately if any of the four `ANDROID_*` signing secrets is missing or if `keytool -list` verification fails. Builds `./gradlew assembleRelease`, aligns with `zipalign`, signs with `apksigner` using `env:ANDROID_KEYSTORE_PASSWORD` / `env:ANDROID_KEY_PASSWORD`, verifies with `apksigner verify`, and deletes the temporary decoded keystore on exit.
- **Manual test runs (`workflow_dispatch`)**:
  - **All 4 secrets present**: Produces release-signed APKs.
  - **All 4 secrets absent**: Logs a warning and builds `./gradlew assembleDebug` APKs signed only with the ephemeral Android SDK debug key for manual QA testing.
  - **Partial secrets (1–3 of 4 present)**: Fails closed to prevent silent misconfiguration.

---

## 5. Verify Release APKs Locally

After downloading an artifact from a tagged build, confirm the signing certificate SHA-256 matches your backed-up keystore fingerprint:

```bash
apksigner verify --print-certs maze.apk
apksigner verify --print-certs maze-business.apk
```
