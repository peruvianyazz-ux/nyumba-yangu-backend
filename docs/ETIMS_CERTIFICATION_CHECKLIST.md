# KRA eTIMS Integrator Certification Checklist — Maze POS & ERP

**Last Updated:** 2026-12-07  
**Target Environment:** KRA eTIMS OSCU (Cloudflare Worker direct HTTPS) & VSCU (Localhost JAR relay for offline Electron/Desktop)  
**Status Legend:**  
- `done` — Implemented and verifiable in the current codebase (schema, Worker routes, shared pure logic, UI, and/or unit tests).  
- `in progress` — Data model, payload builders, D1 persistence, and UI are implemented; outbound live KRA OSCU/VSCU endpoint dispatch or automated background retry cron requires sandbox completion.  
- `to do` — Requires external KRA accreditation artifacts, live sandbox/production credentials, signed UAT evidence, or unbuilt KRA pull endpoints.

---

## 1. Required Certification Documents & Governance Artifacts

| ID | Document / Artifact | Status | Codebase Evidence / Gap Notes |
| --- | --- | --- | --- |
| DOC-01 | KRA eTIMS Integrator Application Form & Developer Registration Dossier | `to do` | Legal & KRA Developer Portal onboarding outside repository. |
| DOC-02 | Valid Integrator KRA PIN & Tax Compliance Certificate (TCC) | `to do` | Company compliance certificate; seed regulatory rules remain flagged `NEEDS_VERIFICATION` in `migrations/0037_etims_compliance_tracker.sql`. |
| DOC-03 | Solution Architecture & Data-Flow Specification (OSCU + VSCU + Offline POS) | `in progress` | Documented across `docs/BACKEND_POLICY.md`, `src/shared/etimsCrypto.ts`, and `worker/modules/etims/routes.ts`; export formal PDF diagram for KRA review. |
| DOC-04 | Security Controls & `cmcKey` Encryption Specification | `done` | `src/shared/etimsCrypto.ts` implements `XChaCha20-Poly1305` encryption at rest for `cmcKey`, SHA-256 checksum verification, and strict HTTPS/SSRF hostname allowlists (`etims.kra.go.ke` / `etims-sbx.kra.go.ke`). |
| DOC-05 | Non-Compliant Offline Receipt & Provisional Copy Policy | `done` | `getEtimsComplianceBadge` (`src/shared/etims/compliance.ts`) enforces strict separation in `src/components/BusinessModals.tsx`, `src/lib/pdfGenerator.ts`, and `src/components/etims/EtimsCompliancePanel.tsx`: receipts stay labelled `PROVISIONAL` until `status === 'accepted'` with non-empty `cu_invc_no`. |
| DOC-06 | Sample Thermal Receipt, Tax Invoice & Credit Note Printouts (80mm & A4 PDF) | `done` | Implemented in `PosReceiptModal` (`src/components/BusinessModals.tsx`) and `downloadBusinessSummaryPdf` / `printBusinessSheet` (`src/lib/pdfGenerator.ts`); export KRA sandbox PDF captures during UAT. |
| DOC-07 | Sequential Numbering & Offline Conflict/Duplicate Prevention Design | `done` | Atomic D1 counter increments (`etims_counters` / `etims_submissions.invc_no` / `etims_stock_movements.sar_no`) plus `UNIQUE(business_id, idempotency_key)` and `UNIQUE(business_id, source_type, source_id)` in `migrations/0037_etims_compliance_tracker.sql`. |
| DOC-08 | Sandbox UAT Evidence Pack (JSON Request/Response Logs & Signed Receipts) | `to do` | Must be captured against `etims-sbx.kra.go.ke` once sandbox TIN/BHF/Serial credentials are issued. |
| DOC-09 | Operational Incident, Rejection Triage & Reconciliation SOP | `done` | Admin rejection queue + resolution workflow in `worker/modules/etims/routes.ts` and `src/components/etims/AdminEtimsRejectionsPanel.tsx`; ledger reconciliation via `GET /api/v2/etims/reconciliation`. |

---

## 2. KRA eTIMS Technical & Functional Certification Test Cases

### A. Device Initialization, Security & Reference Data

