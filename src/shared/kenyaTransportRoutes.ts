import type { TransportMode, TransportRoute } from './types.ts';

// Approximate geographic centroids of Kenyan county headquarters for fallback road-distance fare estimation
const COUNTY_CENTROID: Record<string, [number, number]> = {
  Mombasa: [-4.0435, 39.6682],
  Kwale: [-4.1737, 39.4606],
  Kilifi: [-3.6305, 39.8499],
  'Tana River': [-1.5008, 40.0258],
  Lamu: [-2.2717, 40.902],
  'Taita-Taveta': [-3.396, 38.5561],
  Garissa: [-0.4532, 39.646],
  Wajir: [1.7471, 40.0573],
  Mandera: [3.9366, 41.867],
  Marsabit: [2.3284, 37.9899],
  Isiolo: [0.3546, 37.5822],
  Meru: [0.047, 37.6498],
  'Tharaka-Nithi': [-0.3335, 37.65],
  Embu: [-0.5389, 37.4583],
  Kitui: [-1.367, 38.0106],
  Machakos: [-1.5177, 37.2634],
  Makueni: [-1.7808, 37.6288],
  Nyandarua: [-0.2709, 36.3792],
  Nyeri: [-0.4197, 36.9553],
  Kirinyaga: [-0.4989, 37.2803],
  "Murang'a": [-0.7167, 37.15],
  Kiambu: [-1.1714, 36.8356],
  Turkana: [3.1167, 35.6],
  'West Pokot': [1.2389, 35.1119],
  Samburu: [1.1, 36.7],
  'Trans Nzoia': [1.0157, 35.0062],
  'Trans-Nzoia': [1.0157, 35.0062],
  'Uasin Gishu': [0.5143, 35.2698],
  'Elgeyo-Marakwet': [0.6708, 35.5082],
  Nandi: [0.2016, 35.105],
  Baringo: [0.4919, 35.743],
  Laikipia: [0.0167, 37.0667],
  Nakuru: [-0.3031, 36.08],
  Narok: [-1.0833, 35.8667],
  Kajiado: [-1.8524, 36.7768],
  Kericho: [-0.3677, 35.2831],
  Bomet: [-0.7813, 35.3416],
  Kakamega: [0.2827, 34.7519],
  Vihiga: [0.0833, 34.7167],
  Bungoma: [0.5635, 34.5606],
  Busia: [0.4608, 34.1115],
  Siaya: [0.0612, 34.2881],
  Kisumu: [-0.0917, 34.768],
  'Homa Bay': [-0.5273, 34.4571],
  Migori: [-1.0634, 34.4731],
  Kisii: [-0.6817, 34.7667],
  Nyamira: [-0.5633, 34.9358],
  Nairobi: [-1.2921, 36.8219],
};

