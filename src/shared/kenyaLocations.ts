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
