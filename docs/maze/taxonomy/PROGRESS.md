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
- Branch feat/taxonomy-release-1. Migration 0107 (additive), publish step for platform admins, category browser under More. Merged and deployed 25 Dec (PR 308).
- After merge: a platform admin presses Publish in the admin console.
- Recovery: redeploy the previous Worker; it does not read the new tables. Do not drop them.
- Validation: npm test 1194 pass, 0 fail, 2 skipped; tsc, build, migration check, secret scan PASS; Chromium layout check of the browser at phone, tablet and desktop sizes PASS. Admin Publish button in a browser NOT RUN; native apps NOT RUN; live site NOT RUN.
- Note: scripts/generate-v2-schema-bootstrap.ts output does not match the committed bootstrap file and breaks local bootstrap. The 0107 block was appended by hand. Do not regenerate the whole file until the script is fixed.
- Not included yet: Kiswahili translations.

## Release 2: categories on products (26 Dec 2026)
- Branch feat/taxonomy-products. Migration 0108 (additive): business categories, product links, category snapshot on sale lines (filled by the database when a line first arrives; returns copy the original).
- Screens: set categories (bulk) from Inventory; filters in Inventory, Quick POS, stock count, Mall and Vendor Prices; count one category at a time.
- Legacy category field and tax behaviour unchanged.
- Limits: sale snapshot is taken by the server, so an offline sale gets the category the product has when it syncs. Mall and Vendor Prices filter the listings already loaded. Own custom categories, brands and reports by category are not built.
- Recovery: redeploy the previous Worker; it ignores the new tables and columns. Do not drop them.
- Validation: npm test 1194 pass, 1 fail (generated permissions doc was stale), 2 skipped; doc regenerated and that file re-run 8/8 PASS. tsc, build, migration check, secret scan PASS. Browser check of set categories, Inventory, Quick POS and Mall PASS; Vendor Prices screen NOT RUN; live site NOT RUN. Stock count by category in a browser PASS (with products in vendor_skus). GitHub CI PASS on 9820033.
- Fixed 26 Dec 2026: stock count and sale categories work on standard storage (see docs/maze/PROGRESS.md).

## Release 3: brands (26 Dec 2026)
- Branch feat/taxonomy-brands, on top of PR 315. Migration 0110 (additive). Brands under Inventory, verification requests reviewed by platform admins. Product brand text is kept. Manufacturer tables are created; no screens yet. Waiting for owner merge approval.

## Release 4: fields by category (26 Dec 2026)
- Branch feat/taxonomy-fields. Migration 0111 (additive). Product details under Inventory: standard fields for general retail, plus each business's own fields. Values are checked by type; required fields cannot be cleared.
- Differences from the plan: standard fields ship with the app instead of database template rows; values are per product only. Expiry, batch, serial and warranty stay in their existing records. Other business types get standard fields in release 8. Waiting for owner merge approval.

## Release 5: adding, sorting and selling (27 Dec 2026)
- Releases 3 and 4 above are merged.
- Branch feat/taxonomy-selling. No migration, no new routes. Category button and name-based suggestion on each product row, filed when a new product is saved; suggestions in Set categories, including accept-all with a confirmation that lists them; Quick POS can narrow a category to its sub-categories. Nothing is filed without a tap.
- Fix: the Brands and Product details buttons had squeezed the Inventory category filters into a narrow column on phones. The filters now have their own row.
- Limits: suggestions match English category names and aliases only; no match or a tie gives no suggestion.
- Recovery: redeploy the previous Worker.
- Waiting for owner merge approval.

## Release 6: reports by category (27 Dec 2026)
- Release 5 above is merged (PR 320).
- Branch feat/taxonomy-reports. No migration, no new routes. Summary has sales and purchases by category for the chosen dates, with CSV download. New purchases now save their category, as sales already did.
- Each record keeps the category it was saved with; returns use their sale's. Earlier records are not back-filled and show as No category.
- Differences from the plan: no database columns for purchase categories (they are kept on the purchase record, where the app reads it). B2B order lines and supplier attribution are not built.
- Limits: the report covers the records the Summary already holds. An offline sale gets the category the product has when it syncs.
- Recovery: redeploy the previous Worker.
- Waiting for owner merge approval.

## Release 7: Mall filters and search (27 Dec 2026)
- Release 6 above is merged (PR 321).
- Branch feat/taxonomy-mall. No migration, no new routes. Mall and shop pages have department, category and brand chips. The Mall narrows on the server before its 400-listing limit, and search matches category names.
- Shoppers see standard category names only. Stock changes do not rewrite the search index (tested).
- Difference from the plan: no category or brand columns on listings. The server reads the category links directly, so a moved product needs no copy or rebuild.
- Limits: brands are the text the seller typed, matched ignoring case. The filter list reads up to 2000 distinct combinations per request. Text search without a filter still covers the newest 400 listings, as before.
- Recovery: redeploy the previous Worker.
- Waiting for owner merge approval.

## Release 8: all business types (27 Dec 2026)
- Release 7 above is merged (PR 323).
- Branch feat/taxonomy-all-types. No migration, no new routes, list version v1 unchanged. Standard product fields for the other 20 business types, none required. Regulated groups checked against Kenyan law in RELEASE_8_REVIEW.md.
- A business's own field replaces a standard field of the same name, so earlier entries stay visible.
- Limits: the app marks regulated categories but enforces no age, prescription or licence rule. Field names are English only.
- Recovery: redeploy the previous Worker. Saved values stay in the database.
- Waiting for owner review and merge approval.

## Release 9: guided adoption (27 Dec 2026)
- Release 8 above is merged (PR 325).
- Branch feat/taxonomy-adoption. No migration, no new routes. Inventory shows how many products have no category and steps through them by suggested category. Nothing is filed until confirmed.
- Screen 8 (category update) is not built: only list version v1 exists. Build it, with per-business version acceptance, together with v2.
- Recovery: redeploy the previous Worker.
- Waiting for owner merge approval.

## Release 9: product intelligence, store aisles and Mall category navigation (27 Dec 2026)
- PR 330 adds category suggestions using product name, brand, description and structured product details; suggestions remain advisory and require confirmation.
- Adds English and Kiswahili aliases for common Kenyan retail terms, published as taxonomy v2. A platform admin must publish v2 after deployment; v1 remains immutable.
- Adds business-owned physical aisle records and one default aisle per standard category. Product details show the assigned aisle to shoppers; this is separate from taxonomy, warehouse and stock locations.
- Mall Explore gains category tiles based on categories with live public listings. Selecting a department or subcategory opens the filtered Mall catalogue.
- Legacy product category fields, POS, tax calculations and historical sale snapshots remain unchanged. Tax-band mapping is a separate compliance workflow and is not inferred from product category.