// Real Kenyan urban, peri-urban, and inter-county routes with realistic KES fares
export const CURATED_KENYA_ROUTES: TransportRoute[] = [
  // Nairobi Intra-City & Metropolitan Commuter Corridors
  {
    id: 'rt-nbo-westlands',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Nairobi',
    destination_town: 'Westlands',
    mode: 'matatu',
    operator_hint: 'Super Metro / Latema / Koja Matatu (Route 106/114)',
    distance_km: 5,
    est_duration_min: 20,
    fare_min_kes: 40,
    fare_max_kes: 70,
    fare_typical_kes: 50,
    notes: 'Odeon / Koja terminus',
  },
  {
    id: 'rt-nbo-kasarani',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Nairobi',
    destination_town: 'Kasarani',
    mode: 'matatu',
    operator_hint: 'Kasarani Sacco / Metro Trans (Route 17B)',
    distance_km: 14,
    est_duration_min: 40,
    fare_min_kes: 60,
    fare_max_kes: 100,
    fare_typical_kes: 80,
    notes: 'Boards at Koja / Ronald Ngala',
  },
  {
    id: 'rt-nbo-ruaka',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Kiambu',
    destination_town: 'Ruaka',
    mode: 'matatu',
    operator_hint: 'Lopha / Rwaka Sacco (Route 106/107)',
    distance_km: 14,
    est_duration_min: 40,
    fare_min_kes: 70,
    fare_max_kes: 110,
    fare_typical_kes: 80,
    notes: 'Koja Terminus via Limuru Road / Rosslyn',
  },
  {
    id: 'rt-nbo-thika',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Kiambu',
    destination_town: 'Thika',
    mode: 'matatu',
    operator_hint: 'Super Metro / Chania / Manchester (Thika Rd)',
    distance_km: 42,
    est_duration_min: 65,
    fare_min_kes: 100,
    fare_max_kes: 160,
    fare_typical_kes: 120,
    notes: 'Archives / Tea Room stages',
  },
  {
    id: 'rt-nbo-kikuyu',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Kiambu',
    destination_town: 'Kikuyu',
    mode: 'matatu',
    operator_hint: 'Super Metro / Killeton / 105 Matatu',
    distance_km: 22,
    est_duration_min: 45,
    fare_min_kes: 80,
    fare_max_kes: 120,
    fare_typical_kes: 100,
    notes: 'Railways / Odeon stage',
  },
  {
    id: 'rt-nbo-rongai',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Kajiado',
    destination_town: 'Ongata Rongai',
    mode: 'matatu',
    operator_hint: 'Route 125 / 126 Matatu & Bus (Railways)',
    distance_km: 19,
    est_duration_min: 55,
    fare_min_kes: 80,
    fare_max_kes: 130,
    fare_typical_kes: 100,
    notes: 'Kencom / Railways Terminus',
  },
  {
    id: 'rt-nbo-kitengela',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Kajiado',
    destination_town: 'Kitengela',
    mode: 'matatu',
    operator_hint: 'Super Metro / Rembo Shuttle / Namanga Express',
    distance_km: 31,
    est_duration_min: 60,
    fare_min_kes: 100,
    fare_max_kes: 150,
    fare_typical_kes: 120,
    notes: 'Railways / Afya Centre stage',
  },
  {
    id: 'rt-nbo-embakasi',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Nairobi',
    destination_town: 'Embakasi',
    mode: 'matatu',
    operator_hint: 'Forward Travellers / Embassava (Route 33/34)',
    distance_km: 16,
    est_duration_min: 45,
    fare_min_kes: 60,
    fare_max_kes: 100,
    fare_typical_kes: 80,
    notes: 'Muthurwa / Railways / Hakati',
  },
  {
    id: 'rt-nbo-kilimani',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Nairobi',
    destination_town: 'Kilimani',
    mode: 'matatu',
    operator_hint: 'Route 46 / 4W Citi Hoppa & Matatus',
    distance_km: 6,
    est_duration_min: 25,
    fare_min_kes: 40,
    fare_max_kes: 70,
    fare_typical_kes: 50,
    notes: 'Kencom / Railways via Ngong Road / Argwings Kodhek',
  },
  {
    id: 'rt-nbo-eastleigh',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Nairobi',
    destination_town: 'Eastleigh',
    mode: 'matatu',
    operator_hint: 'Route 9 / 6 Eastleigh Matatu',
    distance_km: 6,
    est_duration_min: 25,
    fare_min_kes: 40,
    fare_max_kes: 70,
    fare_typical_kes: 50,
    notes: 'Khoja / Bus Station',
  },
  {
    id: 'rt-nbo-thrift',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Nairobi',
    destination_town: 'Thrift Market',
    mode: 'matatu',
    operator_hint: 'Muthurwa / Kamukunji Matatu or Walk from OTC',
    distance_km: 3,
    est_duration_min: 15,
    fare_min_kes: 30,
    fare_max_kes: 50,
    fare_typical_kes: 40,
    notes: 'Wholesale clothes, thrift, fresh produce & hardware',
  },
  {
    id: 'rt-nbo-karen',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Nairobi',
    destination_town: 'Karen',
    mode: 'matatu',
    operator_hint: 'Route 24 / 111 Super Metro & Matatu',
    distance_km: 18,
    est_duration_min: 50,
    fare_min_kes: 80,
    fare_max_kes: 120,
    fare_typical_kes: 100,
    notes: 'Railways stage via Ngong Road',
  },
  // Mombasa & Coast Corridors
  {
    id: 'rt-mba-nyali',
    origin_county: 'Mombasa',
    origin_town: 'Mombasa CBD',
    destination_county: 'Mombasa',
    destination_town: 'Nyali',
    mode: 'matatu',
    operator_hint: 'Nyali / Bamburi / Mtwapa Matatu & Tuk-Tuk',
    distance_km: 7,
    est_duration_min: 20,
    fare_min_kes: 40,
    fare_max_kes: 70,
    fare_typical_kes: 50,
    notes: 'GPO / Buxton via Nyali Bridge',
  },
  {
    id: 'rt-mba-diani',
    origin_county: 'Mombasa',
    origin_town: 'Mombasa CBD',
    destination_county: 'Kwale',
    destination_town: 'Ukunda',
    mode: 'matatu',
    operator_hint: 'Likoni Ferry + Ukunda/Diani Matatu',
    distance_km: 34,
    est_duration_min: 70,
    fare_min_kes: 100,
    fare_max_kes: 160,
    fare_typical_kes: 120,
    notes: 'Pedestrian Likoni Ferry free + Likoni-Ukunda matatu',
  },
  {
    id: 'rt-mba-malindi',
    origin_county: 'Mombasa',
    origin_town: 'Mombasa CBD',
    destination_county: 'Kilifi',
    destination_town: 'Malindi',
    mode: 'shuttle',
    operator_hint: 'TSS / Muhsin / Coast Matatu (Mwembe Tayari)',
    distance_km: 120,
    est_duration_min: 150,
    fare_min_kes: 400,
    fare_max_kes: 600,
    fare_typical_kes: 500,
    notes: 'Via Kilifi & Watamu junction',
  },
  // Major Inter-County Long-Distance Corridors
  {
    id: 'rt-nbo-mba-sgr',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Mombasa',
    destination_town: 'Mombasa CBD',
    mode: 'sgr',
    operator_hint: 'Madaraka Express SGR Economy Class',
    distance_km: 485,
    est_duration_min: 300,
    fare_min_kes: 1500,
    fare_max_kes: 1500,
    fare_typical_kes: 1500,
    notes: 'Syokimau Terminus to Miritini Terminus (+ First Class KES 4,500)',
  },
  {
    id: 'rt-nbo-mba-bus',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Mombasa',
    destination_town: 'Mombasa CBD',
    mode: 'bus',
    operator_hint: 'Mash Poa / Dreamline / Tahmeed / Modern Coast',
    distance_km: 485,
    est_duration_min: 510,
    fare_min_kes: 1400,
    fare_max_kes: 2200,
    fare_typical_kes: 1600,
    notes: 'River Road / Machakos Country Bus / Mombasa Rd',
  },
  {
    id: 'rt-nbo-ksm-bus',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Kisumu',
    destination_town: 'Kisumu CBD',
    mode: 'bus',
    operator_hint: 'Easy Coach / Guardian Angel / Ena Coach / Climax',
    distance_km: 345,
    est_duration_min: 420,
    fare_min_kes: 1200,
    fare_max_kes: 1800,
    fare_typical_kes: 1450,
    notes: 'Day & Night Coach departures',
  },
  {
    id: 'rt-nbo-nakuru',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Nakuru',
    destination_town: 'Nakuru Town',
    mode: 'shuttle',
    operator_hint: 'Mololine / Prestige Shuttle / 2NK / NNUS',
    distance_km: 158,
    est_duration_min: 180,
    fare_min_kes: 500,
    fare_max_kes: 800,
    fare_typical_kes: 600,
    notes: 'Tea Room / Nyamakima / River Road',
  },
  {
    id: 'rt-nbo-eldoret',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Uasin Gishu',
    destination_town: 'Eldoret',
    mode: 'shuttle',
    operator_hint: 'North Rift Shuttle / Eldoret Express / Classic',
    distance_km: 312,
    est_duration_min: 330,
    fare_min_kes: 1000,
    fare_max_kes: 1500,
    fare_typical_kes: 1200,
    notes: 'Nyamakima / Accra Road terminus',
  },
  {
    id: 'rt-nbo-nyeri',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Nyeri',
    destination_town: 'Nyeri Town',
    mode: 'shuttle',
    operator_hint: '2NK Shuttle / NENO / Nyeri Sacco',
    distance_km: 150,
    est_duration_min: 170,
    fare_min_kes: 450,
    fare_max_kes: 700,
    fare_typical_kes: 550,
    notes: 'Tea Room / Accra Road',
  },
  {
    id: 'rt-nbo-meru',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Meru',
    destination_town: 'Meru Town',
    mode: 'shuttle',
    operator_hint: 'Menany Sacco / Murata / Mark One Shuttle',
    distance_km: 225,
    est_duration_min: 260,
    fare_min_kes: 700,
    fare_max_kes: 1100,
    fare_typical_kes: 850,
    notes: 'Tea Room / River Road via Embu-Chuka',
  },
  {
    id: 'rt-nbo-nanyuki',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Laikipia',
    destination_town: 'Nanyuki',
    mode: 'shuttle',
    operator_hint: '4NTE Sacco / Nanyuki Express / 2NK',
    distance_km: 195,
    est_duration_min: 220,
    fare_min_kes: 600,
    fare_max_kes: 900,
    fare_typical_kes: 750,
    notes: 'Accra Road / Tea Room',
  },
  {
    id: 'rt-nbo-kisii',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Kisii',
    destination_town: 'Kisii Town',
    mode: 'bus',
    operator_hint: 'Ena Coach / Transline / Guardian Angel',
    distance_km: 310,
    est_duration_min: 390,
    fare_min_kes: 1100,
    fare_max_kes: 1500,
    fare_typical_kes: 1250,
    notes: 'Via Mai Mahiu - Narok - Sotik',
  },
  {
    id: 'rt-nbo-kakamega',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Kakamega',
    destination_town: 'Kakamega Town',
    mode: 'bus',
    operator_hint: 'Easy Coach / Climax / Western Cross',
    distance_km: 390,
    est_duration_min: 450,
    fare_min_kes: 1300,
    fare_max_kes: 1800,
    fare_typical_kes: 1500,
    notes: 'Via Nakuru - Eldoret / Kapsabet',
  },
  {
    id: 'rt-nbo-machakos',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Machakos',
    destination_town: 'Machakos Town',
    mode: 'matatu',
    operator_hint: 'Makos Sacco / Kinatwa / Mulleys Shuttle',
    distance_km: 64,
    est_duration_min: 75,
    fare_min_kes: 200,
    fare_max_kes: 300,
    fare_typical_kes: 250,
    notes: 'Muthurwa / Tea Room / Machakos Country Bus',
  },
  {
    id: 'rt-nbo-naivasha',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Nakuru',
    destination_town: 'Naivasha',
    mode: 'shuttle',
    operator_hint: 'Nanu / Kuna / Mololine / 2NK',
    distance_km: 92,
    est_duration_min: 105,
    fare_min_kes: 300,
    fare_max_kes: 450,
    fare_typical_kes: 350,
    notes: 'Nyamakima / River Road',
  },
  {
    id: 'rt-nbo-garissa',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Garissa',
    destination_town: 'Garissa Town',
    mode: 'bus',
    operator_hint: 'Garissa Coach / Moyale Star / Sabuli',
    distance_km: 370,
    est_duration_min: 420,
    fare_min_kes: 1200,
    fare_max_kes: 1700,
    fare_typical_kes: 1400,
    notes: 'Eastleigh Garissa Lodge Terminus',
  },
  {
    id: 'rt-nbo-lodwar',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Turkana',
    destination_town: 'Lodwar',
    mode: 'bus',
    operator_hint: 'Eldoret Express / Turkana Coach',
    distance_km: 690,
    est_duration_min: 780,
    fare_min_kes: 2500,
    fare_max_kes: 3500,
    fare_typical_kes: 2800,
    notes: 'Via Eldoret - Kitale - Kapenguria',
  },
  {
    id: 'rt-ksm-kakamega',
    origin_county: 'Kisumu',
    origin_town: 'Kisumu CBD',
    destination_county: 'Kakamega',
    destination_town: 'Kakamega Town',
    mode: 'matatu',
    operator_hint: 'Western 14-Seater Matatu / Easy Coach',
    distance_km: 52,
    est_duration_min: 65,
    fare_min_kes: 200,
    fare_max_kes: 300,
    fare_typical_kes: 250,
    notes: 'Kisumu Bus Park via Majengo-Chavakali',
  },
  {
    id: 'rt-ksm-eldoret',
    origin_county: 'Kisumu',
    origin_town: 'Kisumu CBD',
    destination_county: 'Uasin Gishu',
    destination_town: 'Eldoret',
    mode: 'shuttle',
    operator_hint: 'North Rift / Western Shuttle',
    distance_km: 120,
    est_duration_min: 140,
    fare_min_kes: 400,
    fare_max_kes: 600,
    fare_typical_kes: 500,
    notes: 'Via Kapsabet or Awasi-Kapsabet',
  },
];

