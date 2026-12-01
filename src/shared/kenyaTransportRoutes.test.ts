import assert from 'node:assert/strict';
import test from 'node:test';
import { CURATED_KENYA_ROUTES, estimateKenyaCorridorFare, searchKenyaRoutes } from './kenyaTransportRoutes.ts';

test('searchKenyaRoutes finds curated Kenyan routes and estimates inter-county fares accurately', () => {
  assert.ok(CURATED_KENYA_ROUTES.length >= 25);
  const direct = searchKenyaRoutes({
    originCounty: 'Nairobi',
    destinationCounty: 'Mombasa',
    mode: 'sgr',
  });
  assert.ok(direct.length > 0);
  assert.equal(direct[0].mode, 'sgr');
  assert.ok(direct[0].fare_typical_kes >= 1000);

  const localEst = estimateKenyaCorridorFare({
    originCounty: 'Kisumu',
    originTown: 'Kondele',
    destinationCounty: 'Kisumu',
    destinationTown: 'CBD',
    mode: 'matatu',
  });
  assert.ok(localEst.oneWayFareKes > 0 && localEst.oneWayFareKes <= 200);
  assert.ok(localEst.distanceKm > 0);

  const reverseInter = estimateKenyaCorridorFare({
    originCounty: 'Kisumu',
    originTown: 'Kisumu CBD',
    destinationCounty: 'Nairobi',
    destinationTown: 'Nairobi CBD',
    mode: 'bus',
  });
  assert.equal(reverseInter.isExactCorridor, true);
  assert.equal(reverseInter.oneWayFareKes, 1450);
});
