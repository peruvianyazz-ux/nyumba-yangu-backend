export interface KenyaCounty {
  name: string;
  code: string;
  towns: string[];
}

export const KENYA_COUNTIES: KenyaCounty[] = [
  { name: 'Nairobi', code: '047', towns: ['Nairobi CBD', 'Westlands', 'Kilimani', 'Kasarani', 'Embakasi', 'Langata', 'Kibera', 'Eastleigh', 'South B', 'South C', 'Kileleshwa', 'Roysambu', 'Ruaraka', 'Dagoretti', 'Karen', 'Donholm', 'Buruburu', 'Umoja'] },
  { name: 'Mombasa', code: '001', towns: ['Mombasa Island', 'Nyali', 'Likoni', 'Kisauni', 'Changamwe', 'Bamburi', 'Kongowea', 'Mtongwe'] },
  { name: 'Kwale', code: '002', towns: ['Kwale', 'Ukunda', 'Diani', 'Msambweni', 'Lunga Lunga', 'Kinango'] },
  { name: 'Kilifi', code: '003', towns: ['Kilifi', 'Malindi', 'Mtwapa', 'Watamu', 'Mariakani', 'Kaloleni'] },
  { name: 'Tana River', code: '004', towns: ['Hola', 'Garsen', 'Bura', 'Madogo'] },
  { name: 'Lamu', code: '005', towns: ['Lamu Town', 'Mpeketoni', 'Hindi', 'Faza'] },
  { name: 'Taita-Taveta', code: '006', towns: ['Voi', 'Wundanyi', 'Taveta', 'Mwatate'] },
  { name: 'Garissa', code: '007', towns: ['Garissa', 'Dadaab', 'Masalani', 'Modogashe'] },
  { name: 'Wajir', code: '008', towns: ['Wajir', 'Habaswein', 'Buna', 'Griftu'] },
  { name: 'Mandera', code: '009', towns: ['Mandera', 'Elwak', 'Rhamu', 'Takaba'] },
  { name: 'Marsabit', code: '010', towns: ['Marsabit', 'Moyale', 'Laisamis', 'Loiyangalani'] },
  { name: 'Isiolo', code: '011', towns: ['Isiolo', 'Garbatulla', 'Merti', 'Kinna'] },
  { name: 'Meru', code: '012', towns: ['Meru Town', 'Maua', 'Nkubu', 'Timau', 'Mikinduri'] },
  { name: 'Tharaka-Nithi', code: '013', towns: ['Chuka', 'Chogoria', 'Marimanti', 'Kathwana'] },
  { name: 'Embu', code: '014', towns: ['Embu Town', 'Runyenjes', 'Siakago', 'Kiritiri'] },
  { name: 'Kitui', code: '015', towns: ['Kitui', 'Mwingi', 'Mutomo', 'Kyuso'] },
  { name: 'Machakos', code: '016', towns: ['Machakos', 'Athi River', 'Mlolongo', 'Syokimau', 'Kangundo', 'Tala', 'Matuu'] },
  { name: 'Makueni', code: '017', towns: ['Wote', 'Makindu', 'Emali', 'Mtito Andei', 'Kibwezi', 'Sultan Hamud'] },
  { name: 'Nyandarua', code: '018', towns: ['Ol Kalou', 'Engineer', 'Njabini', 'Ndaragwa'] },
  { name: 'Nyeri', code: '019', towns: ['Nyeri Town', 'Karatina', 'Othaya', 'Naro Moru', 'Mweiga'] },
  { name: 'Kirinyaga', code: '020', towns: ['Kerugoya', 'Sagana', 'Kutus', 'Kagio', 'Wanguru'] },
  { name: "Murang'a", code: '021', towns: ["Murang'a Town", 'Kenol', 'Makuyu', 'Kangema', 'Kandara', 'Maragua'] },
  { name: 'Kiambu', code: '022', towns: ['Thika', 'Ruiru', 'Kikuyu', 'Kiambu Town', 'Juja', 'Limuru', 'Githurai', 'Ruaka', 'Banana Hill', 'Gatundu', 'Karuri'] },
  { name: 'Turkana', code: '023', towns: ['Lodwar', 'Kakuma', 'Lokichogio', 'Lokichar'] },
  { name: 'West Pokot', code: '024', towns: ['Kapenguria', 'Makutano', 'Ortum', 'Sigor'] },
  { name: 'Samburu', code: '025', towns: ['Maralal', 'Baragoi', 'Wamba', 'Archers Post'] },
  { name: 'Trans-Nzoia', code: '026', towns: ['Kitale', 'Kiminini', 'Endebess', 'Kwanza'] },
  { name: 'Uasin Gishu', code: '027', towns: ['Eldoret', 'Burnt Forest', 'Turbo', 'Moiben', 'Ziwa'] },
  { name: 'Elgeyo-Marakwet', code: '028', towns: ['Iten', 'Kapsowar', 'Tambach', 'Chebiemit'] },
  { name: 'Nandi', code: '029', towns: ['Kapsabet', 'Nandi Hills', 'Mosoriot', 'Kobujoi'] },
  { name: 'Baringo', code: '030', towns: ['Kabarnet', 'Eldama Ravine', 'Mogotio', 'Marigat'] },
  { name: 'Laikipia', code: '031', towns: ['Nanyuki', 'Nyahururu', 'Rumuruti', 'Doldol'] },
  { name: 'Nakuru', code: '032', towns: ['Nakuru City', 'Naivasha', 'Gilgil', 'Molo', 'Njoro', 'Subukia', 'Mai Mahiu', 'Salgaa'] },
  { name: 'Narok', code: '033', towns: ['Narok', 'Kilgoris', 'Suswa', 'Ololulung’a'] },
  { name: 'Kajiado', code: '034', towns: ['Kitengela', 'Ngong', 'Ongata Rongai', 'Kiserian', 'Kajiado Town', 'Namanga', 'Loitokitok', 'Isinya'] },
  { name: 'Kericho', code: '035', towns: ['Kericho', 'Litein', 'Londiani', 'Kipkelion'] },
  { name: 'Bomet', code: '036', towns: ['Bomet', 'Sotik', 'Longisa', 'Mulot'] },
  { name: 'Kakamega', code: '037', towns: ['Kakamega', 'Mumias', 'Malava', 'Butere', 'Lugari'] },
  { name: 'Vihiga', code: '038', towns: ['Mbale', 'Luanda', 'Chavakali', 'Majengo'] },
  { name: 'Bungoma', code: '039', towns: ['Bungoma', 'Webuye', 'Kimilili', 'Chwele', 'Malaba'] },
  { name: 'Busia', code: '040', towns: ['Busia', 'Malaba', 'Nambale', 'Port Victoria'] },
  { name: 'Siaya', code: '041', towns: ['Siaya', 'Bondo', 'Ugunja', 'Yala', 'Usenge'] },
  { name: 'Kisumu', code: '042', towns: ['Kisumu City', 'Ahero', 'Maseno', 'Muhoroni', 'Kombewa'] },
  { name: 'Homa Bay', code: '043', towns: ['Homa Bay', 'Mbita', 'Oyugis', 'Kendu Bay', 'Ndhiwa'] },
  { name: 'Migori', code: '044', towns: ['Migori', 'Awendo', 'Rongo', 'Isebania', 'Kehancha'] },
  { name: 'Kisii', code: '045', towns: ['Kisii Town', 'Ogembo', 'Suneka', 'Keroka'] },
  { name: 'Nyamira', code: '046', towns: ['Nyamira', 'Keroka', 'Nyansiongo', 'Ekerenyo'] },
];

