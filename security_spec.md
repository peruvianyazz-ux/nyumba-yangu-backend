# Maze® Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default Deny**: All paths not explicitly matched under `/databases/{database}/documents` are denied.
2. **PII Split Isolation**: Non-PII public profile fields (`username`, `role`) live strictly in `/users/{userId}/public/profile`. PII (`email`, `phoneNumber`, `authProvider`) lives strictly in `/users/{userId}/private/info` and is readable only by the owner (`request.auth.uid == userId`) or verified admins.
3. **No Self-Assigned Admin**: Client writes to `/admins/{userId}` are forbidden (`if false`). Public profiles only allow `role` in `['consumer', 'vendor']`.
4. **Verified Identity Gate**: Writes require `request.auth != null` AND either `request.auth.token.email_verified == true` or `request.auth.token.firebase.sign_in_provider == 'phone'`.
5. **Temporal Integrity**: `createdAt == request.time` on create; `createdAt == existing().createdAt && updatedAt == request.time` on update.
6. **Strict Schema & Size Guards**: Every `create` validates exact required and allowed keys via `hasAll` + `hasOnly`; every `update` isolates modifiable fields with `affectedKeys().hasOnly(...)`; every string checks `.size()`.

## 2. The "Dirty Dozen" Attack Payloads (Expected: PERMISSION_DENIED)
1. **Identity Spoofing on Create**: User `u_attacker` writes `/users/u_victim/public/profile` with `uid: "u_attacker"`.
2. **Body UID Mismatch**: User `u_attacker` writes `/users/u_attacker/public/profile` with `uid: "u_victim"`.
3. **Self-Assigned Admin Role**: User `u_attacker` writes `/users/u_attacker/public/profile` with `role: "admin"`.
4. **Admin Collection Poisoning**: User `u_attacker` writes `/admins/u_attacker` to escalate privileges.
5. **Shadow / Ghost Field Injection**: User `u_attacker` includes `isVerified: true` inside `/users/u_attacker/private/info`.
6. **Unverified Email Spoof**: Sign-in token has `email: "mazeverif@gmail.com"` with `email_verified: false`.
7. **Cross-User PII Read**: Signed-in user `u_attacker` performs `get` on `/users/u_victim/private/info`.
8. **Blanket List Query Scraping**: Signed-in user `u_attacker` queries `/users/{victim}/private` without ownership match.
9. **Path Variable ID Poisoning**: Client targets `/users/../../../etc/passwd/public/profile` or 200-char ID.
10. **Immutable CreatedAt / UID Mutation**: User updates `/users/u_attacker/public/profile` changing `createdAt` or `uid`.
11. **Client Timestamp Forgery**: User creates `/users/u_attacker/public/profile` with backdated `createdAt: "2020-01-01T00:00:00Z"`.
12. **Oversized String Exhaustion**: User sets `username` to a 500-character string or `email` to 5,000 characters.