| Test ID | KRA Endpoint / Capability | Expected Certification Behavior | Status | Codebase Reference & Notes |
| --- | --- | --- | --- | --- |
| TC-INIT-01 | `selectInitOsdcInfo` | Initialize branch OSCU device (`tin`, `bhfId`, `dvcSrlNo`), persist `sdcId`, `mrcNo`, `intrlData`, `signKey`, and encrypted `cmcKey`. | `done` | `initializeOscuDevice` (`src/shared/etimsCrypto.ts`), `POST /api/business/etims/init-device` (`worker/index.ts`). |
| TC-INIT-02 | `cmcKey` Storage & Transport Guard | `cmcKey` never returned in plaintext to client; outbound OSCU blocked on non-KRA hosts or private IPs (VSCU localhost-only exception). | `done` | `encryptCmcKey` / `decryptCmcKey` & `validateOscuEndpointUrl` (`src/shared/etimsCrypto.ts`). |
| TC-INIT-03 | `selectCodeList` | Connection probe & KRA standard code retrieval with `lastReqDt`. | `done` | `testOscuConnection` (`src/shared/etimsCrypto.ts`), `POST /api/business/etims/test-connection` (`worker/index.ts`). |
| TC-INIT-04 | `selectBhfList` / `selectNoticeList` / `selectItemClsList` | Pull branch metadata, KRA regulatory notices, and UNSPSC item classifications dynamically into D1. | `to do` | Endpoint clients for branch/notice/classification sync not yet added; `etims_regulatory_rules` seeded as `NEEDS_VERIFICATION`. |
| TC-INIT-05 | VSCU Localhost JAR Relay (`Electron` offline mode) | Route desktop POS fiscalization through `http://localhost:<port>` VSCU JAR when WAN unavailable. | `in progress` | VSCU mode flags & host validation exist in `EtimsVendorConfig` (`src/shared/etims.ts`, `src/shared/etimsCrypto.ts`); direct Electron VSCU UAT integration pending JAR testing. |

### B. Sales Invoices, Credit Notes, Queueing & Compliance Labelling

| Test ID | KRA Endpoint / Capability | Expected Certification Behavior | Status | Codebase Reference & Notes |
| --- | --- | --- | --- | --- |
| TC-SALE-01 | `saveTrnsSalesOsdc` — Standard B2C & B2B Sale (`rcptTyCd='S'`) | Tax buckets A–E, `custTin` (optional B2C / validated KRA PIN for B2B), `pmtTyCd` mapping, monotonic `invcNo`. | `done` | `buildSaveTrnsSalesOsdcPayload` (`src/shared/etims.ts`), `transmitOscuSalesReceipt` (`src/shared/etimsCrypto.ts`), `POST /api/business/etims/fiscalize` (`worker/index.ts`). |
| TC-SALE-02 | `saveTrnsSalesOsdc` — Credit Note (`rcptTyCd='R'`) | References `orgInvcNo` and KRA refund reason codes `01`–`06`; restocks only for codes `01, 02, 05, 06` (`03`/`04` do not restock). | `done` | `KRA_REFUND_REASONS` (`src/shared/etims.ts`), `POST /api/business/etims/credit-note` (`worker/index.ts`). |
| TC-SALE-03 | QR Code & Receipt Signature Formatting | Receipt displays `CU` invoice number, `SDC ID`, `MRC`, hyphenated receipt signature, timestamp, and scannable KRA verification URL. | `done` | `buildKraQrVerificationUrl`, `formatKraHyphenatedCode`, `formatKraDateAndTime` (`src/shared/etims.ts`), `PosReceiptModal` (`src/components/BusinessModals.tsx`). |
| TC-SALE-04 | Offline Receipt Strict Non-Tax-Invoice Labelling | Any offline, queued, sent, retrying, or rejected receipt (or missing `cu_invc_no`) MUST render as `PROVISIONAL` / `Not a Compliant Tax Invoice` across UI, thermal print, plain-text/WhatsApp share, and PDFs. | `done` | `getEtimsComplianceBadge` (`src/shared/etims/compliance.ts`), `PosReceiptModal` (`src/components/BusinessModals.tsx`), `pdfGenerator.ts`, `compliance.test.ts`. |
| TC-SALE-05 | Per-Invoice Submission Lifecycle (`queued` -> `sent` -> `accepted`/`rejected`/`retrying`) | Validated state transitions, immutable event audit trail, exponential retry backoff (`retrying`), and OSCU dispatch retry. | `done` | `worker/modules/etims/routes.ts` (`POST /api/v2/etims/submissions/:id/transition`), `src/shared/etims/compliance.ts`, `EtimsCompliancePanel.tsx`. |
| TC-SALE-06 | Automated Background Cron Queue Flusher | Cloudflare Worker scheduled trigger drains `queued`/`retrying` rows when `next_retry_at <= now` within free-tier CPU limits. | `to do` | Manual/on-demand transition & OSCU dispatch implemented; scheduled Cloudflare `scheduled()` cron handler in `wrangler.toml` / Worker pending. |

### C. Buyer-Initiated & Reverse Invoicing (Small / Unregistered Suppliers)