export interface TownOption {
  town: string;
  county: string;
}

export const ALL_KENYA_TOWNS: TownOption[] = KENYA_COUNTIES.flatMap((c) =>
  c.towns.map((town) => ({ town, county: c.name }))
);

export function townsForCounty(countyName: string): string[] {
  const norm = String(countyName || '').trim().toLowerCase();
  if (!norm) return ALL_KENYA_TOWNS.map((t) => t.town);
  const found = KENYA_COUNTIES.find((c) => c.name.toLowerCase() === norm);
  return found ? found.towns : [];
}

export function searchKenyaTowns(query: string, countyName?: string): TownOption[] {
  const q = String(query || '').trim().toLowerCase();
  const pool = countyName
    ? ALL_KENYA_TOWNS.filter((t) => t.county.toLowerCase() === countyName.toLowerCase())
    : ALL_KENYA_TOWNS;
  if (!q) return pool.slice(0, 25);
  return pool
    .filter((t) => t.town.toLowerCase().includes(q) || t.county.toLowerCase().includes(q))
    .slice(0, 25);
}

export function isValidKenyanCounty(countyName: string): boolean {
  const norm = String(countyName || '').trim().toLowerCase();
  return KENYA_COUNTIES.some((c) => c.name.toLowerCase() === norm);
}

