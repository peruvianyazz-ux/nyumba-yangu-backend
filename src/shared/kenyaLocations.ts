export interface KenyaCounty {
  name: string;
  code: string;
  towns: string[];
}

function dedupeTowns(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

const RAW_KENYA_COUNTIES: ReadonlyArray<{ name: string; code: string; towns: readonly string[] }> = [
  {
    name: 'Nairobi',
    code: '047',
    towns: [
      'Nairobi CBD', 'Westlands', 'Kilimani', 'Kasarani', 'Embakasi', 'Langata', 'Kibera', 'Eastleigh',
      'South B', 'South C', 'Kileleshwa', 'Roysambu', 'Ruaraka', 'Dagoretti', 'Karen', 'Donholm',
      'Buruburu', 'Umoja', 'Lavington', 'Parklands', 'Pangani', 'Ngara', 'Gigiri', 'Runda',
      'Muthaiga', 'Ruai', 'Kayole', 'Komarock', 'Utawala', 'Fedha', 'Imara Daima', 'Kawangware',
      'Zimmerman', 'Kahawa West', 'Kahawa Sukari', 'Upper Hill', 'Hurlingham', 'Yaya', 'Adams Arcade',
      'Woodley', 'Ngumo', 'Highrise', 'Nairobi West', 'Madaraka', 'Nyayo Estate', 'Savannah', 'Tassia',
      'Pipeline', 'Kware', 'Mukuru kwa Njenga', 'Mukuru kwa Reuben', 'Industrial Area', 'Shauri Moyo',
      'Bahati (Nairobi)', 'Maringo', 'Makadara', 'Jericho', 'Lumumba', 'Uhuru Estate', 'Harambee',
      'Kariobangi North', 'Kariobangi South', 'Dandora', 'Korogocho', 'Baba Dogo', 'Lucky Summer',
      'Mathare', 'Huruma', 'Mlango Kubwa', 'Kariokor', 'Ziwani', 'Pumwani', 'Majengo (Nairobi)',
      'Kamukunji', 'Gikomba', 'Muthurwa', 'City Stadium', 'Kaloleni', 'Makongeni (Nairobi)', 'Viwandani',
      'Lindi', 'Makina', 'Silanga', 'Soweto East', 'Gatwekera', 'Highridge', 'Spring Valley',
      'Kyuna', 'Loresho', 'Mountain View', 'Kangemi', 'Uthiru 87', 'Waithaka', 'Riruta',
      'Satellite', 'Mutuini', 'Ngando', 'Kenyatta Market', 'Mbagathi', 'Kitsuru', 'Rosslyn',
      'Thigiri', 'Garden Estate', 'Thome', 'Marurui', 'Mirema', 'Githurai 44', 'Clay City',
      'Mwiki', 'Njiru', 'Chokaa', 'Mihango', 'Saika', 'Kamulu (Nairobi)', 'Joska Border',
      'Karen Hardy', 'Bomas', 'Kiserian Gate',
    ],
  },
  {
    name: 'Mombasa',
    code: '001',
    towns: [
      'Mombasa Island', 'Nyali', 'Likoni', 'Kisauni', 'Changamwe', 'Bamburi', 'Kongowea', 'Mtongwe',
      'Shanzu', 'Mtwapa Bridge', 'Mikindani', 'Jomvu', 'Tudor', 'Ganjoni', 'Mvita', 'Old Town (Mombasa)',
      'Mwembe Tayari', 'Majengo (Mombasa)', 'Saba Saba', 'Buxton', 'Makupa', 'Tononoka', 'Bondeni',
      'Kizingo', 'Light House', 'Mama Ngina Drive', 'Kibokoni', 'Kuze', 'Marikiti', 'Mbaraki',
      'Shimanzi', 'High Level', 'Railway Station (Mombasa)', 'Sparki', 'Kingorani', 'Flamingo', 'Miritini',
      'Chaani', 'Port Reitz', 'Magongo', 'Bomu', 'Bangladesh', 'Migadini', 'Jomvu Kuu',
      'Kwa Hola', 'Kwa Jomvu', 'Kiembeni', 'Mtopanga', 'Mishomoroni', 'Frere Town', 'Bombolulu',
      'Kisimani', 'Mkomani', 'Ratna Square', 'Links Road', 'Fidel Odinga Road', 'Kengeleni', 'Vescon',
      'Kadzandani', 'Ziwa la Ngombe', 'Mwakirunge', 'Magogoni', 'Utange', 'Majaoni', 'Shimo la Tewa',
      'Pirates Beach', 'Serena', 'Bamburi Mtambo', 'Bamburi Mwisho', 'Shelly Beach', 'Timbwani', 'Shika Adabu',
      'Mwenza', 'Longo', 'Jamvi la Wageni', 'Puma', 'Vyemani', 'Ujamaa', 'Bofu',
      'Soweto (Likoni)', 'Kona Zamani', 'Mrima', 'Ferry Crossing', 'Vijiweni', 'Mwaembe', 'Dunga Unuse',
      'Mshomoroni Stage', 'Kwa Karisa', 'Vikobani', 'Mungano', 'Kashani', 'Mwandoni', 'Barsheba',
      'Mafisini', 'Kwa Bullo', 'Bokole', 'Umoja (Changamwe)', 'Alidina', 'Soko Mjinga (Mombasa)', 'Nguu Tatu',
      'Makande', 'Kwa Shibu',
    ],
  },
  {
    name: 'Kwale',
    code: '002',
    towns: [
      'Kwale', 'Ukunda', 'Diani', 'Msambweni', 'Lunga Lunga', 'Kinango', 'Tiwi', 'Shimoni',
      'Samburu (Kwale)', 'Kombani', 'Matuga', 'Tsunza', 'Ngombeni', 'Waa', 'Kiteje', 'Diani Beach',
      'Galu', 'Kinondo', 'Chale', 'Mwabungu', 'Bongwe', 'Gombato', 'Mabokoni', 'Diani Shopping Centre',
      'Kona ya Musa', 'Mwabungo', 'Kibundani', 'Vingujini', 'Mwaluphamba', 'Kubo South', 'Shimba Hills',
      'Kikoneni', 'Ramisi', 'Bodo', 'Milalani', 'Munje', 'Funzi', 'Makongeni (Kwale)', 'Mwachande',
      'Kanana', 'Vanga', 'Kiwegu', 'Jasini', 'Dzombo', 'Mwereni', 'Kasemeni', 'Taru',
      'Mackinnon Road (Kwale)', 'Viguruangani', 'Silaloni', 'Mtaa', 'Ndavaya', 'Puma (Kwale)', 'Mwavumbo',
      'Kilibasi', 'Chengoni', 'Makamini', 'Viguro', 'Mariakani Border (Kwale)', 'Bofu (Kwale)', 'Mnyenzeni',
      'Gandini', 'Chigato', 'Mazeras Border', 'Golini', 'Mwaluvanga', 'Ziani', 'Kigato', 'Denyenye',
      'Mamba Village (Kwale)', 'Shamu', 'Gasi', 'Shirazi', 'Mkurumudzi', 'Tsimba', 'Kundutsi', 'Chilulu',
      'Lukore', 'Mangawani', 'Mwangulu', 'Tsuini', 'Mrima (Kwale)', 'Dzitsoni (Kwale)', 'Mabafweni',
      'Mwamanga', 'Bomani (Ukunda)', 'Mwache', 'Majimboni', 'Mkongani', 'Mwaluganje', 'Kigombero', 'Wasini Island',
      'Mkwiro', 'Majoreni', 'Kidimu', 'Kipambani', 'Kwa Mwakamba', 'Gandi', 'Maganyakulo', 'Mwangwei',
      'Pungu', 'Mtsamviani',
    ],
  },
  {
    name: 'Kilifi',
    code: '003',
    towns: [
      'Kilifi', 'Malindi', 'Mtwapa', 'Watamu', 'Mariakani', 'Kaloleni', 'Kikambala', 'Gede',
      'Gongoni', 'Rabai', 'Bamba', 'Vipingo', 'Mnarani', 'Kibaoni (Kilifi)', 'Takaungu', 'Mavueni',
      'Kijipwa', 'Kanamai', 'Shariani', 'Majaoni (Kilifi)', 'Kikambala Beach', 'Junju', 'Chasimba', 'Pingilikani',
      'Dzitsoni', 'Jaribuni', 'Kauma', 'Tezo', 'Roka', 'Uyombo', 'Matsangoni', 'Dabaso',
      'Timboni', 'Mida Creek', 'Jimba', 'Jacaranda', 'Casuarina', 'Silversands', 'Shela (Malindi)', 'Mtangani',
      'Lamu Road (Malindi)', 'Kwa Jiwe', 'Barani', 'Kakoneni', 'Jilore', 'Ganda', 'Mambrui', 'Sabaki',
      'Marereni', 'Ngomeni', 'Adu', 'Garashi', 'Magarini', 'Marafa', 'Fundisa', 'Baricho (Kilifi)',
      'Lango Baya', 'Chakama', 'Madunguni', 'Bate', 'Vitengeni', 'Ganze', 'Sokoke', 'Palakumi',
      'Ndigiria', 'Mirihini', 'Tsagwa', 'Mwanamwinga', 'Kayafungo', 'Gotani', 'Chonyi', 'Kambe',
      'Ribe', 'Ruruma', 'Mwawesa', 'Kisurutini', 'Kwa Demu', 'Kwa Kadzengo', 'Mtsara wa Tsatsu', 'Mitangoni',
      'Kawala', 'Kadzonzo', 'Madzimbani', 'Kwa Dadu', 'Mbogolo', 'Sosoni', 'Mwangatini', 'Mwijo',
      'Vishakani', 'Ziani (Kaloleni)', 'Mwakuhenga', 'Dagamra', 'Bungale', 'Kwa Ndomo', 'Kizingo (Kilifi)', 'Bofya',
      'Majajani', 'Kiwandani', 'Kibarani (Kilifi)', 'Mtondia', 'Ngerenya', 'Fumbini',
    ],
  },
  {
    name: 'Tana River',
    code: '004',
    towns: [
      'Hola', 'Garsen', 'Bura', 'Madogo', 'Kipini', 'Tarassa', 'Bangale', 'Kone',
      'Chewele', 'Wayu', 'Mikinduni', 'Mulanjo', 'Kinakomba', 'Wenje', 'Makere', 'Masabubu',
      'Mnazini', 'Laini', 'Kulesa', 'Gamba', 'Ngao', 'Golbanti', 'Oda', 'Chara',
      'Kau', 'Ozi', 'Kipao', 'Idsowe', 'Semikaro', 'Darga', 'Wema', 'Sailoni',
      'Hewani', 'Mwina', 'Dalu', 'Bandari', 'Vumbwe', 'Mkinga', 'Bura Irrigation', 'Nanighi',
      'Hirimani', 'Charidende', 'Chewani', 'Mbalambala (Tana)', 'Tula', 'Mororo', 'Matagalla', 'Saka',
      'Sankuri Border', 'Sala', 'Maziwa', 'Matanya (Tana)', 'Adel', 'Bilbil', 'Rhoka', 'Boka',
      'Waldena', 'Assa', 'Wayu Boru', 'Wayu Tulu', 'Lakole', 'Titila', 'Haroresa', 'Mkomani (Tana)',
      'Kalkacha', 'Pumwani (Hola)', 'Bondeni (Hola)', 'Laza', 'Kiarukungu', 'Mikameni', 'Matomba', 'Odole',
      'Shirazi (Garsen)', 'Maziwa (Garsen)', 'Handampia', 'Galili', 'Marembo', 'Chifiri', 'Bura Town', 'Kambi Samaki',
      'Kone Mansa', 'Daka Dima', 'Garsen West', 'Danisa', 'Itsowe', 'Kipini East', 'Kilelengwani', 'Kirimandogo',
      'Mbuji', 'Ndura', 'Kipini Central', 'Dida Ade', 'Garsen Central', 'Bura North', 'Bura South', 'Chewele North',
      'Bangale Market', 'Hosingo', 'Adele', 'Kone South', 'Makere North', 'Makere South',
    ],
  },
  {
    name: 'Lamu',
    code: '005',
    towns: [
      'Lamu Town', 'Mpeketoni', 'Hindi', 'Faza', 'Witu', 'Kiunga', 'Mokowe', 'Shela',
      'Matondoni', 'Kipungani', 'Pate', 'Siyu', 'Kizingitini', 'Ndau', 'Mbwajumwali', 'Tchundwa',
      'Shanga', 'Mtangawanda', 'Hongwe', 'Bahari', 'Uziwa', 'Majembeni', 'Mapenya', 'Kiongwe',
      'Koreni', 'Lake Kenyatta', 'Bombay', 'Soroko', 'Moa', 'Mkunumbi', 'Katsakakairu', 'Nagele',
      'Dide Waride', 'Panda Nguo', 'Basuba', 'Mangai', 'Mararani', 'Milimani (Lamu)', 'Kiangwe', 'Ishakani',
      'Mkokoni', 'Kiwayu', 'Ras Kitau', 'Manda Island', 'Takwa', 'Bargi', 'Bargate', 'Magogoni (Lamu)',
      'Bodhei', 'Bargoni', 'Lamu Port (LAPSSET)', 'Kililana', 'Kwasasi', 'Rasini', 'Chundwa', 'Myabogi',
      'Vumbe', 'Mkomani (Lamu)', 'Langoni', 'Kandahar (Lamu)', 'Gadeni', 'Bajuri', 'Kashmir (Lamu)', 'Sinambio',
      'Ziwani (Mpeketoni)', 'Tewe', 'Kibokoni (Mpeketoni)', 'Maisha Masha', 'Uhuru (Mpeketoni)', 'Lamu Airport (Manda)',
      'Kipini Border (Lamu)', 'Nairobi Area (Mpeketoni)', 'Kwashee', 'Sendemke', 'Ndambwe', 'Bori', 'Kipungani Beach',
      'Pate North', 'Siyu Fort', 'Faza Jetty', 'Kiunga Border', 'Boni Forest Edge', 'Ndununi', 'Mikinduni (Lamu)',
      'Juhudi', 'Shirikisho', 'Mswakini', 'Kona Mbaya', 'Manda Maweni', 'Witu Market', 'Witu Nyongoro', 'Chalakani',
      'Diani (Lamu)', 'Mpeketoni Stage', 'Hindi Prison Area', 'Hindi Magogoni', 'Mkunumbi Stage', 'Matondoni Jetty',
      'Kizingitini Harbor', 'Ndau Island', 'Kiunga Jetty', 'Mkononi', 'Tundwa',
    ],
  },
  {
    name: 'Taita-Taveta',
    code: '006',
    towns: [
      'Voi', 'Wundanyi', 'Taveta', 'Mwatate', 'Maungu', 'Mackinnon Road', 'Bura (Taita)', 'Maktau',
      'Sagalla', 'Kasigau', 'Rukanga', 'Jora', 'Bungule', 'Kiteghe', 'Mgange', 'Werugha',
      'Mwanda', 'Wusi', 'Kishamba', 'Chawia', 'Bura Station', 'Njukini', 'Challa', 'Mahoo',
      'Mboghoni', 'Kitobo', 'Kimorigo', 'Eldoro', 'Kiwali', 'Mata', 'Jipe', 'Madarasani',
      'Kwalukonge', 'Mwaktau', 'Ziwani (Taveta)', 'Salaita', 'Lotima', 'Mabomani', 'Soveti', 'Sofia (Voi)',
      'Kaloleni (Voi)', 'Tanzania (Voi)', 'Sikujua', 'Maweni (Voi)', 'Ikanga', 'Mwakingali', 'Kariakor (Voi)',
      'Msau', 'Msengoni', 'Ndome', 'Ghazi', 'Ronge', 'Kajire', 'Marungu', 'Teri',
      'Kishushe', 'Mbololo', 'Mwambiti', 'Tausa', 'Wongonyi', 'Dembwa', 'Mghambonyi', 'Sungululu',
      'Kese', 'Ngerenyi', 'Wesu', 'Iyale', 'Shigharo', 'Kidaya', 'Ngerenyi Stage', 'Mlilo',
      'Choke', 'Modambogho', 'Kigombo', 'Landi', 'Kamtonga', 'Mgeno', 'Mrugua', 'Singila',
      'Lushangonyi', 'Shelemba', 'Mwachabo', 'Mwakitau', 'Kasokoni', 'Kigala', 'Kibwezi Gate (Tsavo)', 'Manyani',
      'Tsavo Gate', 'Buchuma', 'Ndara', 'Kikombo', 'Msambweni (Taita)', 'Kwa Mwachia', 'Ngolia', 'Mruru',
      'Kiwinda', 'Rukinga', 'Kachero', 'Kora', 'Kipusi', 'Mbale (Taita)', 'Wundanyi Stage',
    ],
  },
  {
    name: 'Garissa',
    code: '007',
    towns: [
      'Garissa', 'Dadaab', 'Masalani', 'Modogashe', 'Bura East', 'Ijara', 'Balambala', 'Sankuri',
      'Bura Tana', 'Hulugho', 'Sangailu', 'Liboi', 'Hagadera', 'Ifo', 'Kulan', 'Dujis',
      'Danyere', 'Benane', 'Kora (Garissa)', 'Bulla Mzuri', 'Bulla Iftin', 'Garissa Ndogo', 'Bulla Sheikh', 'Bulla Hodhan',
      'Bulla Punda', 'Garissa Town Stage', 'Mororo Bridge', 'Kismayu Road', 'Sankuri Market', 'Saka (Garissa)',
      'Jarajara', 'Shimbirey', 'Amuma', 'Damajale', 'Alinjugur', 'Welmerer', 'Fafi', 'Bura (Fafi)',
      'Nanighi (Fafi)', 'Galmagalla', 'Bodhai (Ijara)', 'Kotile', 'Hara', 'Ruqa', 'Sangole', 'Gababa',
      'Gaduma', 'Gurufa', 'Hadi', 'Kasha', 'Yumbis', 'Kuno', 'Abakaile', 'Dertu',
      'Shanta Abak', 'Goreale', 'Maalamin', 'Baraki', 'Bulla Medina', 'Bulla Wagberi', 'Bulla Jamhuri', 'Bulla Bula',
      'Bulla Karama', 'Bulla Rig', 'Garissa University Area', 'Bour-Algi', 'Korakora', 'Kone (Garissa)', 'Mbalambala',
      'Danyere Stage', 'Saka North', 'Iftin Central', 'Galbet', 'Waberi', 'Township (Garissa)', 'Bulla Zambarau',
      'Bulla Marerey', 'Dekaharia', 'Dadaab Complex', 'Ifo 2', 'Kambioss', 'Alango Arba', 'Gubey',
      'Diif (Garissa)', 'Kolbio', 'Hulugho North', 'Jaldesa', 'Gurati', 'Bulla College', 'Bulla ADC',
      'Kambi (Garissa)', 'Dadaab Airstrip', 'Liboi Border', 'Modogashe South', 'Lagdera', 'Baraki Market',
      'Mbalambala Market', 'Tula (Garissa)', 'Masabubu (Garissa)', 'Masalani Airstrip', 'Sangailu East', 'Bura East Market',
    ],
  },
  {
    name: 'Wajir',
    code: '008',
    towns: [
      'Wajir', 'Habaswein', 'Buna', 'Griftu', 'Eldas', 'Tarbaj', 'Bute', 'Wajir Bor',
      'Kotulo', 'Khorof Harar', 'Diff', 'Hadado', 'Sabuli', 'Ademasajida', 'Leheley', 'Wagalla',
      'Gurar', 'Danaba', 'Korondile', 'Malkagufu', 'Lakole (Wajir)', 'Batalu', 'Sarman', 'Mansabubu',
      'Riba', 'Elben', 'Wajir Central', 'Township (Wajir)', 'Barwako', 'Hodhan', 'Alimao', 'Jogoo (Wajir)',
      'Makoror', 'Got Ade', 'Burder', 'Sarif', 'Tuli', 'Kajaja', 'Dadajabulla', 'Abakore',
      'Benane (Wajir)', 'Meri', 'Lagbogol', 'Dilmanyale', 'Elnur', 'Tula Tula', 'Bamba (Wajir)', 'Della',
      'Anole', 'Masalale', 'Basir', 'El-Das', 'Kilimani (Wajir)', 'Siyoi', 'Wajir Airport Area', 'Bulla Wagberi (Wajir)',
      'Bulla Jogoo', 'Bulla Mpya (Wajir)', 'El-Nur', 'Boji', 'Arbajahan', 'Khorof', 'Hungai', 'Ganyure',
      'Dambas', 'Kutulo North', 'Lafaley', 'Waradey', 'Garsey', 'Maja', 'Dunto', 'Biamaad',
      'Qarsa', 'Godoma', 'Ajawa', 'Kiliwehiri', 'Malkasala', 'Wajir South', 'Habaswein Central', 'Dilmanyale Stage',
      'Khorof Harar Market', 'Tarbaj Market', 'Bute West', 'Bute East', 'Gurar Border', 'Danaba North', 'Buna West',
      'Korondile Stage', 'Batalu Market', 'Eldas Central', 'Della Stage', 'Griftu Market', 'Lagbogol North',
      'Sabuli Market', 'Kajaja 2', 'Diff Border', 'Leheley Market', 'Wajir Bor North', 'Burmayo', 'Salalma',
      'Koton', 'Halane', 'Furaha (Wajir)',
    ],
  },
  {
    name: 'Mandera',
    code: '009',
    towns: [
      'Mandera', 'Elwak', 'Rhamu', 'Takaba', 'Banisa', 'Lafey', 'Arabia', 'Fino',
      'Kotulo (Mandera)', 'Ashabito', 'Malkamari', 'Khalalio', 'Neboi', 'Shimbir Fatuma', 'Wargadud', 'Rhamu Dimtu',
      'Kiliwehiri (Mandera)', 'Derkhale', 'Guba', 'Malka Mari', 'Kobo', 'Eymole', 'Lagsure', 'Choroqo',
      'Bura (Mandera)', 'Kamora', 'Libehia', 'Alango Gof', 'Elram', 'Warankara', 'Damasa', 'Fino Market',
      'Sala (Mandera)', 'Gari', 'Marothile', 'Bulla Jamhuri (Mandera)', 'Bulla Mpya (Mandera)', 'Bulla Power', 'Bulla Nguvu',
      'Bulla Township', 'Kamoro Liban', ' Shafshafey', 'Khamis', 'Bulla Hawa Border', 'Barwako (Mandera)', 'Bulla Karama (Mandera)',
      'Suka', 'Hareri', 'Olla', 'Dandu', 'Wangai', 'Gither', 'Eymole South', 'Takaba South',
      'Takaba North', 'Banisa Central', 'Banisa West', 'Lulis', 'Birkan', 'Bulla Wajir', 'Neboi Stage',
      'Khalalio Market', 'Rhamu Market', 'Yabicho', 'Gofa', 'Girisa', 'Fincharo', 'Wante', 'Elgolicha',
      'Borehole 11', 'Elwak South', 'Elwak North', 'Kutayu', 'Shimbir Fatuma North', 'Qarsa (Mandera)', 'Koromey',
      'Dabacity', 'Kiliwehiri Stage', 'Sarman (Mandera)', 'Malka Suftu', 'Lagsure Market', 'Guba North', 'Derkhale Stage',
      'Malkamari National Park', 'Choroqo Stage', 'Lafey North', 'Lafey Central', 'Alungo', 'Sala North', 'Libehia Stage',
      'Fino North', 'Arabia North', 'Arabia South', 'Damasa Border', 'Hareri Hosle', 'Olla Market', 'Mado',
      'Karari', 'Dandu West', 'Kobo Stage', 'Bulla Shafshafey', 'Bulla Buro', 'Mandera Airstrip',
    ],
  },
  {
    name: 'Marsabit',
    code: '010',
    towns: [
      'Marsabit', 'Moyale', 'Laisamis', 'Loiyangalani', 'Sololo', 'North Horr', 'Kargi', 'Logologo',
      'Merille', 'Korr', 'Ngurunit', 'South Horr', 'Illaut', 'Maikona', 'Kalacha', 'Dukana',
      'Illeret', 'Turbi', 'Forole', 'Bubisa', 'Karare', 'Songa', 'Kituruni', 'Sagante',
      'Jaldessa', 'Badassa', 'Manyatta Jillo', 'Dakabaricha', 'Dirib Gombo', 'Hula Hula', 'Mountain', 'Majengo (Marsabit)',
      'Shauri Yako (Marsabit)', 'Township (Marsabit)', 'Nagayo', 'Ura', 'Odda', 'Butiye', 'Hellu Manyatta', 'Heillu',
      'Bori', 'Dabel', 'Uran', 'Golbo', 'Walda', 'Rawana', 'Nana', 'Biyamadhow',
      'Mado Adhe', 'Antut', 'Kubi Qallo', 'El Hadi', 'Balesa', 'Kubi', 'Sibiloi', 'Moite',
      'Gatab', 'Mt Kulal', 'El Molo Bay', 'Kaisut', 'Kurkum', 'Sarima', 'Olturot', 'Lontolio',
      'Balesa Kulal', 'Logologo Market', 'Korr Stage', 'Ngurunit Valley', 'Ilaut Market', 'Laisamis Stage', 'Merille Market',
      'Sereolipi Border', 'Karare Stage', 'Hula Hula Stage', 'Dirib', 'Kambi ya Nyoka', 'Mata Arba', 'Gombo',
      'Burji', 'Saku', 'Moyale Township', 'Manyatta Burji', 'Somare', 'Biashara Street (Moyale)', 'Sessi', 'Funanyatta',
      'Sololo Makutano', 'Sololo Ramata', 'Walda North', 'Anona', 'Bori Junction', 'Ambalo', 'Dukana Market',
      'Kalacha Oasis', 'Maikona Stage', 'Kargi Stage', 'Bubisa North', 'Turbi Airstrip', 'North Horr Central',
      'El Boru', 'Gas', 'Hurri Hills',
    ],
  },
  {
    name: 'Isiolo',
    code: '011',
    towns: [
      'Isiolo', 'Garbatulla', 'Merti', 'Kinna', 'Oldonyiro', 'Modogashe North', 'Kula Mawe', 'Malkadaka',
      'Sericho', 'Bulesa', 'Kom', 'Kipsing', 'Ngaremara', 'Burat', 'Bulapesa', 'Wabera (Isiolo)',
      'Tullu Roba', 'Kiwanjani', 'Bulla Pesa', 'Kambi Garba', 'Kambi Odha', 'Kambi Juu', 'Kambi Bule', 'Township (Isiolo)',
      'Maili Saba (Isiolo)', 'Leparua', 'Lengei', 'Lenguruma', 'Nannapa', 'Kipsing Market', 'Oldonyiro Market',
      'Chari', 'Biliqo', 'Barchuma', 'Cherab', 'Dada', 'Merti Central', 'Korbesa', 'Yamicha',
      'Badana', 'Matasara', 'Belgesh', 'Gafarsa', 'Benane (Isiolo)', 'Boji (Isiolo)', 'Eresaboru', 'Kulamawe Stage',
      'Kinna North', 'Kinna South', 'Rapsu', 'Garfasa', 'Malkagalla', 'Duse', 'Bisan Biliqo', 'Chumvi Yare',
      'Shaba Gate', 'Buffalo Springs', 'Archer’s Post Bridge', 'Ngaremara Market', 'Daaba', 'Chumvi', 'Akachiu Border',
      'Kiwanja Ndege (Isiolo)', 'Isiolo Airport Road', 'LMD Estate', 'Chechelesi', 'Manyatta Zebra', 'Kambi ya Mbuzi',
      'Mashambani (Isiolo)', 'Makutano (Isiolo)', 'Subuiga Border', 'Ndumuru', 'Ngaramara', 'Gotu', 'Shaba',
      'Malka Bisanadi', 'Sericho North', 'Sericho South', 'Gafarsa Market', 'Merti Airstrip', 'Bulesa Stage',
      'Komu', 'Malkadaka Market', 'Kinna Gate (Meru NP)', 'Duse North', 'Garbatulla High School Area', 'Garbatulla Town',
      'Escarpment', 'Tullu Dimtu', 'Kambi Sheikh', 'Isiolo Central', 'Waso', 'Loiyangalani Junction', 'Kipsing North',
      'Oldonyiro North', 'Burat West', 'Burat East', 'Kambi ya Mawe', 'Barchuma Gate', 'Modogashe Border', 'Iresaboru',
      'Kubi Halo',
    ],
  },
  {
    name: 'Meru',
    code: '012',
    towns: [
      'Meru Town', 'Maua', 'Nkubu', 'Timau', 'Mikinduri', 'Kianjai', 'Laare', 'Mutuati',
      'Mitunguu', 'Kangeta', 'Makutano (Meru)', 'Gakoromone', 'Kaaga', 'Kaithe', 'Mwiteria', 'Milimani (Meru)',
      'Kambakia', 'Gikumene', 'Kithoka', 'Ruiri', 'Kiirua', 'Buuri', 'Kibirichia', 'Kisima',
      'Subuiga', 'Ngushishi', 'Kiambogo', 'Naari', 'Marimba', 'Kariene', 'Kanyakine', 'Mitunguu Market',
      'Kionyo', 'Nkuene', 'Uruku', 'Miathene', 'Kiguchwa', 'Tigania', 'Muthara', 'Karama',
      'Kunati', 'Muriri', 'Nchiru', 'Kagaene', 'Ngundune', 'Athi (Igoki)', 'Akithii', 'Urru',
      'Athiru Ruujine', 'Amugaa', 'Kaelo', 'Kabuitu', 'Maili Tatu', 'Kiutine', 'Kigane', 'Muthara Stage',
      'Lare Market', 'Kabuline', 'Ndoleli', 'Antubetwe', 'Kiegoi', 'Kanjoo', 'Giaki', 'Gaitu',
      'Abothuguchi', 'Katheri', 'Kaongo', 'Chugu', 'Kithirune', 'Mworoga', 'Githongo', 'Kinoru',
      'Meru Polytechnic Area', 'KEMU Area', 'MUST (Nchiru)', 'Kaguru', 'Igoji', 'Mweru', 'Kiringa', 'Kiongo',
      'Kinoro', 'Nkubu Stage', 'Mutindwa', 'Kibirichia Market', 'Ntugi', 'Ntirimiti', 'Maritati', 'Manyatta (Meru)',
      'Kambakia North', 'Kiorimba', 'Kianthumbi', 'Mwimbi Border', 'Karocho', 'Kiburine', 'Gatimbi', 'Kiagu',
      'Kithima', 'Karingene', 'Thangatha', 'Athwana', 'Mbeu', 'Akachiu', 'Ndumuru (Meru)',
    ],
  },
  {
    name: 'Tharaka-Nithi',
    code: '013',
    towns: [
      'Chuka', 'Chogoria', 'Marimanti', 'Kathwana', 'Magutuni', 'Chiakariga', 'Kibugua', 'Mitheru',
      'Marima', 'Kaanwa', 'Ndagani', 'Kibumbu', 'Kambandi', 'Weru', 'Karingani', 'Igambangombe',
      'Kajuki', 'Kamaindi', 'Itugururu', 'Nturukuma', 'Kiereni', 'Mariani', 'Rubate', 'Gatunga',
      'Mukothima', 'Nkondi', 'Tunyai', 'Chiakariga Market', 'Kamanyaki', 'Maragwa (Tharaka)', 'Rukurini', 'Ntugi (Tharaka)',
      'Kibung’a', 'Kiangondu', 'Mwonge', 'Kiaritha', 'Mugwe', 'Kirubia', 'Muiru', 'Kibuka',
      'Ikuu', 'Muthambi', 'Mitunguu Border (TN)', 'Kamwimbi', 'Mutindwa (Chogoria)', 'Kiini', 'Ganga', 'Kithangani',
      'Chera', 'Mugumango', 'Maara', 'Kieganguru', 'Kirimari (Chuka)', 'Lowlands (Chuka)', 'Slaughterhouse (Chuka)', 'Chuka University Area',
      'Ndagani Market', 'Gitare', 'Kambandi Stage', 'Kibugua Stage', 'Kangutu', 'Kithiori', 'Kanjuki', 'Matakiri',
      'Karurina (Chuka)', 'Kigogo', 'Ndagani East', 'Gitimbine', 'Muramba', 'Kibugua North', 'Kaanwa Stage', 'Gakurungu',
      'Ciakariga Stage', 'Kibumbu Market', 'Turima', 'Kathangacini', 'Kamarandi', 'Nkarini', 'Gitombani', 'Mwimbi',
      'Githima', 'Kieganguru Market', 'Kariakomo', 'Kianjagi', 'Kirege', 'Kiamuriuki', 'Kibuka Stage', 'Gatangani',
      'Mitheru Market', 'Nyangumi', 'Kanjoro', 'Kathwana Market', 'Itugururu Market', 'Ruguti', 'Nguruki', 'Ndagani West',
      'Kangoro', 'Magumoni', 'Kiegumo', 'Kiamuchii', 'Gitare Stage', 'Nkondi Market', 'Tunyai Stage',
    ],
  },
  {
    name: 'Embu',
    code: '014',
    towns: [
      'Embu Town', 'Runyenjes', 'Siakago', 'Kiritiri', 'Manyatta', 'Ishiara', 'Karurumo', 'Kianjokoma',
      'Kibugu', 'Gakundu', 'Kangaru', 'Kamiu', 'Dallas', 'Blue Valley', 'Majengo (Embu)', 'Shauri Yako (Embu)',
      'Njukiri', 'Kamiu Stage', 'Matakari', 'Kirimari', 'Nembure', 'Ena', 'Ugweri', 'Kigumo (Embu)',
      'Kyeni', 'Kathanjuri', 'Kanja', 'Kevote', 'Karurina', 'Gatunduri', 'Rukira', 'Mukuuri',
      'Kairuri', 'Kaveti', 'Gachoka', 'Gachuriri', 'Makima', 'Karaba', 'Mwea (Embu)', 'Riakanau',
      'Kiambere', 'Kivaa', 'Masinga Dam Border', 'Kiritiri Market', 'Kanyuambora', 'Kamumu', 'Evurore', 'Ngunyumu',
      'Nthawa', 'Muminji', 'Siakago Market', 'Kivwe', 'Mavuria', 'Gikiiro', 'Iria Itune', 'Kiamuringa',
      'Itabua', 'Nembure Market', 'Kathangariri', 'Ngandori', 'Githimu', 'Kithimu', 'Kamuketha', 'Makengi',
      'Mbuvori', 'Kiandongoro (Embu)', 'Gikuuri', 'Kasafari', 'Kagaari', 'Nthagaiya', 'Kamviu', 'Gatoori',
      'Kanja Market', 'Kavengero', 'Runyenjes Market', 'Kianjokoma Stage', 'Kibugu Market', 'Kavingaci', 'Gakwegori', 'Bagik',
      'Kithunguthia', 'Muthatari', 'Kimangaru', 'Rukira Stage', 'Kirimari Estate', 'Kamiu Hill', 'Koimugo', 'Gachavari',
      'Karimari', 'Makima Stage', 'Mbita (Embu)', 'Ishiara Market', 'Ciangera', 'Gangara', 'Kamarandi (Embu)', 'Mavuria Stage',
      'Nyangwa', 'Kithiria', 'Riandu', 'Kamwiyendwa', 'Mbeti North', 'Mbeti South', 'Kirigi',
    ],
  },
  {
    name: 'Kitui',
    code: '015',
    towns: [
      'Kitui', 'Mwingi', 'Mutomo', 'Kyuso', 'Kabati (Kitui)', 'Ikutha', 'Zombe', 'Tseikuru',
      'Migwani', 'Nuu', 'Mui', 'Endau', 'Voo', 'Kisasi', 'Matinyani', 'Katulani',
      'Kwa Vonza', 'Yatta (Kitui)', 'Kanyangi', 'Tulia', 'Katse', 'Nguni', 'Waita', 'Mumbuni',
      'Kivou', 'Nguutani', 'Thaana Nzau', 'Kalundu', 'Majengo (Kitui)', 'Mosquito (Kitui)', 'Kunda Kindu', 'Kwa Ngindu',
      'Ithiani', 'Mbitini', 'Chuluni', 'Ithookwe', 'Mulango', 'Kyangwithya', 'Miambani', 'Nzambani',
      'Malalani', 'Kanziko', 'Simisi', 'Mutha', 'Mathima', 'Kivuthini', 'Athi (Kitui)', 'Kasaini',
      'Kyatune', 'Kwa Mutonga', 'Kavisuni', 'Syongila', 'Katwala', 'Mitunguu (Kitui)', 'Ndooa', 'Inyuu',
      'Makongo', 'Kisasi Market', 'Mosa', 'Katheka', 'Wikililye', 'Museve', 'Kaveta', 'Ngiini',
      'Kyaani', 'Kalambani', 'Kwa Kilui', 'Ikoo', 'Kyaithani', 'Ngomeni (Kitui)', 'Kamuwongo', 'Tharaka (Kitui)',
      'Nuu Market', 'Endui', 'Ukasi', 'Sosoma', 'Bangali Border', 'Musavani', 'Kwa Sikukuu', 'Kwa Mweu',
      'Kanyaa', 'Kakeani', 'Kwa Siku', 'Mwingi Stage', 'Kanziku', 'Mutomo Market', 'Voo Market', 'Kyangwithya West',
      'Kyangwithya East', 'Township (Kitui)', 'Kalundu Market', 'Mwingi Central', 'Mwingi North', 'Mwingi West', 'Kitui Rural',
      'Katulani Market', 'Tulia Market', 'Kabati Stage', 'Kwa Vonza Stage', 'SEKU Area', 'Waita Market', 'Mui Valley',
      'Zombe Market',
    ],
  },
  {
    name: 'Machakos',
    code: '016',
    towns: [
      'Machakos', 'Athi River', 'Mlolongo', 'Syokimau', 'Kangundo', 'Tala', 'Matuu', 'Kathiani',
      'Masii', 'Mwala', 'Joska', 'Kamulu', 'Koma', 'Katani', 'Kinanie', 'Muthwani',
      'Makutano (Kyumbi)', 'Kyumbi', 'Chumvi (Machakos)', 'Konza', 'Malili', 'Kithimani', 'Sofia (Matuu)', 'Ndithini',
      'Masinga', 'Ekalakala', 'Kivaa (Machakos)', 'Kithyoko', 'Donyo Sabuk', 'Kilimambogo', 'Nguluni', 'Kinyui',
      'Matungulu', 'Kyeleni', 'Kambusu', 'Komarock (Kangundo)', 'Kanzalu', 'Kakuyuni', 'Kawethei', 'Muisuni',
      'Mitaboni', 'Kaewa', 'Ngiini (Kathiani)', 'Iveti', 'Kaani', 'Kaseve', 'Mua Hills', 'Katelembo',
      'Katoloni', 'Mumbuni (Machakos)', 'Eastleigh (Machakos)', 'Miwani (Machakos)', 'Cariakor (Machakos)', 'Muthini', 'Kenya Israel',
      'Majengo (Machakos)', 'Machakos Junction', 'Machakos People’s Park', 'Kola', 'Kalama', 'Kimutwa', 'Kiatineni',
      'Lumbwa', 'Vyulya', 'Wamunyu', 'Kibauni', 'Mbiuni', 'Makutano ya Mwala', 'Kabaa', 'Ikalaasa',
      'Muthetheni', 'Kikima Border', 'Ngoleni', 'Kyaani (Machakos)', 'Lukenya', 'Daystar Area', 'Kyang’ombe',
      'Devki (Athi River)', 'Makadara (Athi River)', '39 Area (Athi River)', 'Bondeni (Athi River)', 'Sofia (Athi River)',
      'Gateway Mall Area', '67 Airport View', 'Sabaki (Mlolongo)', 'Phase 3 (Mlolongo)', 'Kwa Njenga (Syokimau)',
      'SGR Nairobi Terminus Border', 'Chumvi Stage', 'Kivandini', 'Kambi Mawe', 'Kathekakai', 'Ngelani', 'Kwa Kavoo',
      'Tala Market', 'Kangundo Town', 'Matuu Town', 'Masii Stage', 'Kithimani Stage', 'Katangi', 'Ikombe',
    ],
  },
  {
    name: 'Makueni',
    code: '017',
    towns: [
      'Wote', 'Makindu', 'Emali', 'Mtito Andei', 'Kibwezi', 'Sultan Hamud', 'Nunguni', 'Tawa',
      'Kathozweni', 'Kikima', 'Mbooni', 'Mbumbuni', 'Kalamba', 'Kilala', 'Mukuyuni', 'Okia',
      'Mavindini', 'Mbitini (Makueni)', 'Kathonzweni', 'Kambu', 'Ngwata', 'Masongaleni', 'Kinyambu', 'Dwa',
      'Thange', 'Ivingoni', 'Nzambani (Makueni)', 'Kiboko', 'Simba', 'Salama', 'Kiima Kiu', 'Kalanzoni',
      'Malili (Makueni)', 'Kasikeu', 'Kola (Makueni)', 'Kilome', 'Nziu', 'Upete', 'Kalawa', 'Katangini',
      'Kikumini', 'Kitise', 'Kithuki', 'Muvau', 'Kaumoni', 'Wote Central', 'Kwa Kathoka', 'Kambi Mawe (Wote)',
      'Shauri Yako (Wote)', 'Unoa', 'Nziu Market', 'Kalamba Market', 'Kwa Kavisi', 'Itangini', 'Matiliku',
      'Mulala', 'Mutyambua', 'Kathonzweni Market', 'Tawa Market', 'Mbumbuni Stage', 'Kisau', 'Kiteta', 'Waia',
      'Kako', 'Kibaoni (Kilome)', 'Yoani', 'Ngiluni', 'Kasayani', 'Kyanginywa', 'Kiu', 'Muusini',
      'Ndovoini', 'Kathonzweni West', 'Machinery', 'Kambu Stage', 'Darajani', 'Kathekani', 'Nthongoni', 'Ngomeni (Kibwezi)',
      'Kikumbulyu', 'Nguumo', 'Makindu Stage', 'Kalulini', 'Kiboko Market', 'Emali Market', 'Sultan Hamud Stage',
      'Salama Market', 'Nunguni Market', 'Mukaa', 'Kyambeke', 'Kima', 'Kavatanzou', 'Mbooni Hills', 'Tulimani',
      'Kithungo', 'Utangwa', 'Itetani', 'Mavindini Stage', 'Kiumoni', 'Kwa Matingi', 'Kambu Market', 'Mtito Andei Gate',
      'Tsavo River',
    ],
  },
  {
    name: 'Nyandarua',
    code: '018',
    towns: [
      'Ol Kalou', 'Engineer', 'Njabini', 'Ndaragwa', 'Mairo Inya', 'Magumu', 'Kinangop', 'Nyahururu Border',
      'Ol Joro Orok', 'Ngano', 'Tumaini', 'Kipipiri', 'Miharati', 'Wanjohi', 'Geta', 'Ndemi',
      'Karati', 'Henny', 'Flyover (Magumu)', 'Karangatha', 'North Kinangop', 'South Kinangop', 'Haraka', 'Bamboo',
      'Kenton', 'Githioro', 'Mawingo', 'Kaimbaga', 'Rurii', 'Kasuku (Nyandarua)', 'Shamatta', 'Kiriita',
      'Maili Nne', 'Maili Kumi', 'Shamata', 'Leshau', 'Pondo', 'Mathingira', 'Karago-ini', 'Muruaki',
      'Murungaru', 'Gathara', 'Kagondo', 'Nyakio', 'Charagita', 'Kanyagia', 'Kiriogo', 'Kahuho',
      'Mkungi', 'Passenga', 'Gathanji', 'Weru (Nyandarua)', 'Silanga (Ol Kalou)', 'Huruma (Ol Kalou)', 'Boiman', 'Gatimu',
      'Mairo Kumi', 'Shauri', 'Ngorika', 'Dundori Border', 'Captain', 'Githunguri (Kinangop)', 'Munyaka (Kinangop)',
      'Ndaragwa Market', 'Kianjata', 'Gwa Kung’u', 'Mairo Inya Stage', 'Kaheho', 'Ngorongo', 'Karima', 'Leshau Pondo',
      'Kanyiriri', 'Ndururi', 'Kanjuiri', 'Mirangine', 'Sabugo', 'Malewa', 'Gituamba', 'Kagaa',
      'Mutanga', 'Simbara', 'Ngamini', 'Muruaki Stage', 'Kenton Market', 'Geta Bush', 'Wanjohi Market', 'Miharati Stage',
      'Ol Kalou Town', 'Kipipiri Centre', 'Njabini Stage', 'Engineer Town', 'North Kinangop Stage', 'Haraka Market',
      'Magumu Stage', 'Karangatha Market', 'Henny Centre', 'Shamata Market', 'Ol Joro Orok Stage', 'Boiman Market',
      'Tumaini Market', 'Kaimbaga Stage', 'Gatimu Centre', 'Charagita Stage',
    ],
  },
  {
    name: 'Nyeri',
    code: '019',
    towns: [
      'Nyeri Town', 'Karatina', 'Othaya', 'Naro Moru', 'Mweiga', 'Chaka', 'Mukurweini', 'Endarasha',
      'Skuta', 'Kamakwa', 'Kingongo', 'Ruringu', 'Pembe Tatu', 'Asian Quarter', 'Ring Road (Nyeri)', 'Majengo (Nyeri)',
      'Kihuyo', 'Tetulini', 'Wamagana', 'Gathuthi', 'Giakanja', 'Ihithe', 'Kagumo (Nyeri)', 'Karurumo (Nyeri)',
      'Ihururu', 'Kagere', 'Chinga', 'Kagicha', 'Gachatha', 'Mathira', 'Kaiyaba', 'Kiamabara',
      'Kiamariga', 'Ragati', 'Kangocho', 'Kanjuri', 'Sagana Border (Nyeri)', 'Kiharo', 'Iria-ini', 'Gakindu',
      'Karaba (Mukurweini)', 'Gikondi', 'Rutune', 'Tambaya', 'Ngaini', 'Mukurweini Town', 'Kigumo (Mukurweini)', 'Gura',
      'Kiawaithanji', 'Kinunga', 'Kiawarigi', 'Ngandu', 'Ngorano', 'Gatung’ang’a', 'Kiandu', 'Muthinga',
      'Kagumo Stage', 'Kamwenja', 'Nyeri Hill', 'Mathari', 'Dedan Kimathi Univ Area', 'DeKUT / Bomas', 'DeKUT / Embassy', 'DeKUT Gate A', 'DeKUT Gate B', 'Nyeri CBD', 'Nyeri View', 'Blue Valley (Nyeri)',
      'Chaka Ranch Area', 'Kiganjo', 'Marua', 'Karicheni', 'Ndiriti', 'Kiamathaga', 'Mweiga Stage', 'Kamariki',
      'Kinyaiti', 'Kabaru', 'Kiamutiga', 'Nairutia', 'Lamuria', 'Ngobit (Nyeri)', 'Watuka', 'Embaringo',
      'Charity', 'Bellevue (Kieni)', 'Narumoru Town', 'Gakawa', 'Tigithi', 'Solio', 'Mbiriri', 'Kiamuya',
      'Gataragwa', 'Mwiyogo', 'Endarasha Stage', 'Amboni', 'Kihato', 'Mukurweini Stage', 'Othaya Market',
      'Karatina Market', 'Karatina Stage', 'Tumutumu', 'Gathaiti', 'Ihithe', 'Karicheni Stage', 'Kiganjo Police College Area',
      'Githiru', 'Gitero', 'Nyaribo', 'Kihatha',
    ],
  },
  {
    name: 'Kirinyaga',
    code: '020',
    towns: [
      'Kerugoya', 'Sagana', 'Kutus', 'Kagio', 'Wanguru', 'Mwea', 'Baricho', 'Kianyaga',
      'Kagumo', 'Kibingoti', 'Kimicha', 'Kiamutugu', 'Gathambi', 'Kangaita', 'Kiamaina', 'Kiaritha (Kirinyaga)',
      'Kibirigwi', 'Karoti', 'Ngurubani', 'Makutano (Mwea)', 'Kimbimbi', 'Mutithi', 'Kandongu', 'Piave',
      'Gacharu', 'Murinduko', 'Difathas', 'Tebere', 'Thiba', 'Wamumu', 'Karira', 'Togonye',
      'Kangaru (Mwea)', 'Gathigiriri', 'Nyangati', 'Kiamugumo', 'Kabare', 'Rukenya', 'Kiamuthambi', 'Gitaku',
      'Karumandi', 'Kianyaga Market', 'Kiaragana', 'Gichugu', 'Ndia', 'Kiine', 'Kiburu', 'Mururi',
      'Kiangai', 'Getuya', 'Kagumo Market', 'Kutus Stage', 'Kutus University Area', 'Kerugoya Town', 'Kanjinji',
      'Kamiigua', 'Gakindu (Kirinyaga)', 'Mukure', 'Kiamwenja', 'Kathaka', 'Kiandai', 'Rukanga (Kirinyaga)', 'Kiaruri',
      'Gathoge', 'Karima (Kirinyaga)', 'Gatugura', 'Kii', 'Kabonge', 'Kaguyu', 'Miringa-ini', 'Ngariama',
      'Rungeto', 'Kii Bridge', 'Kimbimbi Stage', 'Wanguru Town', 'Mwea Prison Area', 'Red Soil', 'Kiarukungu (Mwea)',
      'Gathumbi', 'Mutithi Stage', 'Kagioini', 'Sagana Town', 'Kagio Town', 'Baricho Market', 'Kibirigwi Market',
      'Kibingoti Stage', 'Mukangu', 'Karia', 'Kiaruhiu', 'Kamweti', 'Gathambi Stage', 'Kiamathambo', 'Kianderi',
      'Gichiche', 'Ngiini (Kirinyaga)', 'Gikuyu', 'Nyangati Stage', 'Rukanga Market', 'Nduini', 'Kiamiciri',
      'Kangai', 'Mathangauta', 'Karaini', 'Kii River',
    ],
  },
  {
    name: "Murang'a",
    code: '021',
    towns: [
      "Murang'a Town", 'Kenol', 'Makuyu', 'Kangema', 'Kandara', 'Maragua', 'Kiria-ini', 'Kangari',
      'Sabasaba', 'Kabati (Murang’a)', 'Kigumo', 'Kahuro', 'Kiriaini Market', 'Mukurwe', 'Gatura', 'Kigoro',
      'Ndakaini', 'Gatanga', 'Kirwara', 'Kagundu-ini', 'Ithanga', 'Kakuzi', 'Gacharage', 'Gakira',
      'Kahatia', 'Githagara', 'Gakungu', 'Mugoiri', 'Murarandia', 'Kaharati', 'Kambirwa', 'Sagana Bridge',
      'Kambiti', 'Kagaa (Murang’a)', 'Githumu', 'Kandara Town', 'Ng’araria', 'Muthithi', 'Mariira', 'Kinyona',
      'Ichichi', 'Tuthu', 'Rwathia', 'Nyakianga', 'Gitugi', 'Kanyenyaini', 'Kairo', 'Kangema Town',
      'Iyego', 'Wangu', 'Mugeka', 'Gakoe (Kangema)', 'Kamacharia', 'Kiriti', 'Gitui', 'Kamahuha',
      'Ichagaki', 'Makuyu Stage', 'Kambiti Stage', 'Kenol Town', 'Kimbimbi (Kenol)', 'Muthithi Stage', 'Kigumo Town',
      'Kangari Market', 'Ngonda', 'Kiharu', 'Mukuyu', 'Kambirwa Stage', 'Gakuyu', 'Mathioya', 'Gitura',
      'Kagumoini', 'Kiriaini Stage', 'Nyagatugu', 'Kigetuini', 'Gachocho', 'Chomo', 'Kaguthi', 'Kariara',
      'Mabanda', 'Gakurwe', 'Mbiri', 'Township (Murang’a)', 'Kihumbuini', 'Githunguri (Gatanga)', 'Kariua',
      'Kamunyaka', 'Kanyoni', 'Gathanga (Murang’a)', 'Kagongo (Murang’a)', 'Maragua Town', 'Sabasaba Stage',
      'Karimamwaro', 'Mukangu (Murang’a)', 'Gathinja', 'Karuri (Murang’a)', 'Kahuro Market', 'Kagumo-ini',
      'Kihoya', 'Kagicha (Murang’a)', 'Kaharati Stage', 'Njiiri', 'Gaturi', 'Kiriaini Central',
    ],
  },
  {
    name: 'Kiambu',
    code: '022',
    towns: [
      'Thika', 'Ruiru', 'Kikuyu', 'Kiambu Town', 'Juja', 'Limuru', 'Githurai', 'Ruaka',
      'Banana Hill', 'Gatundu', 'Karuri', 'Kahawa Wendani', 'Kinoo', 'Uthiru', 'Wangige', 'Kamakis',
      'Membley', 'Tatu City', 'Kabete', 'Kahawa Sukari (Kiambu)', 'Githurai 45', 'Mwihoko', 'Kimbo', 'Toll',
      'Witeithie', 'Ngoingwa', 'Makongeni (Thika)', 'Landless', 'Kiganjo (Thika)', 'Section 9 (Thika)', 'Section 2',
      'Biafra (Thika)', 'Kiandutu', 'Garissa Rd (Thika)', 'Mangu', 'Kamwangi', 'Gatukuyu', 'Kairi',
      'Gakoe', 'Kiamwangi', 'Ngenda', 'Mundoro', 'Ndeiya', 'Nachu', 'Lari', 'Kijabe',
      'Kimende', 'Kambaa', 'Githunguri', 'Ikinu', 'Ngewa', 'Komothai', 'Kagwe', 'Nyaga',
      'Kiratina', 'Karia (Kiambu)', 'Ndumberi', 'Riabai', 'Tinganga', 'Kanunga', 'Kihara', 'Muchatha',
      'Gachie', 'Ndenderu', 'Karura', 'Lower Kabete', 'Muguga', 'Sigona', 'Zambezi', 'Rironi',
      'Kamandura', 'Ngecha', 'Tigoni', 'Kentmere', 'Bibirioni', 'Murengeti', 'Ngarariga', 'Uplands',
      'Matathia', 'Bath', 'Kirenga', 'Escarpment (Lari)', 'Rukuma', 'Githiga', 'Kagaa (Kiambu)', 'Kwamaiko',
      'Kirangari', 'Kanyariri', 'Gitaru', 'Regen', 'Thogoto', 'Ondiri', 'Kanyanjara', 'Kagongo (Kiambu)',
      'Juja South', 'Kalimoni', 'Highpoint', 'Theta', 'Mastore', 'Kenyatta Road', 'Mugutha', 'Murera',
      'ByPass (Ruiru)', 'Kihunguro', 'Gitothua', 'Githunguchu', 'Ndenderu Junction', 'Raini', 'Kamiti',
      'Edenville', 'Runda Border (Kiambu)', 'Fourways Junction',
    ],
  },
  {
    name: 'Turkana',
    code: '023',
    towns: [
      'Lodwar', 'Kakuma', 'Lokichogio', 'Lokichar', 'Kalokol', 'Kainuk', 'Lokori', 'Kibish',
      'Todonyang', 'Lowarengak', 'Kaaling', 'Lokitaung', 'Kataboi', 'Nachukui', 'Kerio (Turkana)', 'Eliye Springs',
      'Lorgum', 'Turkwel', 'Loima', 'Lorugum', 'Lorengippi', 'Oropoi', 'Songot', 'Kalobeyei',
      'Napeikar', 'Kanamkemer', 'Kawalathe', 'Nakwamekwi', 'Nawoitorong', 'California (Lodwar)', 'Township (Lodwar)',
      'Soweto (Lodwar)', 'Nawaitorong', 'Kambi Mpya (Lodwar)', 'Natapar', 'Katilu', 'Juluk', 'Kaputir',
      'Kalemungorok', 'Kapedo', 'Lomelo', 'Lokwamosing', 'Nakukulas', 'Kangitit', 'Katilia', 'Lotubae',
      'Locheremoit', 'Lokapel', 'Lochor Edome', 'Loperot', 'Kalapata', 'Morulem', 'Kokuro', 'Lapur',
      'Meyan', 'Nadapal', 'Nanam', 'Mogila', 'Leteea', 'Pelekech', 'Kaitese', 'Kaeris',
      'Kangakipur', 'Kangalita', 'Kapua', 'Nakalale', 'Namadak', 'Kerio Delta', 'Kangirisae', 'Nakurio',
      'Kalokol Market', 'Namukuse', 'Longech', 'Lobei', 'Urum', 'Kotaruk', 'Lobei Market', 'Kamuge',
      'Lokiriama', 'Loreng', 'Nabulon', 'Lokapel Stage', 'Kakuma 1', 'Kakuma 2', 'Kakuma 3', 'Kakuma 4',
      'Kalobeyei Settlement', 'Kalobeyei Town', 'Tarach', 'Naremit', 'Lokichar Market', 'Ngamia 1', 'Amosing',
      'Kapese', 'Kainuk Bridge', 'Kakong', 'Kalemngorok', 'Lomelo Stage', 'Lokori Market', 'Nadwat',
      'Nakalale Stage', 'Kibish Border', 'Lowarengak Jetty', 'Eliye Beach',
    ],
  },
  {
    name: 'West Pokot',
    code: '024',
    towns: [
      'Kapenguria', 'Makutano', 'Ortum', 'Sigor', 'Kacheliba', 'Chepareria', 'Alale', 'Kasei',
      'Konyao', 'Suam', 'Kiwawa', 'Lomut', 'Chesegon', 'Sook', 'Endough', 'Kongelai',
      'Kanyarkwat', 'Mnagei', 'Kapkoris', 'Keringet (West Pokot)', 'Kishaunet', 'Talau', 'Siyoi (West Pokot)',
      'Kamito', 'Kapsangar', 'Kaibos', 'Lelan', 'Kabichbich', 'Tapach', 'Sina', 'Sondany',
      'Parua', 'Wakorr', 'Marich Pass', 'Sekerr', 'Masol', 'Amolem', 'Kainuk Border (WP)', 'Weiwei',
      'Maron', 'Tamugh', 'Batei', 'Sebit', 'Kapsait', 'Chepkono', 'Kipkomo', 'Ywalateke',
      'Senetwo', 'Chesera', 'Psigirio', 'Chepkobei', 'Karameri', 'Nakalale (WP)', 'Kalapata (WP)', 'Kodich',
      'Kauriong', 'Ombolion', 'Nauyapong', 'Kanyerus', 'Kapchok', 'Karita Border', 'Kiwawa Market', 'Amudat Rd',
      'Kasei Market', 'Kamketo', 'Chepnyal', 'Ptoyo', 'Takar', 'Arpollo', 'Kamatira', 'Bendera',
      'Tartar', 'Kamkul', 'Chewoyet', 'Serewo', 'Kanyarkwat Stage', 'Kodich Market', 'Makutano Market',
      'Kapenguria Stage', 'Chepareria Market', 'Ortum Market', 'Sigor Market', 'Kacheliba Market', 'Kongelai Market',
      'Alale Market', 'Suam Border', 'Kabichbich Market', 'Kapsait Market', 'Sina Market', 'Marich Market',
      'Weiwei Market', 'Lomut Market', 'Chesegon Market', 'Maron Market', 'Tamugh Market', 'Senetwo Stage',
      'Siyoi Stage', 'Keringet Market', 'Talau Stage', 'Kishaunet Stage', 'Psigirio Stage', 'Kamito Market',
    ],
  },
  {
    name: 'Samburu',
    code: '025',
    towns: [
      'Maralal', 'Baragoi', 'Wamba', 'Archers Post', 'Suguta Marmar', 'South Horr', 'Kisima (Samburu)', 'Poro',
      'Loosuk', 'Baawa', 'Lpartuk', 'Opiroi', 'Longewan', 'Lorra', 'Barsaloi', 'Marti',
      'Tuum', 'Parkati', 'Ndoto', 'Masikita', 'Latakweny', 'Ngaroni', 'Lkuroto', 'Morijo',
      'Kirimon', 'Loorok', 'Angata Nanyukie', 'Poro Stage', 'Malaso', 'Amaya', 'Lolkuniyani', 'Sereolipi',
      'Lodungokwe', 'Ngilai', 'Lkisin', 'Nairimirimo', 'Swari', 'Matakwani', 'Meibai', 'Kiltamany',
      'Lare Orok', 'Nkorika', 'Shabaa', 'Shauri Yako (Maralal)', 'Milimani (Maralal)', 'Ngari', 'Allamano',
      'Yare', 'Loikas', 'Lodosoit', 'Ngutuk Ongiron', 'Lkuroto Market', 'Sirata Oirobi', 'Maralal Central',
      'Suguta Marmar Market', 'Kisima Market', 'Baragoi Central', 'Lesirikan', 'Bendera (Baragoi)', 'Kawop',
      'Nachola', 'El Barta', 'Nalingangor', 'Waso Rongai', 'Lengei (Samburu)', 'Kauwa', 'Lkalkaloi',
      'Keno', 'Ndikir', 'Mabati', 'West Gate (Samburu)', 'Laisamis Border (Samburu)', 'Archers Post Bridge',
      'Uaso Nyiro', 'Lerata', 'Kaule', 'Lpus Leluai', 'Wamba Town', 'Sere Olipi Stage', 'Lodungokwe Market',
      'Barsaloi Market', 'Poro Market', 'Loosuk Market', 'Baawa Stage', 'Angata Nanyukie Market', 'Morijo Stage',
      'Marti Market', 'South Horr Market', 'Tuum Market', 'Ndoto Market', 'Masikita Stage', 'Kirimon Stage',
      'Lolkuniyani Market', 'Opiroi Stage', 'Longewan Market', 'Mabati Stage', 'Lpartuk Market', 'Amaya Market',
      'Lkisin Stage', 'Ngilai Stage', 'Latakweny Stage', 'Lkalkaloi Stage', 'Loikas Stage',
    ],
  },
  {
    name: 'Trans-Nzoia',
    code: '026',
    towns: [
      'Kitale', 'Kiminini', 'Endebess', 'Kwanza', 'Moi’s Bridge', 'Matunda', 'Saboti', 'Maili Saba (Kitale)',
      'Kachibora', 'Kipsaina', 'Sibanga', 'Kaplamai', 'Makutano (Kitale)', 'Nabiswa', 'Bikeke', 'Chepchoina',
      'Matisi', 'Tuwan', 'Bidii', 'Milimani (Kitale)', 'Section 6', 'Kipsongo', 'Shimo la Tewa (Kitale)',
      'Grassland', 'Line Moja', 'Laini Moja', 'Kibomet', 'Birunda', 'Sitatunga', 'Sinyereri', 'Chebarus',
      'Cherangany', 'Suwerwa', 'Kapsara', 'Motosiet', 'Kesogon', 'Sirende', 'Kinyoro', 'Gitwamba',
      'Machewa', 'Ndalu', 'Sikhendu', 'waitaluk', 'Waitaluk', 'Naitiri Border (TN)', 'Kiptogot', 'Cheptais Border',
      'Mubere', 'Wiyeta', 'Kapsitwet', 'Kapomboi', 'Kolongolo', 'Keiyo', 'Kaisagat', 'Mtoni',
      'Matisi Market', 'Kiminini Market', 'Endebess Market', 'Kwanza Market', 'Saboti Market', 'Kachibora Market',
      'Sibanga Market', 'Kaplamai Market', 'Cherangany Market', 'Kipsaina Stage', 'Moi’s Bridge Market',
      'Matunda Market', 'Nabiswa Market', 'Bikeke Market', 'Chepchoina Market', 'Kiptogot Stage', 'Sirende Market',
      'Sikhendu Market', 'Kesogon Stage', 'Motosiet Market', 'Kapsara Stage', 'Suwerwa Market', 'Sinyereri Market',
      'Birunda Market', 'Gitwamba Market', 'Machewa Market', 'Kinyoro Stage', 'Kolongolo Market', 'Kapomboi Market',
      'Kaisagat Market', 'Makutano Stage (TN)', 'Maili Nane', 'Maili Kumi (Kitale)', 'Lessos (Kitale)', 'Lukenya (Kitale)',
      'Kwanza Stage', 'Kimondo', 'Liyavo', 'Kobomwa', 'Teldet', 'Chepkorok', 'Nabeki', 'Namanjalala',
      'Bwayi', 'Nyasi', 'Geta (Trans-Nzoia)', 'Sango', 'Ndura (Kitale)', 'Marinda', 'Kabisaga',
    ],
  },
  {
    name: 'Uasin Gishu',
    code: '027',
    towns: [
      'Eldoret', 'Burnt Forest', 'Turbo', 'Moiben', 'Ziwa', 'Soy', 'Langas', 'Huruma (Eldoret)',
      'Kimumu', 'Kapsoya', 'Annex', 'Elgon View', 'Pioneer', 'Kipkaren', 'Munyaka', 'Kamukunji (Eldoret)',
      'Maili Nne (Eldoret)', 'Chepkoilel', 'Kuinet', 'Kapsaret', 'Ngeria', 'Cheptiret', 'Kesses', 'Moi University (Kesses)',
      'Timboroa', 'Ainabkoi', 'Kaptagat', 'Flax (Uasin Gishu)', 'Kipkabus', 'Tarakwa', 'Chagaiya', 'Kamagut',
      'Sugoi', 'Kipkenyo', 'Kipkorgot', 'Plateau', 'Sergoit', 'Karuna', 'Meibeki', 'Chebara (UG)',
      'Matunda (UG)', 'Soy Market', 'Kipsomba', 'Ng’enyilel', 'Tapsagoi', 'Jua Kali (Eldoret)', 'Maili Tisa',
      'Koisagat', 'Kapkei', 'Kipchamo', 'Megun', 'Simat', 'Yamumbi', 'Outspan', 'Racecourse',
      'West Indies (Eldoret)', 'Roadblock', 'Hawaii (Eldoret)', 'Kisumu Ndogo (Eldoret)', 'Kidiwa', 'Mwanzo',
      'Soko Mjinga (UG)', 'Kondoo Farm', 'Rurigi', 'Cheplaskei', 'Tulwet', 'Chuiyat', 'Ngechek', 'Kapkong',
      'Kaptumo (UG)', 'Tembelio', 'Illula', 'Bayete', 'Rehema', 'Kaptich', 'Kabiemit', 'Sosiani',
      'Action', 'Kapseret Stage', 'Airport Area (Eldoret)', 'Eldoret CBD', 'Kimumu Junction', 'Baharini (Eldoret)',
      'Kahoya', 'Kingongo (Eldoret)', 'Kapkures', 'Ngara Falls', 'Leseru', 'Kipkaren River', 'Rukuini',
      'Uswo', 'Chepsaita', 'Makutano (Eldoret)', 'Kapsundei', 'Kesses Market', 'Cheptiret Market', 'Moiben Market',
      'Ziwa Market', 'Turbo Market', 'Burnt Forest Market', 'Timboroa Market', 'Kaptagat Market', 'Kipkabus Market',
    ],
  },
  {
    name: 'Elgeyo-Marakwet',
    code: '028',
    towns: [
      'Iten', 'Kapsowar', 'Tambach', 'Chebiemit', 'Flax', 'Tot', 'Chepkorio', 'Bugar',
      'Kapcherop', 'Kaptarakwa', 'Cheptongei', 'Nyaru', 'Kamwosor', 'Muskoot', 'Chesongoch', 'Lomut (EM)',
      'Chesegon (EM)', 'Arror', 'Tunyo', 'Biretwo', 'Emsoo', 'Kamariny', 'Mindililwo', 'Singore',
      'Kipsoen', 'Kapkonga', 'Sergoit (EM)', 'Anin', 'Kessup', 'Kapchemutwa', 'Kipkwen', 'Chelingwa',
      'Sangurur', 'Kaptum', 'Liter', 'Kibendo', 'Marakwet', 'Tirap', 'Moiben Kuserwo', 'Chebara',
      'Sengwer', 'Lelan (EM)', 'Kapyego', 'Endo', 'Sambirir', 'Embobut', 'Embolot', 'Koitilial',
      'Kapsait (EM)', 'Kapsoen', 'Chesuman', 'Msekekwa', 'Kimnai', 'Kipsaos', 'Kaptagat (EM)', 'Chepkorio Market',
      'Kapkitony', 'Chororget', 'Soy North', 'Soy South', 'Chepsirei', 'Metkei', 'Kabiemit (EM)', 'Kipsinende',
      'Kapteren', 'Kapchesewes', 'Kapterik', 'Kipka', 'Chebonet', 'Moisbridge Border (EM)', 'Kapsoya (Iten)',
      'Kamogich', 'Chelingwa Stage', 'Tambach Market', 'Tot Market', 'Arror Market', 'Chesongoch Market', 'Kapsowar Market',
      'Chebiemit Market', 'Cheptongei Market', 'Kapcherop Market', 'Bugar Stage', 'Kamariny Stage', 'Iten Town',
      'Iten Viewpoint', 'Korkitony', 'Kamok', 'Cheploch Gorge', 'Turesia', 'Kipsero', 'Rokocho', 'Muno',
      'Kipsoen Market', 'Singore Market', 'Emsoo Market', 'Kiptuilong', 'Chebara Dam', 'Chebiemit Stage',
      'Sengwer Stage', 'Kapyego Market', 'Kabiego', 'Kapsumbeiywo', 'Mungwa', 'Kaptabus',
    ],
  },
  {
    name: 'Nandi',
    code: '029',
    towns: [
      'Kapsabet', 'Nandi Hills', 'Mosoriot', 'Kobujoi', 'Kaiboi', 'Lessos', 'Kabiyet', 'Kaptumo',
      'Chepterit', 'Baraton', 'Kapsisiywa', 'Kabisaga (Nandi)', 'Mutwot', 'Chemundu', 'Kamobo', 'Kilibwoni',
      'Kipkaren Salient', 'Maraba', 'Tindiret', 'Meteitei', 'Songhor', 'Chemelil Border (Nandi)', 'Kopere',
      'Kaptel', 'Kamweiga', 'Chepkumia', 'Kipsigak', 'Kaptildil', 'Chepsonoi', 'Lelmokwo', 'Ngechek (Nandi)',
      'Kipkaren (Nandi)', 'Sang’alo', 'Kebulonik', 'Ndubeneti', 'Chepterwai', 'Kipsamoo', 'Kosirai', 'Kurgung',
      'Surungai', 'Kapkolei', 'Kipsiorori', 'Kamoiywo', 'Kapchorua', 'Ollessos', 'Moisoi', 'Taitai',
      'Chebarbar', 'Serem (Nandi)', 'Banja (Nandi)', 'Kemeloi', 'Bonjoge', 'Kaptumo Market', 'Koyo',
      'Ndurio', 'Mugen', 'Kapkerer', 'Chebilat (Nandi)', 'Aldai', 'Chesumei', 'Emgwen', 'Mosop',
      'Kabianga Border', 'Kapsabet Town', 'Chebarbar Stage', 'Mosoriot Stage', 'Nandi Hills Town', 'Kipchimchim (Nandi)',
      'Sireet', 'Savani', 'Siret', 'Chepsirei (Nandi)', 'Kipkoil', 'Chepterit Market', 'Baraton Univ Area',
      'Kamobo Stage', 'Kaptel Market', 'Chemundu Market', 'Kabisaga Market', 'Kaiboi Market', 'Kabiyet Market',
      'Kilibwoni Market', 'Lessos Market', 'Ollessos Stage', 'Kipsigak Market', 'Songhor Market', 'Meteitei Market',
      'Tindiret Stage', 'Kobujoi Market', 'Kemeloi Market', 'Chepkumia Market', 'Kapkangani', 'Chepsonoi Stage',
      'Kipsamoo Market', 'Chepterwai Market', 'Sangalo Stage', 'Ngechek Market', 'Lelmokwo Stage', 'Mutwot Market',
      'Kurgung Market', 'Taitai Market', 'Kapchorua Stage', 'Kimondi',
    ],
  },
  {
    name: 'Baringo',
    code: '030',
    towns: [
      'Kabarnet', 'Eldama Ravine', 'Mogotio', 'Marigat', 'Chemalingot', 'Tenges', 'Kabartonjo', 'Chemolingot',
      'Kampi ya Samaki', 'Loruk', 'Tangulbei', 'Churo', 'Nginyang', 'Kolowa', 'Barwessa', 'Kinyach',
      'Kabimoi', 'Esageri', 'Torongo', 'Timboroa Border (Baringo)', 'Emining', 'Radat', 'Kisanana', 'Maji Mazuri',
      'Makutano (Ravine)', 'Poror', 'Kamasai', 'Lembus', 'Perkerra', 'Mochongoi', 'Kabarnet Soi', 'Kituro',
      'Kapropita', 'Sacho', 'Tuluongoi', 'Salawa', 'Kaptimbor', 'Kaptere', 'Bartabwa', 'Ossen',
      'Poi', 'Keturwo', 'Saimo', 'Kasisit', 'Bartolimo', 'Sibilo', 'Chemoe', 'Yatya',
      'Kapedo Border (Baringo)', 'Silale', 'Akoret', 'Amaya (Baringo)', 'Orus', 'Kolloa', 'Ribkwo', 'Koshi',
      'Loiwat', 'Mukutani', 'Kiserian (Baringo)', 'Ilchamus', 'Ngambo', 'Loboi', 'Sandai', 'Kapkuikui',
      'Maji Moto (Baringo)', 'Sirwa', 'Koibatek', 'Kiptagich', 'Saos', 'Ravine Market', 'Simotwet', 'Tugumoi',
      'Kipnyunguny', 'Cheberen', 'Kipkaech', 'Nyakio (Baringo)', 'Mogotio Market', 'Kisanana Market', 'Emining Market',
      'Radat Stage', 'Marigat Market', 'Kampi ya Samaki Jetty', 'Loruk Market', 'Nginyang Market', 'Chemolingot Market',
      'Tangulbei Market', 'Churo Market', 'Kabartonjo Market', 'Ossen Market', 'Barwessa Market', 'Salawa Market',
      'Tenges Market', 'Kituro Stage', 'Sacho Market', 'Kabarnet Town', 'Seguton', 'Kaptarakwa Border (Baringo)',
      'Maji Mazuri Stage', 'Torongo Market', 'Esageri Stage', 'Kabimoi Market', 'Mochongoi Market', 'Loboi Gate',
    ],
  },
  {
    name: 'Laikipia',
    code: '031',
    towns: [
      'Nanyuki', 'Nyahururu', 'Rumuruti', 'Doldol', 'Kinamba', 'Sipili', 'Ol Moran', 'Wiyumiririe',
      'Lamuria (Laikipia)', 'Matanya', 'Tigithi (Laikipia)', 'Umande', 'Daiga', 'Ethi', 'Mukogodo', 'Il Polei',
      'Kimugandura', 'Likii', 'Majengo (Nanyuki)', 'Thingithu', 'Baraka (Nanyuki)', 'Nturukuma (Nanyuki)', 'Muthaiga (Nanyuki)',
      'Sweetwaters', 'Solio Settlement', 'Naromoru Border (Laikipia)', 'Sirimon', 'Marmanet', 'Igwamiti', 'Salama (Laikipia)',
      'Manguo', 'Karandi', 'Kinamba Market', 'Gituamba (Laikipia)', 'Ngarua', 'Lonyiek', 'Sosian', 'Nglesha',
      'Wangwaci', 'Kianugu', 'Muhotetu', 'Ndindika', 'Mutara', 'Suguroi', 'Pesi', 'Mwenje',
      'Mairo Inya Border (Laikipia)', 'Ol Jabet', 'Tandare', 'Mithiga', 'Boiman (Laikipia)', 'Kwa Wanjiku', 'Maina (Nyahururu)',
      'Asian Quarters (Nyahururu)', 'Kiamaina (Nyahururu)', 'Leshao Border', 'Silibwet (Laikipia)', 'Rumuruti Town',
      'Rumuruti Market', 'Doldol Town', 'Sieku', 'Kuri Kuri', 'Chumvi (Laikipia)', 'Ngare Ndare', 'Il Ngwesi',
      'Lekurruki', 'Naibor', 'Segera', 'Kipsing Border (Laikipia)', 'Mugie', 'Luoniek', 'Posta (Rumuruti)',
      'Thome (Laikipia)', 'Matwiku', 'Tandare Market', 'Ol Moran Market', 'Sipili Market', 'Kinamba Stage',
      'Ngarua Stage', 'Wangwaci Market', 'Muhotetu Market', 'Marmanet Market', 'Igwamiti Market', 'Wiyumiririe Market',
      'Lamuria Market', 'Matanya Market', 'Daiga Market', 'Ethi Market', 'Nanyuki CBD', 'Nanyuki Airbase Area',
      'Likii Estate', 'Thingithu Estate', 'Nturukuma Stage', 'Nyahururu Town', 'Manguo Swamp Area', 'Thomson Falls Area',
      'Kianugu Stage', 'Ngobit', 'Karuga', 'Muthengera', 'Gatero', 'Kiamariga (Laikipia)', 'Kwa Mungai',
    ],
  },
  {
    name: 'Nakuru',
    code: '032',
    towns: [
      'Nakuru City', 'Naivasha', 'Gilgil', 'Molo', 'Njoro', 'Subukia', 'Mai Mahiu', 'Salgaa',
      'Lanet', 'Bahati', 'Elburgon', 'Rongai (Nakuru)', 'Keringet', 'Milimani (Nakuru)', 'Section 58', 'Shabab',
      'London (Nakuru)', 'Kapkures (Nakuru)', 'Free Area', 'Pipeline (Nakuru)', 'Whitehouse', 'Bondeni (Nakuru)', 'Kivumbini',
      'Flamingo (Nakuru)', 'Lake View', 'Menengai', 'Kiamunyi', 'Ngata', 'Kabarak', 'Kampi ya Moto',
      'Solai', 'Kabatini', 'Maili Kumi (Nakuru)', 'Maili Sita', 'Dundori', 'Wanyororo', 'Mbaruk', 'Elementaita',
      'Kikopey', 'Karagita', 'Kayole (Naivasha)', 'Kabati (Naivasha)', 'Site (Naivasha)', 'Kinamba (Naivasha)', 'Mirera',
      'Kamere', 'Kongoni', 'Maella', 'Longonot', 'Flyover (Naivasha)', 'Karati (Naivasha)', 'Kinungi', 'Karai',
      'Mau Narok', 'Likia', 'Nessuit', 'Mwisho wa Lami', 'Turi', 'Kibunja', 'Sachangwan', 'Total',
      'Mau Summit', 'Kuresoi', 'Kamara', 'Silibwet (Molo)', 'Olenguruone', 'Ambusket', 'Cheptuech', 'Kiptagich (Nakuru)',
      'Sainoi', 'Marioshoni', 'Egerton (Njoro)', 'Lare (Njoro)', 'Mauche', 'Kihingo', 'Bagaria', 'Subukia Valley',
      'Kabazi', 'Waseges', 'Kirengero', 'Mbogoini', 'Munanda', 'Ndeffo', 'Barnabas', 'Stem Hotel Area',
      'Hyrax Hill', 'Kenyatta Avenue (Nakuru)', 'Wakulima Market (Nakuru)', 'Biashara (Nakuru)', 'Naka', 'Kiamaina (Nakuru)',
      'Heshima', 'Mawanga', 'Ponda Mali', 'Rhonda', 'Kaptembwa', 'Githima (Nakuru)', 'Kwa Rhonda', 'Hilton (Nakuru)',
      'Gilgil Town', 'Kikopey Market', 'Molo Town', 'Elburgon Market', 'Njoro Town', 'Mai Mahiu Stage',
    ],
  },
  {
    name: 'Narok',
    code: '033',
    towns: [
      'Narok', 'Kilgoris', 'Suswa', 'Ololulung’a', 'Ntulele', 'Mulot (Narok)', 'Lolgorian', 'Sekenani',
      'Talek', 'Aitong', 'Lemek', 'Ewaso Ngiro', 'Nairagie Enkare', 'Mau (Narok)', 'Sogoo', 'Tendwet',
      'Olokurto', 'Enengetia', 'Enabelbel', 'Olopito', 'Oletukat', 'Limanet', 'Olenkuluo', 'Oloika',
      'Nkareta', 'Rotian', 'Siyapei', 'Mosiro', 'Duka Moja', 'Kojonga', 'Olasiti', 'Naroosura',
      'Elangata Enterit', 'Maji Moto (Narok)', 'Lemek Valley', 'Mara Rianta', 'Musiara', 'Keekorok', 'Oloolaimutia',
      'Melelo', 'Ilmotiok', 'Siana', 'Naikarra', 'Olderkesi', 'Leshuta', 'Nkoilale', 'Emarti',
      'Angata Barikoi', 'Keyian', 'Poroko', 'Shartuka', 'Oloirien', 'Kapsasian', 'Nkararo', 'Enosaen',
      'Kimintet', 'Ololchani', 'Esoit', 'Meguara', 'Kirindon', 'Olalui', 'Olontoto', 'Mogondo',
      'Ilkerin', 'Osupuko', 'Entasekera', 'Loita', 'Morijo Loita', 'Narok Town', 'Total (Narok)',
      'Majengo (Narok)', 'London (Narok)', 'Nkorkorri', 'Lenana (Narok)', 'Kishermoruak', 'Fanaka (Narok)', 'Olerai',
      'Maasai Mara Univ Area', 'Ntulele Stage', 'Duka Moja Stage', 'Suswa Market', 'Nairagie Enkare Market', 'Olokurto Market',
      'Mau Narok Border (Narok)', 'Mulot Market', 'Sogoo Market', 'Tendwet Market', 'Ololulung’a Market', 'Lemek Market',
      'Talek Gate', 'Sekenani Gate', 'Aitong Market', 'Kilgoris Town', 'Lolgorian Town', 'Angata Barikoi Market',
      'Kirindon Market', 'Keyian Market', 'Shartuka Market', 'Enosaen Market', 'Kimintet Stage', 'Nkararo Market',
      'Ewaso Ngiro Market', 'Naroosura Market',
    ],
  },
  {
    name: 'Kajiado',
    code: '034',
    towns: [
      'Kitengela', 'Ngong', 'Ongata Rongai', 'Kiserian', 'Kajiado Town', 'Namanga', 'Loitokitok', 'Isinya',
      'Bissil', 'Kimana', 'Matasia', 'Oloolua', 'Bulbul', 'Embulbul', 'Kerarapon', 'Nkaimurunya',
      'Tuala', 'Kandisi', 'Rimpa', 'Nkoroi', 'Olekasasi', 'Gataka', 'Maasai Lodge', 'Mayor Road',
      'Acacia (Kitengela)', 'Yukos', 'Milimani (Kitengela)', 'Noonkopir', 'Chuna', 'Boston (Kitengela)', 'New Valley',
      'Kag (Kitengela)', 'Oloosirkon', 'Sholinke', 'Kipeto', 'Oletepes', 'Olteyani', 'Corner Baridi', 'Olepolos',
      'Kona Mbaya (Kajiado)', 'Saikeri', 'Ewuaso Kedong', 'Suswa Border (Kajiado)', 'Olkeri', 'Ilbissil', 'Maili Tisa (Kajiado)',
      'Kumpa', 'Mashuuru', 'Sultan Hamud Border (Kajiado)', 'Imaroro', 'Kenyawa', 'Poka', 'Emali Border (Kajiado)',
      'Eselenkei', 'Rombo', 'Illasit', 'Njukini (Loitokitok)', 'Entonet', 'Lenkisim', 'Amboseli Gate',
      'Namanga Border', 'Meto', 'Torosei', 'Kilonito', 'Magadi', 'Olorgesailie', 'Shompole', 'Nguruman',
      'Loodokilani', 'Elangata Wuas', 'Mile 46', 'Singiraini', 'Kajiado CBD', 'Majengo (Kajiado)', 'Oloilalei',
      'Nkoile', 'Sajiloni', 'Olturoto', 'Enkorika', 'Dalalekutuk', 'Kaputiei', 'Kitenkela Export Processing Zone',
      'Kiserian Dam Area', 'Matasia Stage', 'Ngong Hills Stage', 'Gataka Stage', 'Rongai Maasai Mall', 'Tuskys Stage (Rongai)',
      'Isinya Market', 'Konza (Kajiado)', 'Ilpolosat', 'Oldonyo Orok', 'Mailua', 'Olkaria Border', 'Kipeto Wind Park',
      'Kimana Market', 'Loitokitok Town', 'Rombo Market', 'Illasit Border', 'Mashuuru Market', 'Magadi Town',
      'Bissil Market',
    ],
  },
  {
    name: 'Kericho',
    code: '035',
    towns: [
      'Kericho', 'Litein', 'Londiani', 'Kipkelion', 'Sosiot', 'Chepseon', 'Kapkatet', 'Kabianga',
      'Kapsoit', 'Kapsuser', 'Brooke', 'Kipchimchim', 'Kapsaos (Kericho)', 'Nyagacho', 'Matobo', 'Majengo (Kericho)',
      'Ainamoi', 'Kapsorok', 'Kiptere', 'Sigowet', 'Soin', 'Kaitui', 'Chilchila', 'Fort Ternan',
      'Koru (Kericho)', 'Kedowa', 'Barsiele', 'Tuiyobei', 'Kunyak', 'Kamasian', 'Lesirwo', 'Tendeno',
      'Sorget', 'Chepsir', 'Kimugul', 'Roret', 'Kamaso', 'Kaplong Border (Kericho)', 'Chemosot', 'Kipwastuiyo',
      'Cheboin', 'Kibwastuiyo', 'Ngoina', 'Kapcheluch', 'Kapsitet', 'Kiptugumo', 'Kapletundo', 'Cheplanget',
      'Cheborgei', 'Tebesonik', 'Mabasi', 'Kaptele', 'Koiwa Border', 'Chemamul', 'Kebenet', 'Kiptome',
      'Kaitet', 'Kimulot (Kericho)', 'Jamji', 'Changoi', 'Saosa', 'Kapkatet Market', 'Litein Town', 'Sosiot Market',
      'Ainamoi Market', 'Sigowet Market', 'Kapsuser Market', 'Kabianga Univ Area', 'Kapsoit Stage', 'Chepseon Stage',
      'Londiani Market', 'Kedowa Stage', 'Kipkelion Market', 'Fort Ternan Stage', 'Chilchila Market', 'Kunyak Market',
      'Kamasian Market', 'Tebesonik Market', 'Roret Market', 'Cheboin Stage', 'Cheborgei Market', 'Ngoina Market',
      'Kapsorok Market', 'Kiptere Market', 'Soin Market', 'Kaitui Market', 'Kericho CBD', 'Uhuru Gardens (Kericho)',
      'Site (Kericho)', 'Motobo', 'Kipsitet', 'Kapsaos Stage', 'Brooke Centre', 'Duka Moja (Kericho)', 'Kipketer',
      'Nairobi Road (Kericho)', 'Temple Road', 'Tea Research Area', 'Chelimo', 'Kaptumo (Kericho)', 'Macheisok',
      'Kamaso Stage', 'Chemosot Market',
    ],
  },
  {
    name: 'Bomet',
    code: '036',
    towns: [
      'Bomet', 'Sotik', 'Longisa', 'Mulot', 'Silibwet', 'Ndanai', 'Mogogosiek', 'Kaplong',
      'Chebunyo', 'Sigor (Bomet)', 'Chepalungu', 'Siongiroi', 'Makimeny', 'Kipreres', 'Olbutyo', 'Kaboson',
      'Koiwa', 'Kimulot', 'Boito', 'Cheptalal', 'Kapset', 'Kapkoros', 'Embomos', 'Itare',
      'Chesoen', 'Nyaribo (Bomet)', 'Tegat', 'Merigi', 'Kembu', 'Longisa Market', 'Kipsonoi', 'Chemagel',
      'Manaret', 'Abosi', 'Rongena', 'Chebilat', 'Ndanai Market', 'Gorgor', 'Kongasis', 'Gelegele',
      'Kapletundo (Bomet)', 'Tarakwa (Bomet)', 'Chebole', 'Masese', 'Kapsimotwa', 'Chemaner', 'Kapsinendet',
      'Singorwet', 'Njerian', 'Mabwaita', 'Itembe', 'Kipyosit', 'Chepkosa', 'Kyogong', 'Bomet Town',
      'Bomet Stadium Area', 'Township (Bomet)', 'Silibwet Stage', 'Tenwek', 'Kipkebe', 'Chebangang', 'Koiwa Market',
      'Mogogosiek Market', 'Boito Market', 'Cheptalal Market', 'Embomos Market', 'Kapkoros Market', 'Kimulot Market',
      'Sotik Town', 'Kaplong Market', 'Chebilat Border', 'Manaret Market', 'Abosi Market', 'Rongena Market',
      'Kipsonoi Stage', 'Chebole Market', 'Siongiroi Market', 'Chebunyo Market', 'Sigor Market (Bomet)', 'Kaboson Market',
      'Olbutyo Market', 'Makimeny Market', 'Bingwa', 'Kipreres Market', 'Kapsinendet Stage', 'Chemaner Market',
      'Merigi Market', 'Kembu Market', 'Tegat Market', 'Chesoen Market', 'Kyogong Market', 'Itembe Market',
      'Mulot Stage', 'Mulot Market (Bomet)', 'Kipyosit Stage', 'Chepkosa Stage', 'Gorgor Market', 'Gelegele Stage',
      'Kapsimotwa Market', 'Kongasis Market', 'Mugango', 'Chepchabas', 'Singorwet Stage',
    ],
  },
  {
    name: 'Kakamega',
    code: '037',
    towns: [
      'Kakamega', 'Mumias', 'Malava', 'Butere', 'Lugari', 'Khayega', 'Shinyalu', 'Navakholo',
      'Matete', 'Khwisero', 'Lurambi', 'Mahiakalo', 'Shirere', 'Sichirayi', 'Amalemba', 'Milimani (Kakamega)',
      'Kefinco', 'Sichilayi', 'Lubao', 'Kambi Mwanza', 'Kabras', 'Namagara', 'Chegulo', 'Kambiri',
      'Musingu', 'Sigalagala', 'Ikolomani', 'Musoli', 'Eregi', 'Shibuye', 'Mukhuyu', 'Shamata (Kakamega)',
      'Isukha', 'Murhanda', 'Ileho', 'Kambiri Stage', 'Shikulu', 'Shianda', 'Sabatia (Butere)', 'Shiatsala',
      'Marama', 'Lunza', 'Manyulia', 'Mabole', 'Eshisiru', 'Eshikalame', 'Koyonzo', 'Matungu',
      'Mayoni', 'Khalaba (Matungu)', 'Namamali', 'Kholera', 'Ekero', 'Shibale', 'Musanda', 'Bumini',
      'Harambee (Mumias)', 'Matungu Market', 'Sidindi Border (Kakamega)', 'Dudi', 'Mulwanda', 'Mushikulu', 'Mungakha',
      'Mwibona', 'Khwisero Market', 'Mundeku', 'Mwitukho', 'Kisa', 'Ingotse', 'Budonga', 'Nambacha',
      'Bunyala (Kakamega)', 'Eshisiru Market', 'Sidikho', 'Makunga', 'Lumakanda', 'Turbo Border (Lugari)', 'Chekalini',
      'Mautuma', 'Lugari Station', 'Matunda Border (Lugari)', 'Likuyani', 'Kongoni (Lugari)', 'Sango (Lugari)', 'Soy (Lugari)',
      'Nzoia (Lugari)', 'Sinoko', 'Kivaywa', 'Chimoi', 'Samitsi', 'Tande', 'Butali', 'Chemuche',
      'Mugai', 'Matsakha', 'Kakamega CBD', 'Koromatangi', 'Rosterman', 'MMUST Area', 'Bukura', 'Shikoti',
      'Navakholo Market',
    ],
  },
  {
    name: 'Vihiga',
    code: '038',
    towns: [
      'Mbale', 'Luanda', 'Chavakali', 'Majengo', 'Serem', 'Kaimosi', 'Emuhaya', 'Vihiga Town',
      'Mudete', 'Sabatia', 'Wodanga', 'Jebrok', 'Gisambai', 'Hamisi', 'Shamakhokho', 'Cheptulu',
      'Banja', 'Tambua', 'Muhudu', 'Kapsotik', 'Gamakoiwa', 'Gambogi', 'Kilingili', 'Ebwali',
      'Esibuye', 'Ebusakami', 'Bunyore', 'Esirulo', 'Ebunangwe', 'Ekwanda', 'Mumboha', 'Ipali',
      'Essaba', 'Wekhomo', 'Maseno Border (Vihiga)', 'Standkisa', 'Kima (Vihiga)', 'Ebusiratsi', 'Mwichio', 'Ematsi',
      'Kilingili Market', 'Mago', 'Chango', 'Kidundu', 'Kegoye', 'Viyalo', 'Iduku', 'Chandumba',
      'Lyanaginga', 'Mungoma', 'Vihiga Market', 'Maragoli', 'Matsigulu', 'Chavakali Market', 'Izava', 'Lyaduywa',
      'Busali', 'Kivagala', 'Ivona', 'Solongo', 'Vokoli', 'Mulundu', 'Gavudunyi', 'Kapsengere',
      'Jepkoyai', 'Tigoi', 'Erusui', 'Senende', 'Kaimosi Complex', 'Chepsonoi Border (Vihiga)', 'Buyangu',
      'Gisambai Market', 'Serem Market', 'Shamakhokho Market', 'Cheptulu Market', 'Jebrok Market', 'Mudete Stage',
      'Sabatia Market', 'Wodanga Stage', 'Mbale Central', 'Chavogere', 'Kegendirova', 'Matsulu', 'Mambai',
      'Emuhaya Market', 'Luanda Market', 'Esibila', 'Emanyonyi', 'Ebwiranyi', 'Ebuyangu', 'Emmukunzi', 'Mwibona (Vihiga)',
      'Magui', 'Igunga', 'Ndiru (Vihiga)', 'Kigama', 'Kapsambo', 'Kaimosi Friends Univ Area', 'Munzatsi',
      'Kidundu Stage', 'Gahumbwa', 'Mahanga', 'Bukuga', 'Kisia',
    ],
  },
  {
    name: 'Bungoma',
    code: '039',
    towns: [
      'Bungoma', 'Webuye', 'Kimilili', 'Chwele', 'Malaba (Bungoma)', 'Kamukuywa', 'Sirisia', 'Kanduyi',
      'Naitiri', 'Cheptais', 'Kapsokwony', 'Kopsiro', 'Kaptama', 'Bokoli', 'Misikhu', 'Matulo',
      'Panpaper (Webuye)', 'Lugulu', 'Milo', 'Sitikho', 'Sang’alo (Bungoma)', 'Musikoma', 'Khalaba', 'Mjini (Bungoma)',
      'Siritanyi', 'Mupeli', 'Bungoma CBD', 'Mateka', 'Ndivisi', 'Muchi', 'Mihuu', 'Maraka',
      'Lwakhakha', 'Lwandanyi', 'Namwela', 'Chebukaka', 'Nalondo', 'Kabuchai', 'Bumula', 'Myanga',
      'Kimaeti', 'Khasoko', 'Siboti', 'Mateka Stage', 'Kabula', 'Sio', 'Nambale Border (Bungoma)', 'Mayanja',
      'Kibabii', 'Tuuti', 'Mwibale', 'Machwele', 'Toloso', 'Kibisi', 'Tongaren', 'Ndalu (Bungoma)',
      'Mbakalo', 'Milima', 'Soysambu (Tongaren)', 'Brigadier', 'Sikhendu (Bungoma)', 'Naitiri Market', 'Kamukuywa Market',
      'Kiminini Border (Bungoma)', 'Kimilili Town', 'Kibingei', 'Maeni', 'Chesamisi', 'Kamusinga', 'Nasaka',
      'Kapsokwony Market', 'Chebyuk', 'Kopsiro Market', 'Cheptais Market', 'Kapkateny', 'Sasuri', 'Nomorio',
      'Chwele Market', 'Sanandiki', 'Mukuyuni (Bungoma)', 'Sirisia Market', 'Malakisi', 'Lwandanyi Market', 'Changara',
      'Lwakhakha Border', 'Chepkube', 'Korosiandet', 'Chemses', 'Tulumba', 'Bukembe', 'Nzoia Sugar',
      'Marrel', 'Mabanga', 'Nalondo Market', 'Musese', 'Bumula Market', 'Khasoko Market', 'Mayanja Kibuke',
      'Webuye Central', 'Webuye East', 'Webuye West', 'Bokoli Market', 'Misikhu Market',
    ],
  },
  {
    name: 'Busia',
    code: '040',
    towns: [
      'Busia', 'Malaba', 'Nambale', 'Port Victoria', 'Funyula', 'Bumala', 'Butula', 'Amagoro',
      'Kocholia', 'Moding', 'Angurai', 'Katakwa', 'Chakol', 'Adungosi', 'Apegei', 'Asing’e',
      'Olepito', 'Okuleu', 'Lukolis', 'Kwangamor', 'Amukura', 'Namboboto', 'Nangina', 'Sio Port',
      'Nambuku', 'Agenga', 'Bujwanga', 'Budalangi', 'Siginga', 'Makunda', 'Mukhobola', 'Rukala',
      'Bukoma', 'Bumadeya', 'Muluwa', 'Marachi', 'Tingolo', 'Elugulu', 'Bujumba', 'Bumala B',
      'Sega Border (Busia)', 'Murumba', 'Matayos', 'Nasewa', 'Lwanya', 'Mundika', 'Bukhayo', 'Mayenje',
      'Kisoko', 'Lwanda (Busia)', 'Mabunge', 'Burumba', 'Marachi Estate', 'Sofia (Busia)', 'Mjini (Busia)',
      'Arubaine', 'Amerikwai', 'Bugeng’i', 'Korinda', 'Alupe', 'Kikwamet', 'Bulemia', 'Osieko',
      'Marenga', 'Namabusi', 'Nanderema', 'Nambale Market', 'Buyofu', 'Lukhuna', 'Tangakona', 'Murende',
      'Sidindi (Busia)', 'Bumutiru', 'Bulanda', 'Nangosia', 'Odiado', 'Ganjala', 'Bukiri', 'Wakhungu',
      'Namasali', 'Mulukoba', 'Runyu', 'Kanjala', 'Bumala Market', 'Butula Market', 'Funyula Market',
      'Port Victoria Jetty', 'Sio Port Market', 'Malaba Border', 'Malaba Town', 'Amagoro Stage', 'Kocholia Market',
      'Angurai Market', 'Moding Market', 'Chelelemuk', 'Akichelesit', 'Ikapolok', 'Kamolo', 'Kidera',
      'Bukhulungu', 'Sidonge', 'Madende', 'Namboboto Market',
    ],
  },
  {
    name: 'Siaya',
    code: '041',
    towns: [
      'Siaya', 'Bondo', 'Ugunja', 'Yala', 'Usenge', 'Ukwala', 'Sega', 'Ndori',
      'Akala', 'Kombewa Border (Siaya)', 'Luanda Kotieno', 'Ngiya', 'Boro', 'Uranga', 'Madiany', 'Asembo Bay',
      'Kagilo', 'Kamito (Siaya)', 'Lwak', 'Nyang’oma', 'Wagai', 'Anyiko', 'Jera', 'Ambira',
      'Sidindi', 'Sigomere', 'Masiro', 'Rang’ala', 'Uholo', 'Sifuyo', 'Ukwala Market', 'Simur',
      'Abom', 'Nzoia (Siaya)', 'Rabuor (Siaya)', 'Kodiaga', 'Mutumbu', 'Marenyo', 'Sinaga', 'Ramula',
      'Onyinyore', 'Maliera', 'Ndere', 'bar Ober', 'Bar Ober', 'Gombe', 'Kogelo', 'Nyadorera',
      'Hawinga', 'Kadenge', 'Kanyibok', 'Uriri (Siaya)', 'Mwer', 'Usigu', 'Uhanya Beach', 'Mageta Island',
      'Ndeda Island', 'Got Agulu', 'Nango', 'Kanyaboli', 'Kombo', 'Yimbo', 'Nyamonye', 'Misori',
      'Wichlum', 'Kopi', 'Liunda', 'Kagwa', 'Kipasi', 'Oele Beach', 'Barkowino', 'Sinapanga',
      'Maranda', 'Kajulu (Bondo)', 'Ajigo', 'Abidha', 'Uyawi', 'Ramba', 'Raliew', 'Nyilima',
      'Aram', 'Kalandini', 'Ragengni', 'Barchando', 'Majiwa', 'Sega Market', 'Ugunja Town', 'Yala Town',
      'Bondo Town', 'Siaya CBD', 'Awelo', 'Karemo', 'Karapul', 'Rabango', 'Ulafu', 'Mahaya',
      'Kaudha', 'Nyandiwa (Siaya)', 'Ndira', 'Pap Kodero', 'Got Osimbo', 'Kagola', 'Mabinju',
    ],
  },
  {
    name: 'Kisumu',
    code: '042',
    towns: [
      'Kisumu City', 'Ahero', 'Maseno', 'Muhoroni', 'Kombewa', 'Mamboleo', 'Kondele', 'Nyamasaria',
      'Chemelil', 'Sondu', 'Kiboswa', 'Milimani (Kisumu)', 'Lolwe', 'Migosi', 'Arina', 'Polyview',
      'Mountain View (Kisumu)', 'Nyalenda', 'Manyatta', 'Obunga', 'Bandani', 'Otonglo', 'Kisian', 'Lela',
      'Dago', 'Riat Hills', 'Kanyamedha', 'Kajulu', 'Gita', 'Kibos', 'Chiga', 'Miwani',
      'Kibigori', 'Koru', 'Tamu', 'Awasi', 'Katito', 'Pap Onditi', 'Nyakach', 'Kusa',
      'Sango Rota', 'Ombeyi', 'Boya', 'Korowe', 'Rabuor', 'Holo', 'Daraja Mbili (Kisumu)', 'Kolenyo',
      'Paw Akuche', 'Akado', 'Aluor', 'Bodi', 'Chulaimbo', 'Seme', 'Kaloka', 'Asat Beach',
      'Kusa Beach', 'Dunga Beach', 'Hippo Point', 'Nanga', 'Tom Mboya Estate', 'Shauri Moyo (Kisumu)', 'Carwash',
      'Kibuye', 'Jubilee Market', 'Oginga Odinga St', 'Kondele Roundabout', 'Patel Flats', 'Makasembo', 'Kenya Re',
      'Nairobi Road (Kisumu)', 'Kisian Junction', 'Kibos Road', 'Mamboleo Junction', 'Wathorego', 'Kasagam',
      'Buoye', 'Kochieng', 'Kolwa', 'Kowino', 'Ombaka', 'Kobura', 'Withur', 'Bodi (Nyakach)',
      'Kapsorok Border (Kisumu)', 'Kipkelion Border (Muhoroni)', 'Masogo', 'Nyang’oma (Muhoroni)', 'Songhor (Kisumu)',
      'Ahero Market', 'Awasi Market', 'Katito Market', 'Pap Onditi Market', 'Sondu Market', 'Kombewa Market',
      'Maseno Univ Area', 'Muhoroni Town', 'Chemelil Complex', 'Koru Market', 'Holo Market', 'Rabuor Stage',
    ],
  },
  {
    name: 'Homa Bay',
    code: '043',
    towns: [
      'Homa Bay', 'Mbita', 'Oyugis', 'Kendu Bay', 'Ndhiwa', 'Sindo', 'Rodi Kopany', 'Rangwe',
      'Karungu Border', 'Kanyamwa', 'Magunga', 'Suba', 'Gwassi', 'Mfangano Island', 'Rusinga Island', 'Takawiri',
      'Luanda (Mbita)', 'Kiumba', 'Nyandiwa', 'Kiabuya', 'Wiga', 'Kaguria', 'Sena (Mfangano)', 'Mbita Causeway',
      'Homa Lime (Koru)', 'Kanyada', 'Asego', 'Makongeni (Homa Bay)', 'Shauri Yako (Homa Bay)', 'Sofia (Homa Bay)',
      'Site (Homa Bay)', 'Katuma', 'Ndiru', 'Asumbi', 'Nyakwere', 'Nyambare', 'Oriang', 'Kandiege',
      'Pala', 'Kibiri', 'Mawego', 'Kadel', 'Kanyaluo', 'Kosele', 'Kadongo', 'Ringa',
      'Chabera', 'Othoro', 'Kagumo (HB)', 'Mirogi', 'Magina', 'Riat (Ndhiwa)', 'Kobodo', 'Pala (Ndhiwa)',
      'Ombo', 'Kabuoch', 'Kwabwai', 'Kanyadoto', 'Kanyikela', 'Nyarongi', 'Gingo', 'Lambwe',
      'Ogongo', 'Wichlum (HB)', 'Kagimba', 'Sindo Market', 'Rowo', 'Ragwe', 'Nyatoto', 'Kibuon',
      'Got Kojowi', 'Olodo', 'Aora Chuodho', 'Kanyipir', 'Kabondo', 'Kojwach', 'Ramula (Oyugis)', 'Misambi',
      'Kokwanyo', 'Nyabola', 'Imbo', 'Sekka', 'Kamolo (HB)', 'Miruka Border', 'Chabera Stage', 'Oyugis Town',
      'Kendu Bay Pier', 'Homa Bay Pier', 'Rodi Kopany Market', 'Rangwe Market', 'Ndhiwa Town', 'Magunga Market',
      'Mbita Town', 'Rusinga Pier', 'Mfangano Pier', 'Nyandiwa Beach', 'Asumbi Mission Area', 'Kadongo Market',
      'Ringa Market', 'Kosele Market', 'Mawego Tech Area', 'Pala Market', 'Mirogi Market',
    ],
  },
  {
    name: 'Migori',
    code: '044',
    towns: [
      'Migori', 'Awendo', 'Rongo', 'Isebania', 'Kehancha', 'Sori', 'Uriri', 'Macalder',
      'Muhuru Bay', 'Ntimaru', 'Mabera', 'Kegonga', 'Kuria', 'Nyarombo', 'Nyamtiro', 'Kegonga Market',
      'Karungu', 'Bware', 'Oyani', 'Ranen', 'Rapogi', 'Kamagambo', 'Kakrao', 'Wasweta',
      'Oruba', 'Arogo', 'Kona Legio', 'Marindi', 'Namba', 'Opapo', 'Riosiri', 'Kanga',
      'Rongo Univ Area', 'Kitere', 'Kuja', 'Kanyasrega', 'Kanyamkago', 'Kwa', 'Got Kachola', 'Masara',
      'Mikei', 'Kadem', 'Ong’er', 'Othoch Rakuom', 'Kopanga', 'Lwanda Magwar', 'Sori Beach', 'Nyatike',
      'Bonde', 'Magina (Migori)', 'Kibiri (Migori)', 'Gogo Falls', 'Ndiwa', 'Kihancha', 'Ikerege', 'Gokeharaka',
      'Getambwega', 'Nyangoge', 'Komotobo', 'Masaba (Kuria)', 'Chinche', 'Maeta', 'Taranganya', 'Nyabikongori',
      'Bukira', 'Bugumbe', 'Nyamome', 'Nairobi Estate (Migori)', 'Apida', 'Kadika', 'Suna', 'Bondo Nyironge',
      'Giribe', 'Kanyimach', 'Stella', 'Kamasin', 'Mariwa', 'Piny Owacho', 'Kanyawanga', 'Dede',
      'Koderobara', 'Sony Sugar (Awendo)', 'Ranen Stage', 'Uriri Market', 'Rongo Town', 'Awendo Town',
      'Isebania Border', 'Kehancha Town', 'Sori Town', 'Muhuru Bay Pier', 'Macalder Mines', 'Karungu Pier',
      'Ntimaru Market', 'Mabera Market', 'Rapogi Market', 'Opapo Market', 'Oyani Market', 'Masara Market',
      'Kwa Market', 'Kakrao Market', 'Kagonga', 'Bware Market', 'Kopanga Border',
    ],
  },
  {
    name: 'Kisii',
    code: '045',
    towns: [
      'Kisii Town', 'Ogembo', 'Suneka', 'Keroka', 'Kenyenya', 'Nyamache', 'Keumbu', 'Tabaka',
      'Masimba', 'Marani', 'Mosocho', 'Nyamarambe', 'Etago', 'Gucha', 'Nyangusu', 'Birongo',
      'Kiogoro', 'Gesonso', 'Jogoo (Kisii)', 'Daraja Mbili', 'Nyanchwa', 'Mwembe', 'Milimani (Kisii)', 'Nyambera',
      'Getembe', 'Bobaracho', 'Bigege', 'Itierio', 'Iyabe', 'Kegati', 'Mokomoni', 'Kiamokama',
      'Ichuni', 'Ramasha', 'Gesusu', 'Nyanturago', 'Amabuko', 'Ibacho', 'Riana', 'Bomorenda',
      'Bonchari', 'Bogiakumu', 'Riosiri Border (Kisii)', 'Kenyambi', 'Magena', 'Igare', 'Sameta', 'Mokubo',
      'Itibo', 'Rigena', 'Nyabitunwa', 'Kiong’ong’i', 'Nyaguta', 'Nyakoe', 'Raganga', 'Sensi',
      'Kegogi', 'Ngenyi', 'Metembe', 'Mosocho Market', 'Iranda', 'Eramba', 'Kegogi Market', 'Nyatieko',
      'Kionganyo', 'Omoringamu', 'Gekomu', 'Nyamataro', 'Botori', 'Kitutu', 'Ruga', 'Ekerubo',
      'Getenga', 'Nyakoora', 'Kiamwasi', 'Mogonga', 'Magenche', 'Rusinga (Kisii)', 'Riopoto', 'Nyabisase',
      'Nduru', 'Sugubo', 'Motonto', 'Bochura', 'Eburi', 'Tendwet (Kisii)', 'Kanyimbo', 'Bikenti',
      'Suneka Market', 'Tabaka Soapstone', 'Ogembo Town', 'Nyamache Town', 'Kenyenya Town', 'Keumbu Market',
      'Masimba Market', 'Marani Market', 'Nyamarambe Market', 'Etago Market', 'Nyangusu Border', 'Gesusu Market',
      'Kiamokama Market', 'Birongo Market', 'Keroka (Kisii)',
    ],
  },
  {
    name: 'Nyamira',
    code: '046',
    towns: [
      'Nyamira', 'Keroka', 'Nyansiongo', 'Ekerenyo', 'Manga', 'Ikonge', 'Kebirigo', 'Miruka',
      'Ting’a', 'Rigoma', 'Magombo', 'Gachuba', 'Chepilat', 'Kijauri', 'Esise', 'Nyambaria',
      'Tombe', 'Mokomoni (Nyamira)', 'Rangenyo', 'Konate', 'Bonyunyu', 'Nyamaiya', 'Sironga', 'Kiabonyoru',
      'Nyamusi', 'Magwagwa', 'Chabera Border (Nyamira)', 'Egesieri', 'Kenyoro', 'Mekenene', 'Manga Hills',
      'Kemera', 'Riomego', 'Gesiaga', 'Kineni', 'Eronge', 'Nyakongo', 'Gesima', 'Raitigo',
      'Mochenwa', 'Mosobeti', 'Keginga', 'Ramba (Nyamira)', 'Nyaramba', 'Motagara', 'Ekerama', 'Matutu',
      'Nyabite', 'Bomwagamo', 'Boisanga', 'Itibo (Nyamira)', 'Kitutu (Nyamira)', 'Bogichora', 'Ibucha',
      'Nyagachi', 'Gekano', 'Nyamwetureko', 'Getare (Nyamira)', 'Nyansakia', 'Kiamogake', 'Kenyenya (Nyamira)',
      'Sengera', 'Mwongori', 'Bigege (Nyamira)', 'Isoge', 'Ogembo Border (Nyamira)', 'Bosiango', 'Bonyamatuta',
      'Gesiaga Market', 'Kebirigo Market', 'Ting’a Market', 'Miruka Market', 'Ekerenyo Market', 'Ikonge Market',
      'Magwagwa Market', 'Nyamusi Market', 'Kiabonyoru Market', 'Sironga Market', 'Nyamaiya Market', 'Konate Stage',
      'Rangenyo Market', 'Tombe Market', 'Manga Market', 'Kemera Market', 'Riomego Stage', 'Rigoma Market',
      'Magombo Market', 'Gachuba Market', 'Kijauri Market', 'Nyansiongo Town', 'Chepilat Border', 'Esise Market',
      'Mekenene Market', 'Gesima Market', 'Mochenwa Market', 'Mosobeti Market', 'Nyamira Town', 'Nyamira Hospital Area',
      'Raitigo Market', 'Kineni Market', 'Eronge Market', 'Nyambaria Stage', 'Nyabite Market',
    ],
  },
];

export const KENYA_COUNTIES: KenyaCounty[] = RAW_KENYA_COUNTIES.map((c) => ({
  name: c.name,
  code: c.code,
  towns: dedupeTowns(c.towns),
}));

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

export function searchKenyaTowns(query: string, countyName?: string, limit = 100): TownOption[] {
  const q = String(query || '').trim().toLowerCase();
  const cap = Math.max(1, Math.min(500, limit));
  const pool = countyName
    ? ALL_KENYA_TOWNS.filter((t) => t.county.toLowerCase() === countyName.toLowerCase())
    : ALL_KENYA_TOWNS;
  if (!q) return pool.slice(0, cap);

  const matched = pool.filter(
    (t) => t.town.toLowerCase().includes(q) || t.county.toLowerCase().includes(q)
  );
  matched.sort((a, b) => {
    const at = a.town.toLowerCase();
    const bt = b.town.toLowerCase();
    const aExact = at === q ? 0 : 1;
    const bExact = bt === q ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    const aStarts = at.startsWith(q) ? 0 : 1;
    const bStarts = bt.startsWith(q) ? 0 : 1;
    if (aStarts !== bStarts) return aStarts - bStarts;
    return at.localeCompare(bt);
  });
  return matched.slice(0, cap);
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
  { county: 'Nyeri', town: 'DeKUT / Bomas', lat: -0.3976, lng: 36.9609 },
  { county: 'Nyeri', town: 'DeKUT / Embassy', lat: -0.3995, lng: 36.9635 },
  { county: 'Nyeri', town: 'Kingongo', lat: -0.4092, lng: 36.9548 },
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
  const cap = (
    globalThis as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: {
          Geolocation?: {
            checkPermissions?: () => Promise<{ location?: string; coarseLocation?: string }>;
            requestPermissions?: (opts?: { permissions?: string[] }) => Promise<{
              location?: string;
              coarseLocation?: string;
            }>;
            getCurrentPosition?: (opts?: {
              enableHighAccuracy?: boolean;
              timeout?: number;
              maximumAge?: number;
            }) => Promise<{ coords: { latitude: number; longitude: number } }>;
          };
        };
      };
    }
  ).Capacitor;

  const capGeo = cap?.isNativePlatform?.() ? cap.Plugins?.Geolocation : undefined;
  if (capGeo?.getCurrentPosition) {
    try {
      const currentPerm = capGeo.checkPermissions ? await capGeo.checkPermissions() : null;
      const alreadyGranted =
        currentPerm?.location === 'granted' || currentPerm?.coarseLocation === 'granted';
      if (!alreadyGranted && capGeo.requestPermissions) {
        const requested = await capGeo.requestPermissions({
          permissions: ['location', 'coarseLocation'],
        });
        const ok =
          requested?.location === 'granted' || requested?.coarseLocation === 'granted';
        if (!ok) {
          throw new Error(
            'Location permission denied. Enable Location for Maze® in Android App Info -> Permissions, or choose County & Town manually.'
          );
        }
      }
      let nativePos: { coords: { latitude: number; longitude: number } };
      try {
        nativePos = await capGeo.getCurrentPosition({
          enableHighAccuracy: true,
          timeout: 8000,
          maximumAge: 60_000,
        });
      } catch {
        nativePos = await capGeo.getCurrentPosition({
          enableHighAccuracy: false,
          timeout: 12_000,
          maximumAge: 300_000,
        });
      }
      const nearest = findNearestKenyanLocation(
        nativePos.coords.latitude,
        nativePos.coords.longitude
      );
      return {
        county: nearest.county,
        town: nearest.town,
        source: 'gps',
        updatedAt: new Date().toISOString(),
        lat: nativePos.coords.latitude,
        lng: nativePos.coords.longitude,
      };
    } catch (nativeErr) {
      const msg = nativeErr instanceof Error ? nativeErr.message : String(nativeErr || '');
      if (msg.toLowerCase().includes('denied')) {
        throw new Error(
          'Location permission denied. Allow Location access in App Permissions or choose County & Town manually.'
        );
      }
      if (!navigator?.geolocation) {
        throw new Error(
          'Turn on phone GPS / Location services and try again, or pick your County & Town manually.'
        );
      }
    }
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Device location is not supported here. Select County & Town manually.');
  }
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    throw new Error('Location access requires HTTPS or a secure app context. Choose your County & Town manually.');
  }

  if (navigator.permissions?.query) {
    try {
      const permStatus = await navigator.permissions.query({
        name: 'geolocation' as PermissionName,
      });
      if (permStatus.state === 'denied') {
        throw new Error(
          'Location permission is currently blocked. Allow Location for Maze® in your browser or OS site permissions and tap again, or pick County & Town manually.'
        );
      }
    } catch (permErr) {
      if (permErr instanceof Error && permErr.message.includes('blocked')) {
        throw permErr;
      }
      // Continue cleanly to getCurrentPosition when Permissions API is unsupported (e.g. Safari/Electron/custom schemes)
    }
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
      throw new Error(
        'Location permission denied. Allow Location access when prompted (or in browser/app Settings) or choose County & Town manually.'
      );
    }
    try {
      pos = await readPos({ enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 });
    } catch (secondErr) {
      const code2 = (secondErr as GeolocationPositionError | undefined)?.code;
      if (code2 === 1) {
        throw new Error(
          'Location permission denied. Allow Location access in browser/app Settings or choose County & Town manually.'
        );
      }
      if (code2 === 2) {
        throw new Error(
          'Device location is unavailable. Turn on OS Location Services (Windows Settings -> Privacy -> Location, or Phone GPS) and try again, or pick County & Town manually.'
        );
      }
      if (code2 === 3) {
        throw new Error('Location request timed out. Please try again or pick your County & Town manually.');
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

export function resolveKenyaCoords(
  county?: string,
  town?: string,
  lat?: number,
  lng?: number
): { lat: number; lng: number } | null {
  if (typeof lat === 'number' && Number.isFinite(lat) && typeof lng === 'number' && Number.isFinite(lng)) {
    return { lat, lng };
  }
  const t = String(town || '').trim().toLowerCase();
  const c = String(county || '').trim().toLowerCase();
  if (t) {
    const exactTown = KENYA_GEO_ANCHORS.find(
      (a) =>
        a.town.toLowerCase() === t &&
        (!c || a.county.toLowerCase() === c)
    );
    if (exactTown) return { lat: exactTown.lat, lng: exactTown.lng };
    const partialTown = KENYA_GEO_ANCHORS.find(
      (a) =>
        (a.town.toLowerCase().includes(t) || t.includes(a.town.toLowerCase().replace(/\s+(cbd|town|city)$/i, ''))) &&
        (!c || a.county.toLowerCase() === c)
    );
    if (partialTown) return { lat: partialTown.lat, lng: partialTown.lng };
  }
  if (c) {
    const countyAnchor = KENYA_GEO_ANCHORS.find((a) => a.county.toLowerCase() === c);
    if (countyAnchor) return { lat: countyAnchor.lat, lng: countyAnchor.lng };
  }
  return null;
}

export function estimateDistanceBetweenLocationsKm(
  locA: { county?: string; town?: string; lat?: number; lng?: number } | null | undefined,
  locB: { county?: string; town?: string; lat?: number; lng?: number } | null | undefined
): number | null {
  if (!locA || !locB) return null;
  const coordsA = resolveKenyaCoords(locA.county, locA.town, locA.lat, locA.lng);
  const coordsB = resolveKenyaCoords(locB.county, locB.town, locB.lat, locB.lng);
  if (!coordsA || !coordsB) return null;
  return Number(haversineKm(coordsA.lat, coordsA.lng, coordsB.lat, coordsB.lng).toFixed(1));
}

