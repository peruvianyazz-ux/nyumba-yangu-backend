import assert from 'node:assert/strict';
import test from 'node:test';
import {
  KENYA_COUNTIES,
  isValidKenyanCounty,
  searchKenyaTowns,
  townsForCounty,
} from './kenyaLocations.ts';
import { estimateKenyaCorridorFare } from './kenyaTransportRoutes.ts';

test('all 47 Kenyan counties are registered and each provides more than 100 unique towns/areas', () => {
  assert.equal(KENYA_COUNTIES.length, 47);

  for (const county of KENYA_COUNTIES) {
    assert.ok(isValidKenyanCounty(county.name), `Invalid county ${county.name}`);
    assert.ok(
      county.towns.length > 100,
      `Expected > 100 towns in ${county.name}, found ${county.towns.length}`
    );

    const seen = new Set<string>();
    for (const town of county.towns) {
      const normalized = town.trim().toLowerCase();
      assert.ok(normalized.length > 0, `Empty town in ${county.name}`);
      assert.equal(seen.has(normalized), false, `Duplicate town "${town}" in ${county.name}`);
      seen.add(normalized);
    }

    const helperTowns = townsForCounty(county.name);
    assert.equal(helperTowns.length, county.towns.length);
  }
});

test('searchKenyaTowns ranks exact and prefix matches across expanded counties and preserves canonical hubs', () => {
  const canonicalHubs = [
    'Nairobi CBD',
    'Mombasa Island',
    'Nakuru City',
    'Kisumu City',
    'Eldoret',
    'Thika',
    'Kakamega',
    'Kilimani',
    'Diani',
    'Lodwar',
  ];
  for (const hub of canonicalHubs) {
    const matches = searchKenyaTowns(hub, undefined, 25);
    assert.ok(
      matches.some((m) => m.town.toLowerCase() === hub.toLowerCase()),
      `Missing canonical hub "${hub}" in searchKenyaTowns`
    );
  }

  const nairobiHits = searchKenyaTowns('Ruaraka', 'Nairobi', 15);
  assert.ok(nairobiHits.some((m) => m.town === 'Ruaraka' && m.county === 'Nairobi'));

  const transNzoiaHits = searchKenyaTowns('Kitale', 'Trans-Nzoia', 15);
  assert.ok(transNzoiaHits.some((m) => m.town === 'Kitale' && m.county === 'Trans-Nzoia'));

  // Exact match ranks ahead of substring matches
  const westlands = searchKenyaTowns('Westlands', 'Nairobi', 10);
  assert.equal(westlands[0]?.town, 'Westlands');
});

test('estimateKenyaCorridorFare resolves both Trans-Nzoia and Trans Nzoia cleanly', () => {
  const estHyphen = estimateKenyaCorridorFare({
    originCounty: 'Nairobi',
    originTown: 'Nairobi CBD',
    destinationCounty: 'Trans-Nzoia',
    destinationTown: 'Kitale',
  });
  const estSpace = estimateKenyaCorridorFare({
    originCounty: 'Nairobi',
    originTown: 'Nairobi CBD',
    destinationCounty: 'Trans Nzoia',
    destinationTown: 'Kitale',
  });
  assert.ok(estHyphen.distanceKm > 250);
  assert.equal(estHyphen.distanceKm, estSpace.distanceKm);
  assert.equal(estHyphen.oneWayFareKes, estSpace.oneWayFareKes);
});