function haversineKm(a: [number, number], b: [number, number]): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const lat1 = toRad(a[0]);
  const lat2 = toRad(b[0]);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function roundFareKes(raw: number): number {
  if (raw <= 80) return Math.max(30, Math.round(raw / 10) * 10);
  if (raw <= 500) return Math.round(raw / 50) * 50;
  return Math.round(raw / 50) * 50;
}

export function estimateKenyaCorridorFare(params: {
  originCounty?: string;
  originTown?: string;
  destinationCounty?: string;
  destinationTown?: string;
  mode?: TransportMode;
}): {
  route: TransportRoute | null;
  distanceKm: number;
  oneWayFareKes: number;
  fareMinKes: number;
  fareMaxKes: number;
  mode: TransportMode;
  operatorHint: string;
  isExactCorridor: boolean;
} {
  const oC = (params.originCounty || '').trim();
  const oT = (params.originTown || '').trim();
  const dC = (params.destinationCounty || '').trim();
  const dT = (params.destinationTown || '').trim();
  const requestedMode = (params.mode || '').trim().toLowerCase();

  // 1. Check curated corridor routes (bidirectional match!)
  const match = CURATED_KENYA_ROUTES.find((r) => {
    const modeOk = !requestedMode || r.mode.toLowerCase() === requestedMode;
    if (!modeOk) return false;
    const fwdCounty = (!oC || r.origin_county.toLowerCase() === oC.toLowerCase()) && (!dC || r.destination_county.toLowerCase() === dC.toLowerCase());
    const fwdTown = (!oT || r.origin_town.toLowerCase().includes(oT.toLowerCase()) || oT.toLowerCase().includes(r.origin_town.toLowerCase())) &&
      (!dT || r.destination_town.toLowerCase().includes(dT.toLowerCase()) || dT.toLowerCase().includes(r.destination_town.toLowerCase()));
    if (fwdCounty && fwdTown && (oT || dT)) return true;

    const revCounty = (!oC || r.destination_county.toLowerCase() === oC.toLowerCase()) && (!dC || r.origin_county.toLowerCase() === dC.toLowerCase());
    const revTown = (!oT || r.destination_town.toLowerCase().includes(oT.toLowerCase()) || oT.toLowerCase().includes(r.destination_town.toLowerCase())) &&
      (!dT || r.origin_town.toLowerCase().includes(dT.toLowerCase()) || dT.toLowerCase().includes(r.origin_town.toLowerCase()));
    return revCounty && revTown && (oT || dT);
  });

  if (match) {
    return {
      route: match,
      distanceKm: match.distance_km,
      oneWayFareKes: match.fare_typical_kes,
      fareMinKes: match.fare_min_kes,
      fareMaxKes: match.fare_max_kes,
      mode: match.mode,
      operatorHint: match.operator_hint,
      isExactCorridor: true,
    };
  }

  // 2. Fallback: same town / intra-county / inter-county geographic estimation
  const sameCounty = Boolean(oC && dC && oC.toLowerCase() === dC.toLowerCase());
  const sameTown = Boolean(oT && dT && oT.toLowerCase() === dT.toLowerCase());

  let roadKm = 12;
  if (sameTown) {
    roadKm = 4;
  } else if (sameCounty) {
    roadKm = 14;
  } else {
    const coordA = oC ? COUNTY_CENTROID[oC] : undefined;
    const coordB = dC ? COUNTY_CENTROID[dC] : undefined;
    if (coordA && coordB) {
      roadKm = Math.max(18, Math.round(haversineKm(coordA, coordB) * 1.24));
    } else if (oC || dC) {
      roadKm = 140;
    }
  }

  const mode: TransportMode =
    requestedMode || (roadKm <= 5 ? 'boda' : roadKm <= 60 ? 'matatu' : roadKm <= 250 ? 'shuttle' : 'bus');

  if (mode === 'walk') {
    return {
      route: null,
      distanceKm: roadKm,
      oneWayFareKes: 0,
      fareMinKes: 0,
      fareMaxKes: 0,
      mode: 'walk',
      operatorHint: 'Walking — KES 0 fare',
      isExactCorridor: false,
    };
  }

  if (mode === 'personal_car') {
    // Fuel estimate ~ KES 16/km (petrol ~KES 180/L @ 11 km/L)
    const fuel = roundFareKes(roadKm * 16);
    return {
      route: null,
      distanceKm: roadKm,
      oneWayFareKes: fuel,
      fareMinKes: Math.round(fuel * 0.85),
      fareMaxKes: Math.round(fuel * 1.2),
      mode: 'personal_car',
      operatorHint: 'Personal Vehicle Fuel Estimate (~KES 16/km)',
      isExactCorridor: false,
    };
  }

  let ratePerKm = 3.8;
  let baseFlag = 30;
  let opHint = 'Local Matatu / Sacco';
  if (mode === 'boda') {
    ratePerKm = 25;
    baseFlag = 50;
    opHint = 'Boda Boda Stage Rider';
  } else if (mode === 'tuktuk') {
    ratePerKm = 15;
    baseFlag = 40;
    opHint = 'Stage Tuk-Tuk';
  } else if (mode === 'sgr') {
    ratePerKm = 3.2;
    baseFlag = 100;
    opHint = 'Madaraka Express / Commuter Rail';
  } else if (mode === 'shuttle') {
    ratePerKm = 4.0;
    baseFlag = 50;
    opHint = '11/14-Seater Highway Shuttle';
  } else if (mode === 'bus') {
    ratePerKm = 3.5;
    baseFlag = 100;
    opHint = 'Long-Distance Coach';
  }

  const est = roundFareKes(baseFlag + roadKm * ratePerKm);
  return {
    route: null,
    distanceKm: roadKm,
    oneWayFareKes: est,
    fareMinKes: roundFareKes(est * 0.85),
    fareMaxKes: roundFareKes(est * 1.25),
    mode,
    operatorHint: opHint,
    isExactCorridor: false,
  };
}

export function searchKenyaRoutes(params: {
  q?: string;
  originCounty?: string;
  destinationCounty?: string;
  mode?: string;
  limit?: number;
}): TransportRoute[] {
  const q = (params.q || '').trim().toLowerCase();
  const oC = (params.originCounty || '').trim().toLowerCase();
  const dC = (params.destinationCounty || '').trim().toLowerCase();
  const mode = (params.mode || '').trim().toLowerCase();
  const limit = Math.min(100, Math.max(1, params.limit || 40));

  const filtered = CURATED_KENYA_ROUTES.filter((r) => {
    if (oC && r.origin_county.toLowerCase() !== oC) return false;
    if (dC && r.destination_county.toLowerCase() !== dC) return false;
    if (mode && r.mode.toLowerCase() !== mode) return false;
    if (!q) return true;
    const hay = `${r.origin_town} ${r.origin_county} ${r.destination_town} ${r.destination_county} ${r.mode} ${r.operator_hint} ${r.notes || ''}`.toLowerCase();
    return q.split(/\s+/).every((tok) => hay.includes(tok));
  });

  return filtered.slice(0, limit);
}
