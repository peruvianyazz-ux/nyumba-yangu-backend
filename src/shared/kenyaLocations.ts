export interface KenyaCounty {
  name: string;
  code: string;
  towns: string[];
}

export const KENYA_COUNTIES: KenyaCounty[] = [
  { name: 'Nairobi', code: '047', towns: ['Nairobi CBD', 'Westlands', 'Kilimani', 'Kasarani', 'Embakasi', 'Langata', 'Kibera', 'Eastleigh', 'South B', 'South C', 'Kileleshwa', 'Roysambu', 'Ruaraka', 'Dagoretti', 'Karen', 'Donholm', 'Buruburu', 'Umoja', 'Lavington', 'Parklands', 'Pangani', 'Ngara', 'Gigiri', 'Runda', 'Muthaiga', 'Ruai', 'Kayole', 'Komarock', 'Utawala', 'Fedha', 'Imara Daima', 'Kawangware', 'Zimmerman', 'Kahawa West', 'Kahawa Sukari'] },
  { name: 'Mombasa', code: '001', towns: ['Mombasa Island', 'Nyali', 'Likoni', 'Kisauni', 'Changamwe', 'Bamburi', 'Kongowea', 'Mtongwe', 'Shanzu', 'Mtwapa Bridge', 'Mikindani', 'Jomvu', 'Tudor', 'Ganjoni', 'Mvita'] },
  { name: 'Kwale', code: '002', towns: ['Kwale', 'Ukunda', 'Diani', 'Msambweni', 'Lunga Lunga', 'Kinango', 'Tiwi', 'Shimoni', 'Samburu (Kwale)', 'Kombani'] },
  { name: 'Kilifi', code: '003', towns: ['Kilifi', 'Malindi', 'Mtwapa', 'Watamu', 'Mariakani', 'Kaloleni', 'Kikambala', 'Gede', 'Gongoni', 'Rabai', 'Bamba', 'Vipingo'] },
  { name: 'Tana River', code: '004', towns: ['Hola', 'Garsen', 'Bura', 'Madogo', 'Kipini', 'Tarassa', 'Bangale'] },
  { name: 'Lamu', code: '005', towns: ['Lamu Town', 'Mpeketoni', 'Hindi', 'Faza', 'Witu', 'Kiunga', 'Mokowe', 'Shela'] },
  { name: 'Taita-Taveta', code: '006', towns: ['Voi', 'Wundanyi', 'Taveta', 'Mwatate', 'Maungu', 'Mackinnon Road', 'Bura (Taita)'] },
  { name: 'Garissa', code: '007', towns: ['Garissa', 'Dadaab', 'Masalani', 'Modogashe', 'Bura East', 'Ijara', 'Balambala'] },
  { name: 'Wajir', code: '008', towns: ['Wajir', 'Habaswein', 'Buna', 'Griftu', 'Eldas', 'Tarbaj', 'Bute'] },
  { name: 'Mandera', code: '009', towns: ['Mandera', 'Elwak', 'Rhamu', 'Takaba', 'Banisa', 'Lafey'] },
  { name: 'Marsabit', code: '010', towns: ['Marsabit', 'Moyale', 'Laisamis', 'Loiyangalani', 'Sololo', 'North Horr'] },
  { name: 'Isiolo', code: '011', towns: ['Isiolo', 'Garbatulla', 'Merti', 'Kinna', 'Oldonyiro', 'Modogashe North'] },
  { name: 'Meru', code: '012', towns: ['Meru Town', 'Maua', 'Nkubu', 'Timau', 'Mikinduri', 'Kianjai', 'Laare', 'Mutuati', 'Mitunguu', 'Kangeta'] },
  { name: 'Tharaka-Nithi', code: '013', towns: ['Chuka', 'Chogoria', 'Marimanti', 'Kathwana', 'Magutuni', 'Chiakariga', 'Kibugua'] },
  { name: 'Embu', code: '014', towns: ['Embu Town', 'Runyenjes', 'Siakago', 'Kiritiri', 'Manyatta', 'Ishiara', 'Karurumo'] },
  { name: 'Kitui', code: '015', towns: ['Kitui', 'Mwingi', 'Mutomo', 'Kyuso', 'Kabati (Kitui)', 'Ikutha', 'Zombe', 'Tseikuru'] },
  { name: 'Machakos', code: '016', towns: ['Machakos', 'Athi River', 'Mlolongo', 'Syokimau', 'Kangundo', 'Tala', 'Matuu', 'Kathiani', 'Masii', 'Mwala', 'Joska', 'Kamulu', 'Koma'] },
  { name: 'Makueni', code: '017', towns: ['Wote', 'Makindu', 'Emali', 'Mtito Andei', 'Kibwezi', 'Sultan Hamud', 'Nunguni', 'Tawa', 'Kathozweni'] },
  { name: 'Nyandarua', code: '018', towns: ['Ol Kalou', 'Engineer', 'Njabini', 'Ndaragwa', 'Mairo Inya', 'Magumu', 'Kinangop', 'Nyahururu Border'] },
  { name: 'Nyeri', code: '019', towns: ['Nyeri Town', 'Karatina', 'Othaya', 'Naro Moru', 'Mweiga', 'Chaka', 'Mukurweini', 'Endarasha'] },
  { name: 'Kirinyaga', code: '020', towns: ['Kerugoya', 'Sagana', 'Kutus', 'Kagio', 'Wanguru', 'Mwea', 'Baricho', 'Kianyaga'] },
  { name: "Murang'a", code: '021', towns: ["Murang'a Town", 'Kenol', 'Makuyu', 'Kangema', 'Kandara', 'Maragua', 'Kiria-ini', 'Kangari', 'Sabasaba'] },
  { name: 'Kiambu', code: '022', towns: ['Thika', 'Ruiru', 'Kikuyu', 'Kiambu Town', 'Juja', 'Limuru', 'Githurai', 'Ruaka', 'Banana Hill', 'Gatundu', 'Karuri', 'Kahawa Wendani', 'Kinoo', 'Uthiru', 'Wangige', 'Kamakis', 'Membley', 'Tatu City', 'Kabete'] },
  { name: 'Turkana', code: '023', towns: ['Lodwar', 'Kakuma', 'Lokichogio', 'Lokichar', 'Kalokol', 'Kainuk', 'Lokori'] },
  { name: 'West Pokot', code: '024', towns: ['Kapenguria', 'Makutano', 'Ortum', 'Sigor', 'Kacheliba', 'Chepareria'] },
  { name: 'Samburu', code: '025', towns: ['Maralal', 'Baragoi', 'Wamba', 'Archers Post', 'Suguta Marmar', 'South Horr'] },
  { name: 'Trans-Nzoia', code: '026', towns: ['Kitale', 'Kiminini', 'Endebess', 'Kwanza', 'Moi’s Bridge', 'Matunda', 'Saboti'] },
  { name: 'Uasin Gishu', code: '027', towns: ['Eldoret', 'Burnt Forest', 'Turbo', 'Moiben', 'Ziwa', 'Soy', 'Langas', 'Huruma (Eldoret)', 'Kimumu', 'Kapsoya', 'Annex'] },
  { name: 'Elgeyo-Marakwet', code: '028', towns: ['Iten', 'Kapsowar', 'Tambach', 'Chebiemit', 'Flax', 'Tot'] },
  { name: 'Nandi', code: '029', towns: ['Kapsabet', 'Nandi Hills', 'Mosoriot', 'Kobujoi', 'Kaiboi', 'Lessos'] },
  { name: 'Baringo', code: '030', towns: ['Kabarnet', 'Eldama Ravine', 'Mogotio', 'Marigat', 'Chemalingot', 'Tenges', 'Kabartonjo'] },
  { name: 'Laikipia', code: '031', towns: ['Nanyuki', 'Nyahururu', 'Rumuruti', 'Doldol', 'Kinamba', 'Sipili'] },
  { name: 'Nakuru', code: '032', towns: ['Nakuru City', 'Naivasha', 'Gilgil', 'Molo', 'Njoro', 'Subukia', 'Mai Mahiu', 'Salgaa', 'Lanet', 'Bahati', 'Elburgon', 'Rongai (Nakuru)', 'Keringet'] },
  { name: 'Narok', code: '033', towns: ['Narok', 'Kilgoris', 'Suswa', 'Ololulung’a', 'Ntulele', 'Mulot (Narok)', 'Lolgorian'] },
  { name: 'Kajiado', code: '034', towns: ['Kitengela', 'Ngong', 'Ongata Rongai', 'Kiserian', 'Kajiado Town', 'Namanga', 'Loitokitok', 'Isinya', 'Bissil', 'Kimana', 'Matasia'] },
  { name: 'Kericho', code: '035', towns: ['Kericho', 'Litein', 'Londiani', 'Kipkelion', 'Sosiot', 'Chepseon', 'Kapkatet'] },
  { name: 'Bomet', code: '036', towns: ['Bomet', 'Sotik', 'Longisa', 'Mulot', 'Silibwet', 'Ndanai', 'Mogogosiek'] },
  { name: 'Kakamega', code: '037', towns: ['Kakamega', 'Mumias', 'Malava', 'Butere', 'Lugari', 'Khayega', 'Shinyalu', 'Navakholo', 'Matete', 'Khwisero'] },
  { name: 'Vihiga', code: '038', towns: ['Mbale', 'Luanda', 'Chavakali', 'Majengo', 'Serem', 'Kaimosi', 'Emuhaya'] },
  { name: 'Bungoma', code: '039', towns: ['Bungoma', 'Webuye', 'Kimilili', 'Chwele', 'Malaba', 'Kamukuywa', 'Sirisia', 'Kanduyi', 'Naitiri'] },
  { name: 'Busia', code: '040', towns: ['Busia', 'Malaba', 'Nambale', 'Port Victoria', 'Funyula', 'Bumala', 'Butula'] },
  { name: 'Siaya', code: '041', towns: ['Siaya', 'Bondo', 'Ugunja', 'Yala', 'Usenge', 'Ukwala', 'Sega', 'Ndori'] },
  { name: 'Kisumu', code: '042', towns: ['Kisumu City', 'Ahero', 'Maseno', 'Muhoroni', 'Kombewa', 'Mamboleo', 'Kondele', 'Nyamasaria', 'Chemelil', 'Sondu', 'Kiboswa'] },
  { name: 'Homa Bay', code: '043', towns: ['Homa Bay', 'Mbita', 'Oyugis', 'Kendu Bay', 'Ndhiwa', 'Sindo', 'Rodi Kopany'] },
  { name: 'Migori', code: '044', towns: ['Migori', 'Awendo', 'Rongo', 'Isebania', 'Kehancha', 'Sori', 'Uriri'] },
  { name: 'Kisii', code: '045', towns: ['Kisii Town', 'Ogembo', 'Suneka', 'Keroka', 'Kenyenya', 'Nyamache', 'Keumbu', 'Tabaka'] },
  { name: 'Nyamira', code: '046', towns: ['Nyamira', 'Keroka', 'Nyansiongo', 'Ekerenyo', 'Manga', 'Ikonge'] },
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
  if (!q) return pool.slice(0, 100);
  const matched = pool.filter(
    (t) => t.town.toLowerCase().includes(q) || t.county.toLowerCase().includes(q)
  );
  matched.sort((a, b) => {
    const aStarts = a.town.toLowerCase().startsWith(q) ? 0 : 1;
    const bStarts = b.town.toLowerCase().startsWith(q) ? 0 : 1;
    if (aStarts !== bStarts) return aStarts - bStarts;
    return a.town.localeCompare(b.town);
  });
  return matched.slice(0, 100);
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

// Offline coordinates for all 47 county headquarters plus major Kenyan estates and regional market hubs
const KENYA_GEO_ANCHORS: KenyaGeoAnchor[] = [
  { county: 'Nairobi', town: 'Nairobi CBD', lat: -1.2864, lng: 36.8172 },
  { county: 'Nairobi', town: 'Westlands', lat: -1.2673, lng: 36.8099 },
  { county: 'Nairobi', town: 'Kilimani', lat: -1.2921, lng: 36.7824 },
  { county: 'Nairobi', town: 'Kileleshwa', lat: -1.2815, lng: 36.7856 },
  { county: 'Nairobi', town: 'Lavington', lat: -1.2794, lng: 36.7664 },
  { county: 'Nairobi', town: 'Kasarani', lat: -1.2219, lng: 36.8965 },
  { county: 'Nairobi', town: 'Roysambu', lat: -1.2165, lng: 36.8832 },
  { county: 'Nairobi', town: 'Embakasi', lat: -1.3186, lng: 36.9125 },
  { county: 'Nairobi', town: 'Utawala', lat: -1.2816, lng: 36.9682 },
  { county: 'Nairobi', town: 'Donholm', lat: -1.2966, lng: 36.8891 },
  { county: 'Nairobi', town: 'Buruburu', lat: -1.2856, lng: 36.8789 },
  { county: 'Nairobi', town: 'Umoja', lat: -1.2817, lng: 36.8959 },
  { county: 'Nairobi', town: 'Eastleigh', lat: -1.2725, lng: 36.8511 },
  { county: 'Nairobi', town: 'South B', lat: -1.3095, lng: 36.8355 },
  { county: 'Nairobi', town: 'South C', lat: -1.3198, lng: 36.8266 },
  { county: 'Nairobi', town: 'Langata', lat: -1.3452, lng: 36.7438 },
  { county: 'Nairobi', town: 'Karen', lat: -1.3226, lng: 36.7106 },
  { county: 'Nairobi', town: 'Dagoretti', lat: -1.2932, lng: 36.7376 },
  { county: 'Nairobi', town: 'Ruai', lat: -1.2623, lng: 37.0017 },
  { county: 'Mombasa', town: 'Mombasa Island', lat: -4.0435, lng: 39.6682 },
  { county: 'Mombasa', town: 'Nyali', lat: -4.0228, lng: 39.7131 },
  { county: 'Mombasa', town: 'Bamburi', lat: -3.9896, lng: 39.7267 },
  { county: 'Mombasa', town: 'Likoni', lat: -4.0833, lng: 39.6606 },
  { county: 'Mombasa', town: 'Changamwe', lat: -4.0238, lng: 39.6184 },
  { county: 'Kwale', town: 'Ukunda', lat: -4.2872, lng: 39.5661 },
  { county: 'Kwale', town: 'Diani', lat: -4.3168, lng: 39.5754 },
  { county: 'Kwale', town: 'Kwale', lat: -4.1737, lng: 39.4521 },
  { county: 'Kilifi', town: 'Kilifi', lat: -3.6305, lng: 39.8499 },
  { county: 'Kilifi', town: 'Malindi', lat: -3.2192, lng: 40.1169 },
  { county: 'Kilifi', town: 'Mtwapa', lat: -3.9469, lng: 39.7443 },
  { county: 'Kilifi', town: 'Watamu', lat: -3.3539, lng: 40.0238 },
  { county: 'Tana River', town: 'Hola', lat: -1.4979, lng: 40.0332 },
  { county: 'Tana River', town: 'Garsen', lat: -2.2699, lng: 40.1149 },
  { county: 'Lamu', town: 'Lamu Town', lat: -2.2717, lng: 40.902 },
  { county: 'Lamu', town: 'Mpeketoni', lat: -2.3879, lng: 40.6974 },
  { county: 'Taita-Taveta', town: 'Voi', lat: -3.3961, lng: 38.5561 },
  { county: 'Taita-Taveta', town: 'Taveta', lat: -3.3988, lng: 37.6834 },
  { county: 'Garissa', town: 'Garissa', lat: -0.4536, lng: 39.6401 },
  { county: 'Wajir', town: 'Wajir', lat: 1.7471, lng: 40.0573 },
  { county: 'Mandera', town: 'Mandera', lat: 3.9366, lng: 41.867 },
  { county: 'Marsabit', town: 'Marsabit', lat: 2.3284, lng: 37.9899 },
  { county: 'Marsabit', town: 'Moyale', lat: 3.5266, lng: 39.0561 },
  { county: 'Isiolo', town: 'Isiolo', lat: 0.3556, lng: 37.5833 },
  { county: 'Meru', town: 'Meru Town', lat: 0.0463, lng: 37.6559 },
  { county: 'Meru', town: 'Maua', lat: 0.2332, lng: 37.9405 },
  { county: 'Meru', town: 'Nkubu', lat: -0.0681, lng: 37.6657 },
  { county: 'Tharaka-Nithi', town: 'Chuka', lat: -0.3333, lng: 37.6458 },
  { county: 'Embu', town: 'Embu Town', lat: -0.5311, lng: 37.4506 },
  { county: 'Kitui', town: 'Kitui', lat: -1.367, lng: 38.0106 },
  { county: 'Kitui', town: 'Mwingi', lat: -0.9344, lng: 38.0601 },
  { county: 'Machakos', town: 'Machakos', lat: -1.5177, lng: 37.2634 },
  { county: 'Machakos', town: 'Athi River', lat: -1.4563, lng: 36.9783 },
  { county: 'Machakos', town: 'Mlolongo', lat: -1.3945, lng: 36.9436 },
  { county: 'Machakos', town: 'Syokimau', lat: -1.3602, lng: 36.9351 },
  { county: 'Machakos', town: 'Kangundo', lat: -1.2969, lng: 37.3471 },
  { county: 'Makueni', town: 'Wote', lat: -1.7808, lng: 37.6288 },
  { county: 'Makueni', town: 'Emali', lat: -2.0789, lng: 37.4682 },
  { county: 'Makueni', town: 'Mtito Andei', lat: -2.6897, lng: 38.1667 },
  { county: 'Nyandarua', town: 'Ol Kalou', lat: -0.2643, lng: 36.3788 },
  { county: 'Nyeri', town: 'Nyeri Town', lat: -0.4197, lng: 36.9476 },
  { county: 'Nyeri', town: 'Karatina', lat: -0.4832, lng: 37.1274 },
  { county: 'Kirinyaga', town: 'Kerugoya', lat: -0.4989, lng: 37.2803 },
  { county: 'Kirinyaga', town: 'Sagana', lat: -0.6656, lng: 37.2064 },
  { county: "Murang'a", town: "Murang'a Town", lat: -0.721, lng: 37.1526 },
  { county: "Murang'a", town: 'Kenol', lat: -0.9341, lng: 37.1235 },
  { county: 'Kiambu', town: 'Thika', lat: -1.0332, lng: 37.0693 },
  { county: 'Kiambu', town: 'Ruiru', lat: -1.1459, lng: 36.9585 },
  { county: 'Kiambu', town: 'Juja', lat: -1.1026, lng: 37.0132 },
  { county: 'Kiambu', town: 'Kikuyu', lat: -1.2449, lng: 36.6626 },
  { county: 'Kiambu', town: 'Limuru', lat: -1.1072, lng: 36.6426 },
  { county: 'Kiambu', town: 'Ruaka', lat: -1.2072, lng: 36.7834 },
  { county: 'Kiambu', town: 'Githurai', lat: -1.2036, lng: 36.9125 },
  { county: 'Kiambu', town: 'Kiambu Town', lat: -1.1714, lng: 36.8356 },
  { county: 'Turkana', town: 'Lodwar', lat: 3.1199, lng: 35.5964 },
  { county: 'Turkana', town: 'Kakuma', lat: 3.7131, lng: 34.8594 },
  { county: 'West Pokot', town: 'Kapenguria', lat: 1.2389, lng: 35.1119 },
  { county: 'Samburu', town: 'Maralal', lat: 1.0968, lng: 36.698 },
  { county: 'Trans-Nzoia', town: 'Kitale', lat: 1.0157, lng: 35.0062 },
  { county: 'Uasin Gishu', town: 'Eldoret', lat: 0.5143, lng: 35.2698 },
  { county: 'Uasin Gishu', town: 'Burnt Forest', lat: 0.2194, lng: 35.4242 },
  { county: 'Elgeyo-Marakwet', town: 'Iten', lat: 0.6703, lng: 35.5081 },
  { county: 'Nandi', town: 'Kapsabet', lat: 0.2039, lng: 35.105 },
  { county: 'Baringo', town: 'Kabarnet', lat: 0.4919, lng: 35.743 },
  { county: 'Baringo', town: 'Eldama Ravine', lat: 0.0522, lng: 35.7244 },
  { county: 'Laikipia', town: 'Nanyuki', lat: 0.0167, lng: 37.0667 },
  { county: 'Laikipia', town: 'Nyahururu', lat: 0.0361, lng: 36.3646 },
  { county: 'Nakuru', town: 'Nakuru City', lat: -0.3031, lng: 36.08 },
  { county: 'Nakuru', town: 'Naivasha', lat: -0.7172, lng: 36.431 },
  { county: 'Nakuru', town: 'Gilgil', lat: -0.4979, lng: 36.3186 },
  { county: 'Nakuru', town: 'Molo', lat: -0.2485, lng: 35.7319 },
  { county: 'Nakuru', town: 'Mai Mahiu', lat: -0.9866, lng: 36.5877 },
  { county: 'Narok', town: 'Narok', lat: -1.0808, lng: 35.8711 },
  { county: 'Kajiado', town: 'Kitengela', lat: -1.4744, lng: 36.9606 },
  { county: 'Kajiado', town: 'Ongata Rongai', lat: -1.3965, lng: 36.7594 },
  { county: 'Kajiado', town: 'Ngong', lat: -1.3616, lng: 36.6566 },
  { county: 'Kajiado', town: 'Kiserian', lat: -1.4254, lng: 36.6913 },
  { county: 'Kajiado', town: 'Kajiado Town', lat: -1.8524, lng: 36.7768 },
  { county: 'Kajiado', town: 'Namanga', lat: -2.5433, lng: 36.7905 },
  { county: 'Kericho', town: 'Kericho', lat: -0.3677, lng: 35.2831 },
  { county: 'Kericho', town: 'Litein', lat: -0.5829, lng: 35.1897 },
  { county: 'Bomet', town: 'Bomet', lat: -0.7813, lng: 35.3416 },
  { county: 'Bomet', town: 'Sotik', lat: -0.6844, lng: 35.1119 },
  { county: 'Kakamega', town: 'Kakamega', lat: 0.2827, lng: 34.7519 },
  { county: 'Kakamega', town: 'Mumias', lat: 0.3347, lng: 34.4879 },
  { county: 'Vihiga', town: 'Mbale', lat: 0.0686, lng: 34.7219 },
  { county: 'Vihiga', town: 'Luanda', lat: 0.0252, lng: 34.5855 },
  { county: 'Bungoma', town: 'Bungoma', lat: 0.5635, lng: 34.5606 },
  { county: 'Bungoma', town: 'Webuye', lat: 0.6143, lng: 34.7679 },
  { county: 'Busia', town: 'Busia', lat: 0.4608, lng: 34.1115 },
  { county: 'Busia', town: 'Malaba', lat: 0.6352, lng: 34.2756 },
  { county: 'Siaya', town: 'Siaya', lat: 0.0612, lng: 34.2881 },
  { county: 'Siaya', town: 'Bondo', lat: 0.0937, lng: 34.2738 },
  { county: 'Kisumu', town: 'Kisumu City', lat: -0.0917, lng: 34.768 },
  { county: 'Kisumu', town: 'Ahero', lat: -0.1748, lng: 34.9182 },
  { county: 'Kisumu', town: 'Maseno', lat: 0.0044, lng: 34.6009 },
  { county: 'Homa Bay', town: 'Homa Bay', lat: -0.5273, lng: 34.4571 },
  { county: 'Homa Bay', town: 'Oyugis', lat: -0.5097, lng: 34.7358 },
  { county: 'Migori', town: 'Migori', lat: -1.0634, lng: 34.4731 },
  { county: 'Migori', town: 'Isebania', lat: -1.2422, lng: 34.4754 },
  { county: 'Kisii', town: 'Kisii Town', lat: -0.6817, lng: 34.7667 },
  { county: 'Kisii', town: 'Ogembo', lat: -0.7995, lng: 34.7253 },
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

export async function detectBrowserKenyanLocation(): Promise<ConsumerLocationPreference> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Device location is not supported in this browser. Select County & Town manually.');
  }
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    throw new Error('GPS requires HTTPS or localhost. Choose your County & Town manually.');
  }

  const readPos = (options: PositionOptions) =>
    new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, options);
    });

  let pos: GeolocationPosition;
  try {
    pos = await readPos({ enableHighAccuracy: true, timeout: 7000, maximumAge: 60_000 });
  } catch (firstErr) {
    const code = (firstErr as GeolocationPositionError | undefined)?.code;
    if (code === 1) {
      throw new Error('Location permission denied. Allow browser location access or set County & Town manually.');
    }
    try {
      pos = await readPos({ enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 });
    } catch (secondErr) {
      const code2 = (secondErr as GeolocationPositionError | undefined)?.code;
      if (code2 === 1) {
        throw new Error('Location permission denied. Allow browser location access or set County & Town manually.');
      }
      if (code2 === 3) {
        throw new Error('GPS timed out waiting for a fix. Please try again or pick your County & Town manually.');
      }
      throw new Error('Could not determine device position. Choose your County & Town manually.');
    }
  }

  const nearest = findNearestKenyanLocation(pos.coords.latitude, pos.coords.longitude);
  return {
    county: nearest.county,
    town: nearest.town,
    source: 'gps',
    updatedAt: new Date().toISOString(),
    lat: pos.coords.latitude,
    lng: pos.coords.longitude,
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

