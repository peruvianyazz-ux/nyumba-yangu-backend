/**
 * Generates SQL seed files (in safe D1 statement chunks) to populate
 * `canonical_catalog` (500,000+ real Kenyan items) and `transport_routes`
 * in Cloudflare D1 using:
 *   npx tsx scripts/generate-d1-catalog-seed.ts
 *   for f in tmp/d1-seed/*.sql; do npx wrangler d1 execute nyumba-yangu-db --remote --file="$f"; done
 */
import fs from 'node:fs';
import path from 'node:path';
import { getCatalogUniverseStats, iterateKenyaCatalogBatches } from '../src/shared/kenyaCatalog500k.ts';
import { CURATED_KENYA_ROUTES } from '../src/shared/kenyaTransportRoutes.ts';

function sqlEsc(v: unknown): string {
  if (v === undefined || v === null) return 'NULL';
  return `'${String(v).replace(/'/g, "''")}'`;
}

function main(): void {
  const outDir = path.resolve('tmp/d1-seed');
  fs.mkdirSync(outDir, { recursive: true });

  const stats = getCatalogUniverseStats();
  console.log(`Catalog universe total: ${stats.total.toLocaleString()} items across 15 departments.`);

  // 1. Curated Kenyan transport routes SQL file
  const routeLines: string[] = [
    '-- Kenyan curated inter-county & intra-city transport routes',
    ...CURATED_KENYA_ROUTES.map(
      (r) =>
        `INSERT OR REPLACE INTO transport_routes (id, origin_county, origin_town, destination_county, destination_town, mode, operator_hint, distance_km, est_duration_min, fare_min_kes, fare_max_kes, fare_typical_kes, notes) VALUES (${sqlEsc(r.id)}, ${sqlEsc(r.origin_county)}, ${sqlEsc(r.origin_town)}, ${sqlEsc(r.destination_county)}, ${sqlEsc(r.destination_town)}, ${sqlEsc(r.mode)}, ${sqlEsc(r.operator_hint || '')}, ${Number(r.distance_km)}, ${Number(r.est_duration_min)}, ${Number(r.fare_min_kes)}, ${Number(r.fare_max_kes)}, ${Number(r.fare_typical_kes)}, ${sqlEsc(r.notes || '')});`
    ),
  ];
  fs.writeFileSync(path.join(outDir, '000_transport_routes.sql'), `${routeLines.join('\n')}\n`, 'utf8');

  // 2. Batched canonical_catalog SQL files (10,000 rows per file, 250 rows per multi-VALUES INSERT)
  const ROWS_PER_INSERT = 250;
  const ROWS_PER_FILE = 10_000;
  let fileIdx = 1;
  let rowInFile = 0;
  let totalWritten = 0;
  let currentLines: string[] = [];

  const flushFile = () => {
    if (currentLines.length === 0) return;
    const fname = `${String(fileIdx).padStart(4, '0')}_canonical_catalog.sql`;
    fs.writeFileSync(path.join(outDir, fname), `${currentLines.join('\n')}\n`, 'utf8');
    fileIdx++;
    rowInFile = 0;
    currentLines = [];
  };

  for (const batch of iterateKenyaCatalogBatches(ROWS_PER_INSERT)) {
    const values = batch
      .map((item) => {
        const searchText = `${item.name} ${item.brand || ''} ${item.specs || ''} ${item.category} ${item.department}`.trim().toLowerCase();
        return `(${sqlEsc(item.id)}, ${sqlEsc(item.canonical_key || '')}, ${sqlEsc(item.name)}, ${sqlEsc(item.barcode || '')}, ${sqlEsc(item.department)}, ${sqlEsc(item.category)}, ${sqlEsc(item.brand || '')}, ${sqlEsc(item.unit)}, ${sqlEsc(item.specs || '')}, ${Number(item.ref_price) || 0}, ${sqlEsc(item.store_hint || '')}, ${sqlEsc(item.county || '')}, ${sqlEsc(searchText)})`;
      })
      .join(',\n');
    currentLines.push(
      `INSERT OR REPLACE INTO canonical_catalog (id, canonical_key, name, barcode, department, category, brand, unit, specs, ref_price, store_hint, county, search_text) VALUES\n${values};`
    );
    rowInFile += batch.length;
    totalWritten += batch.length;
    if (rowInFile >= ROWS_PER_FILE) {
      flushFile();
    }
  }
  flushFile();

  console.log(`Generated ${fileIdx - 1} canonical catalog SQL chunk(s) totaling ${totalWritten.toLocaleString()} rows in tmp/d1-seed.`);
}

main();