| Test ID | KRA Endpoint / Capability | Expected Certification Behavior | Status | Codebase Reference & Notes |
| --- | --- | --- | --- | --- |
| TC-PURCH-01 | Small Supplier / Reverse Invoice Capture | Record purchase from unregistered/small supplier (`TIN` optional/validated, National ID fallback, effective-dated DB VAT & WHT rules). | `done` | `etims_reverse_invoices` (`migrations/0037_etims_compliance_tracker.sql`), `calculateReverseInvoiceMinor` (`src/shared/etims/compliance.ts`), `POST /api/v2/etims/reverse-invoices`. |
| TC-PURCH-02 | Balanced General Ledger & Tax Registry Posting | Post double-entry journal (`1350`/`5296` Inventory/Expense, `2100` Input VAT if VAT-registered, `2120` WHT Payable, `2010`/`1010`/`1020`/`1030` Settlement) + `transaction_tax_records`. | `done` | `buildReverseInvoiceJournalInput` (`src/shared/etims/compliance.ts`), `postJournal` (`worker/modules/etims/routes.ts`), verified in `compliance.test.ts`. |
| TC-PURCH-03 | `trnsPurchase/saveTrnsPurchase` Live OSCU Transmission | Transmit buyer-initiated/reverse purchase payload to KRA OSCU endpoint and store returned KRA signature / `cu_invc_no`. | `in progress` | Payload builder `buildBuyerInitiatedTrnsPurchasePayload` & linked `etims_submissions` tracker row are `done`; outbound OSCU `fetch` helper wiring to `/trnsPurchase/saveTrnsPurchase` pending sandbox verification. |

### D. Stock Master & Stock Movement Reporting (`saveItem`, `saveStockMaster`, `saveStockIO`)

| Test ID | KRA Endpoint / Capability | Expected Certification Behavior | Status | Codebase Reference & Notes |
| --- | --- | --- | --- | --- |
| TC-STK-01 | `saveItem` & `saveStockMaster` Alignment | Map SKUs to KRA `itemCd`, UNSPSC `itemClsCd`, `pkgUnitCd`, `qtyUnitCd`, `taxTyCd`, and milli-unit `rsd_qty_milli` stock balances per branch. | `done` | `etims_stock_master` (`migrations/0037`), `buildKraStockMasterPayload` (`src/shared/etims/compliance.ts`), `POST /api/v2/etims/stock-master/sync`. |
| TC-STK-02 | `saveStockIO` Movement Codes (`01`–`06`, `11`–`16`) | Track sequential `sarNo` per business, `sarTyCd` direction (`in`/`out`), quantity in milli-units, and resulting stock master balance update. | `done` | `etims_stock_movements`, `buildKraStockIoPayload` (`src/shared/etims/compliance.ts`), `POST /api/v2/etims/stock-movements`. |
| TC-STK-03 | Shrinkage, Spoilage & Adjustment Ledger Posting | Post balanced `INVENTORY_ADJUSTMENT` journals (`1350` Inventory vs `5260` Shrinkage/Write-off) for codes `06`, `15`, `16`. | `done` | `buildEtimsStockMovementJournalInput` (`src/shared/etims/compliance.ts`), `POST /api/v2/etims/stock-movements`, verified in `compliance.test.ts`. |
| TC-STK-04 | Live OSCU `saveItem` / `saveStockMaster` / `saveStockIO` HTTP Dispatch | Transmit queued stock master & stock movement payloads directly to KRA OSCU and transition sync status to `accepted`/`rejected`. | `in progress` | Payloads & D1 state tracking are `done`; outbound OSCU `fetch` wrappers in `src/shared/etimsCrypto.ts` + sandbox UAT verification remain. |

### E. Reconciliation, Auditability & Admin Rejections Console

| Test ID | KRA Endpoint / Capability | Expected Certification Behavior | Status | Codebase Reference & Notes |
| --- | --- | --- | --- | --- |
| TC-REC-01 | Submissions vs Ledger Reconciliation | Compare per-invoice eTIMS tracker totals (`*_minor`) against posted `journal_entries` & `journal_lines`, classifying `matched`, `unposted_to_ledger`, `unaccepted_by_kra`, and `amount_mismatch`. | `done` | `reconcileEtimsSubmissionsAgainstLedger` (`src/shared/etims/compliance.ts`), `GET /api/v2/etims/reconciliation`, UI view in `EtimsCompliancePanel.tsx`. |
| TC-REC-02 | Cross-Business Admin Rejections Dashboard | Platform admin view listing `rejected` and `retrying` submissions with KRA `result_cd`, `result_msg`, business/branch metadata, and `requeue` / `resolve` / `ignore` actions. | `done` | `GET /api/v2/etims/admin/rejections` & `POST /api/v2/etims/admin/rejections/:id/resolve` (`worker/modules/etims/routes.ts`), `AdminEtimsRejectionsPanel.tsx`, `AdminFullConsole.tsx`. |
| TC-REC-03 | Multi-Tenant Isolation & Idempotency Enforcement | Every eTIMS compliance row carries `business_id` (+ `branch_id` where relevant); Worker validates auth tenancy and `Idempotency-Key` on all writes. | `done` | `migrations/0037_etims_compliance_tracker.sql` & `worker/modules/etims/routes.ts`. |
| TC-REC-04 | Automated Unit Verification (Money, Tax, Compliance & Posting) | Deterministic integer-minor-unit assertions pass locally via `node:test`. | `done` | `src/shared/etims/compliance.test.ts` and `src/shared/etims.test.ts`. |
