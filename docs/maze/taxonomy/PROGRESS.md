# Taxonomy work: progress (resume from here)

Branch: docs/taxonomy-batch-1. Ask before any merge or deploy. Batches 1-3 are design only.

| Batch | Work | Status |
|---|---|---|
| 1 | Compare category lists with app; owner approves | APPROVED 24 Dec (all 3 decisions) |
| 2 | Database design and migration plan | APPROVED (Batch 2.1 with six fixes) |
| 3 | Screen designs and rollout plan | Written; WAITING FOR "start building" (25 Dec) |
| 4 | Category foundation and business templates | not started |
| 5 | Business customisation, existing products, bulk classification | not started |
| 6 | Brands | not started |
| 7 | Product fields, variants, batches, serials | not started |
| 8 | Product entry, stock, POS, procurement screens | not started |
| 9 | Mall filters and search | not started |
| 10 | Kiswahili and other languages | not started |
| 11 | Regulated goods and tax classes (needs legal check) | not started |
| 12 | Reports, taxonomy updates, final checks | not started |

Next step: get explicit approval to build, then release 1 of the batch 3 plan (core tables and read-only standard categories). Ask before every merge. The plan groups work into releases 1-9; use it instead of rows 4-12 above.

## Owner decisions (24 Dec 2026)
- Add a new product-category field; leave the existing `category` field and tax behaviour unchanged.
- Add event tickets, equipment-hire groups, made-to-order and alterations.
- Latest owner decisions take precedence over specification v0.2. Fix weaknesses found in the proposed lists.
- Repository is public: keep the specification, detailed designs and any security findings out of it.
- Batch 2 design doc (private): https://claude.ai/artifact/8Gitjd2CQEzJ4N3KKic8N5
- Batch 2.1 review and fixes (private): https://claude.ai/artifact/Db3xDdTNUjmhXPxBegXELC
- Batch 3 screens (private): https://claude.ai/artifact/QZNwJGHkaAeQGE1shF7YtX
- Batch 3 implementation plan (private): https://claude.ai/artifact/UBtKExrce66nSv8edfripw

## Release 1: read-only standard categories (25 Dec 2026)
- Branch feat/taxonomy-release-1. Migration 0107 (additive), publish step for platform admins, category browser under More. Not merged, not deployed.
- After merge: a platform admin presses Publish in the admin console.
- Recovery: redeploy the previous Worker; it does not read the new tables. Do not drop them.
- Validation: npm test 1194 pass, 0 fail, 2 skipped; tsc, build, migration check, secret scan PASS; Chromium layout check of the browser at phone, tablet and desktop sizes PASS. Admin Publish button in a browser NOT RUN; native apps NOT RUN; live site NOT RUN.
- Note: scripts/generate-v2-schema-bootstrap.ts output does not match the committed bootstrap file and breaks local bootstrap. The 0107 block was appended by hand. Do not regenerate the whole file until the script is fixed.
- Not included yet: Kiswahili translations.