export interface ConsumerLocationPreference {
  county: string;
  town: string;
  source: 'gps' | 'manual';
  updatedAt: string;
  lat?: number;
  lng?: number;
}

interface KenyaGeoAnchor {
  county: string;
  town: string;
  lat: number;
  lng: number;
}

// Offline coordinates for all 47 county headquarters plus major Nairobi / Kiambu / Kajiado hubs
const KENYA_GEO_ANCHORS: KenyaGeoAnchor[] = [
  { county: 'Nairobi', town: 'Nairobi CBD', lat: -1.2864, lng: 36.8172 },
  { county: 'Nairobi', town: 'Westlands', lat: -1.2673, lng: 36.8099 },
  { county: 'Nairobi', town: 'Kilimani', lat: -1.2921, lng: 36.7824 },
  { county: 'Nairobi', town: 'Kasarani', lat: -1.2219, lng: 36.8965 },
  { county: 'Nairobi', town: 'Embakasi', lat: -1.3186, lng: 36.9125 },
  { county: 'Nairobi', town: 'Eastleigh', lat: -1.2725, lng: 36.8511 },
  { county: 'Nairobi', town: 'Langata', lat: -1.3452, lng: 36.7438 },
  { county: 'Nairobi', town: 'Karen', lat: -1.3226, lng: 36.7106 },
  { county: 'Mombasa', town: 'Mombasa Island', lat: -4.0435, lng: 39.6682 },
  { county: 'Mombasa', town: 'Nyali', lat: -4.0228, lng: 39.7131 },
  { county: 'Kwale', town: 'Ukunda', lat: -4.2872, lng: 39.5661 },
  { county: 'Kilifi', town: 'Kilifi', lat: -3.6305, lng: 39.8499 },
  { county: 'Tana River', town: 'Hola', lat: -1.4979, lng: 40.0332 },
  { county: 'Lamu', town: 'Lamu Town', lat: -2.2717, lng: 40.902 },
  { county: 'Taita-Taveta', town: 'Voi', lat: -3.3961, lng: 38.5561 },
  { county: 'Garissa', town: 'Garissa', lat: -0.4536, lng: 39.6401 },
  { county: 'Wajir', town: 'Wajir', lat: 1.7471, lng: 40.0573 },
  { county: 'Mandera', town: 'Mandera', lat: 3.9366, lng: 41.867 },
  { county: 'Marsabit', town: 'Marsabit', lat: 2.3284, lng: 37.9899 },
  { county: 'Isiolo', town: 'Isiolo', lat: 0.3556, lng: 37.5833 },
  { county: 'Meru', town: 'Meru Town', lat: 0.0463, lng: 37.6559 },
  { county: 'Tharaka-Nithi', town: 'Chuka', lat: -0.3333, lng: 37.6458 },
  { county: 'Embu', town: 'Embu Town', lat: -0.5311, lng: 37.4506 },
  { county: 'Kitui', town: 'Kitui', lat: -1.367, lng: 38.0106 },
  { county: 'Machakos', town: 'Machakos', lat: -1.5177, lng: 37.2634 },
  { county: 'Machakos', town: 'Syokimau', lat: -1.3602, lng: 36.9351 },
  { county: 'Makueni', town: 'Wote', lat: -1.7808, lng: 37.6288 },
  { county: 'Nyandarua', town: 'Ol Kalou', lat: -0.2643, lng: 36.3788 },
  { county: 'Nyeri', town: 'Nyeri Town', lat: -0.4197, lng: 36.9476 },
  { county: 'Kirinyaga', town: 'Kerugoya', lat: -0.4989, lng: 37.2803 },
  { county: "Murang'a", town: "Murang'a Town", lat: -0.721, lng: 37.1526 },
  { county: 'Kiambu', town: 'Thika', lat: -1.0332, lng: 37.0693 },
  { county: 'Kiambu', town: 'Ruiru', lat: -1.1459, lng: 36.9585 },
  { county: 'Kiambu', town: 'Kikuyu', lat: -1.2449, lng: 36.6626 },
  { county: 'Kiambu', town: 'Kiambu Town', lat: -1.1714, lng: 36.8356 },
  { county: 'Turkana', town: 'Lodwar', lat: 3.1199, lng: 35.5964 },
  { county: 'West Pokot', town: 'Kapenguria', lat: 1.2389, lng: 35.1119 },
  { county: 'Samburu', town: 'Maralal', lat: 1.0968, lng: 36.698 },
  { county: 'Trans-Nzoia', town: 'Kitale', lat: 1.0157, lng: 35.0062 },
  { county: 'Uasin Gishu', town: 'Eldoret', lat: 0.5143, lng: 35.2698 },
  { county: 'Elgeyo-Marakwet', town: 'Iten', lat: 0.6703, lng: 35.5081 },
  { county: 'Nandi', town: 'Kapsabet', lat: 0.2039, lng: 35.105 },
  { county: 'Baringo', town: 'Kabarnet', lat: 0.4919, lng: 35.743 },
  { county: 'Laikipia', town: 'Nanyuki', lat: 0.0167, lng: 37.0667 },
  { county: 'Nakuru', town: 'Nakuru City', lat: -0.3031, lng: 36.08 },
  { county: 'Nakuru', town: 'Naivasha', lat: -0.7172, lng: 36.431 },
  { county: 'Narok', town: 'Narok', lat: -1.0808, lng: 35.8711 },
  { county: 'Kajiado', town: 'Kitengela', lat: -1.4744, lng: 36.9606 },
  { county: 'Kajiado', town: 'Ongata Rongai', lat: -1.3965, lng: 36.7594 },
  { county: 'Kericho', town: 'Kericho', lat: -0.3677, lng: 35.2831 },
  { county: 'Bomet', town: 'Bomet', lat: -0.7813, lng: 35.3416 },
  { county: 'Kakamega', town: 'Kakamega', lat: 0.2827, lng: 34.7519 },
  { county: 'Vihiga', town: 'Mbale', lat: 0.0686, lng: 34.7219 },
  { county: 'Bungoma', town: 'Bungoma', lat: 0.5635, lng: 34.5606 },
  { county: 'Busia', town: 'Busia', lat: 0.4608, lng: 34.1115 },
  { county: 'Siaya', town: 'Siaya', lat: 0.0612, lng: 34.2881 },
  { county: 'Kisumu', town: 'Kisumu City', lat: -0.0917, lng: 34.768 },
  { county: 'Homa Bay', town: 'Homa Bay', lat: -0.5273, lng: 34.4571 },
  { county: 'Migori', town: 'Migori', lat: -1.0634, lng: 34.4731 },
  { county: 'Kisii', town: 'Kisii Town', lat: -0.6817, lng: 34.7667 },
  { county: 'Nyamira', town: 'Nyamira', lat: -0.5633, lng: 34.9358 },
];

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function findNearestKenyanLocation(
  lat: number,
  lng: number
): { county: string; town: string; distanceKm: number } {
  let best = KENYA_GEO_ANCHORS[0];
  let bestDist = Number.POSITIVE_INFINITY;
  for (const anchor of KENYA_GEO_ANCHORS) {
    const d = haversineKm(lat, lng, anchor.lat, anchor.lng);
    if (d < bestDist) {
      bestDist = d;
      best = anchor;
    }
  }
  return {
    county: best.county,
    town: best.town,
    distanceKm: Math.round(bestDist),
  };
}

export function locationMatchScore(
  textOrFields: string | string[],
  county?: string,
  town?: string
): number {
  const normCounty = String(county || '').trim().toLowerCase();
  const normTown = String(town || '').trim().toLowerCase();
  if (!normCounty && !normTown) return 0;

  const haystack = (Array.isArray(textOrFields) ? textOrFields.join(' ') : textOrFields)
    .trim()
    .toLowerCase();
  if (!haystack) return 0;

  let score = 0;
  if (normTown && normTown.length >= 3) {
    const townShort = normTown.replace(/\s+(cbd|town|city|island|market)$/i, '').trim();
    if (haystack.includes(normTown) || (townShort.length >= 3 && haystack.includes(townShort))) {
      score += 3;
    }
  }
  if (normCounty && normCounty.length >= 3 && haystack.includes(normCounty)) {
    score += 2;
  }
  return score;
}

