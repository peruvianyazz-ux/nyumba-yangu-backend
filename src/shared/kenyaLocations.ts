export interface ConsumerLocationPreference {
  county: string;
  town: string;
  source?: 'gps' | 'manual' | string;
  updatedAt?: string;
  lat?: number;
  lng?: number;
}

export interface TownOption {
  town: string;
  county: string;
}

export interface KenyaCountySpec {
  code: string;
  name: string;
  lat: number;
  lng: number;
  towns: string[];
}

interface RawCountySeed {
  name: string;
  lat: number;
  lng: number;
  places: string[];
}

const RAW_COUNTY_SEEDS: RawCountySeed[] = [
  {
    name: 'Mombasa',
    lat: -4.0435,
    lng: 39.6682,
    places: [
      'Mombasa Island', 'Nyali', 'Bamburi', 'Likoni', 'Changamwe', 'Kisauni', 'Tudor',
      'Kongowea', 'Shanzu', 'Mtwapa Creek', 'Mikindani', 'Port Reitz', 'Miritini', 'Jomvu',
      'Kwa Hola', 'Mtongwe', 'Old Town', 'Mwembe Tayari', 'Buxton', 'Ganjoni', 'Kizingo',
      'Tononoka', 'Makupa', 'Majengo Mombasa', 'Chaani', 'Magongo', 'Bombolulu', 'Mtopanga',
      'Mishomoroni', 'Kiembeni', 'Utange', 'Mwakirunge', 'Shelly Beach', 'Bofu', 'Timbwani',
      'Shika Adabu', 'Docks', 'Saba Saba', 'Kibokoni', 'Bondeni', 'Sparks',
    ],
  },
  {
    name: 'Kwale',
    lat: -4.1737,
    lng: 39.4606,
    places: [
      'Diani', 'Ukunda', 'Kwale Town', 'Msambweni', 'Lungalunga', 'Kinango', 'Shimoni',
      'Tiwi', 'Kombani', 'Matuga', 'Waa', 'Ngombeni', 'Ramisi', 'Vanga', 'Samburu Kwale',
      'Mackinnon Road', 'Taru', 'Vigurangani', 'Mwavumbo', 'Kasemeni', 'Dzombo', 'Mwereni',
      'Pongwe', 'Kikoneni', 'Kubo South', 'Mkongani', 'Tsimba', 'Golini', 'Bombo', 'Gombato',
      'Bongwe', 'Mwaluphamba', 'Majimboni', 'Shimba Hills',
    ],
  },
  {
    name: 'Kilifi',
    lat: -3.6305,
    lng: 39.8499,
    places: [
      'Kilifi Town', 'Malindi', 'Watamu', 'Mtwapa', 'Mariakani', 'Kaloleni', 'Rabai',
      'Mazeras', 'Kikambala', 'Vipingo', 'Takaungu', 'Gede', 'Marafa', 'Gongoni',
      'Magarini', 'Bamba', 'Ganze', 'Chonyi', 'Kambe Ribe', 'Jibana', 'Matsangoni',
      'Mnarani', 'Sokoni', 'Tezo', 'Kibarani', 'Junju', 'Shimo La Tewa', 'Mambrui',
      'Garashi', 'Adu', 'Sabaki', 'Kakoneni', 'Jaribuni', 'Kayafungo',
    ],
  },
  {
    name: 'Tana River',
    lat: -1.5008,
    lng: 40.0258,
    places: [
      'Hola', 'Garsen', 'Bura Tana', 'Madogo', 'Kipini', 'Tarassa', 'Minjila', 'Witu Gate',
      'Oda', 'Wenje', 'Mnazini', 'Chara', 'Ngao', 'Semikaro', 'Makere', 'chewani',
      'Kinakomba', 'Mikinduni', 'Nanighi', 'Bangale', 'Mororo', 'Sala', 'Hirimani',
      'Chewele', 'Wayu', 'Waldena', 'Assa', 'Kone', 'Idowe', 'Mbalambala South',
    ],
  },
  {
    name: 'Lamu',
    lat: -2.2717,
    lng: 40.902,
    places: [
      'Lamu Old Town', 'Mpeketoni', 'Mokowe', 'Hindi', 'Witu', 'Faza', 'Kiunga',
      'Pate', 'Siyu', 'Kizingitini', 'Matondoni', 'Kipungani', 'Shella', 'Manda',
      'Hongwe', 'Bahari Lamu', 'Koreni', 'Dide Waride', 'Bargoni', 'Milhoi',
      'Pandanguo', 'Katsakakairu', 'Mapenya', 'Majembeni', 'Ndambwe', 'Ndau',
      'Ishakani', 'Basuba', 'Mangai', 'Mararani',
    ],
  },
  {
    name: 'Taita-Taveta',
    lat: -3.396,
    lng: 38.5561,
    places: [
      'Voi', 'Wundanyi', 'Mwatate', 'Taveta', 'Maungu', 'Bura Taita', 'Mgange',
      'Werugha', 'Chawia', 'Mwanda', 'Sagalla', 'Kasigau', 'Rukanga', 'Jipe',
      'Mata', 'Chala', 'Mahoo', 'Bomani', 'Mboghoni', 'Bomeni', 'Kaloleni Voi',
      'Sikujua', 'Mbololo', 'Ngolia', 'Kishushe', 'Ronge', 'Marungu', 'Ndome',
      'Ghazi', 'Mackinnon East', 'Mwaktau', 'Ziwani',
    ],
  },
  {
    name: 'Garissa',
    lat: -0.4532,
    lng: 39.646,
    places: [
      'Garissa Town', 'Dadaab', 'Masalani', 'Bura East', 'Modogashe', 'Balambala',
      'Ijara', 'Hulugho', 'Sangailu', 'Kotile', 'Sankuri', 'Saka', 'Danyere',
      'Jarajara', 'Liboi', 'Kulan', 'Damajale', 'Amuma', 'Welmarer', 'Alinjugur',
      'Benane', 'Goreale', 'Shantabak', 'Nanighi East', 'Iftin', 'Waberi', 'Galbet',
      'Bulla Mpya', 'Bulla Sheikh', 'Korakora',
    ],
  },
  {
    name: 'Wajir',
    lat: 1.7471,
    lng: 40.0573,
    places: [
      'Wajir Town', 'Habaswein', 'Buna', 'Griftu', 'Moyale Road', 'Eldas', 'Tarbaj',
      'Bute', 'Korondile', 'Gurar', 'Batalu', 'Danaba', 'Khorof Harar', 'Kutulo',
      'Diff', 'Sabuli', 'Burder', 'Sarman', 'Mansabubu', 'Hadado', 'Arbajahan',
      'Lagbogol', 'Benane North', 'Wagberi', 'Hodhan', 'Barwaqo', 'Makoror',
      'Lafaley', 'Elben', 'Wajir Bor',
    ],
  },
  {
    name: 'Mandera',
    lat: 3.9366,
    lng: 41.867,
    places: [
      'Mandera Town', 'Elwak', 'Rhamu', 'Takaba', 'Banisa', 'Lafey', 'Kotulo',
      'Fino', 'Arabia', 'Gither', 'Dandu', 'Ashabito', 'Guticha', 'Shimbir Fatuma',
      'Wargadud', 'Elram', 'Khalalio', 'Libehia', 'Neboi', 'Bulla Mpya Mandera',
      'Shafshafey', 'Kiliwehiri', 'Malkamari', 'Olla', 'Choroqo', 'Sala Mandera',
      'Derkhale', 'Warankara', 'Alungo', 'Guba',
    ],
  },
  {
    name: 'Marsabit',
    lat: 2.3284,
    lng: 37.9899,
    places: [
      'Marsabit Town', 'Moyale', 'Laisamis', 'Loiyangalani', 'Sololo', 'North Horr',
      'Maikona', 'Kalacha', 'Kargi', 'Korr', 'Logologo', 'Karare', 'Sagante',
      'Songa', 'Dirib Gombo', 'Uran', 'Butiye', 'Heillu', 'Obbu', 'Golbo',
      'Turbi', 'Bubisa', 'Dukana', 'Illeret', 'Ngurunit', 'Merille', 'South Horr',
      'Gatab', 'Elgade', 'Walda',
    ],
  },
  {
    name: 'Isiolo',
    lat: 0.3546,
    lng: 37.5822,
    places: [
      'Isiolo Town', 'Garbatulla', 'Merti', 'Kinna', 'Modogashe West', 'Oldonyiro',
      'Archers Post', 'Kula Mawe', 'Ngaremara', 'Burat', 'Wabera', 'Bulla Pesa',
      'Kiwanjani', 'Sericho', 'Bisan Biliqo', 'Malkadaka', 'Kom', 'Kipsing',
      'Leparua', 'Chari', 'Cherab', 'Korbesa', 'Duse', 'Rapsu', 'Gafarsa',
      'Eskot', 'Kambi Odha', 'Tulluroba', 'Kambi Garba', 'Maili Saba Isiolo',
    ],
  },
  {
    name: 'Meru',
    lat: 0.047,
    lng: 37.6498,
    places: [
      'Meru Town', 'Nkubu', 'Maua', 'Timau', 'Laare', 'Mitunguu', 'Mikinduri',
      'Kianjai', 'Kanyakine', 'Igoji', 'Miathene', 'Kangeta', 'Mutuati', 'Kaelo',
      'Makutano Meru', 'Gakoromone', 'Kiirua', 'Ruiri', 'Kibirichia', 'Subuiga',
      'Ntugi', 'Githongo', 'Muthara', 'Karama', 'Kunati', 'Uringu', 'Athiru',
      'Njia', 'Akithi', 'Mariene', 'Kaaga', 'Kinoru', 'Nchiru',
    ],
  },
  {
    name: 'Tharaka-Nithi',
    lat: -0.3335,
    lng: 37.65,
    places: [
      'Chuka', 'Kathwana', 'Chogoria', 'Marimanti', 'Mitheru', 'Gatunga', 'Mukothima',
      'Magutuni', 'Kibugua', 'Kaanwa', 'Ikuu', 'Mwonge', 'Karingani', 'Ndagoni',
      'Kieganguru', 'Magumoni', 'Itugururu', 'Igambangombe', 'Kajuki', 'Kamaindi',
      'Nkondi', 'Chiakariga', 'Turima', 'Tunyai', 'Kanyuru', 'Ntugi South', 'Kiini',
      'Muthambi', 'Mutindwa', 'Kithangani',
    ],
  },
  {
    name: 'Embu',
    lat: -0.5389,
    lng: 37.4583,
    places: [
      'Embu Town', 'Runyenjes', 'Siakago', 'Kiritiri', 'Manyatta', 'Kianjokoma',
      'Kigumo Embu', 'Ishiara', 'Karurumo', 'Gachoka', 'Makima', 'Mbeere', 'Kiambere',
      'Kithimu', 'Nembure', 'Gakwegori', 'Kamiu', 'Dallas Embu', 'Majimbo', 'Blue Valley',
      'Kangaru', 'Ugweri', 'Kanthungu', 'Mukuuri', 'Evurore', 'Kamarandi', 'Mavuria',
      'Nthawa', 'Gachuriri', 'Kathanjuri',
    ],
  },
  {
    name: 'Kitui',
    lat: -1.367,
    lng: 38.0106,
    places: [
      'Kitui Town', 'Mwingi', 'Mutomo', 'Kyuso', 'Migwani', 'Kabati Kitui', 'Kwa Vonza',
      'Zombe', 'Ikutha', 'Kisasi', 'Matinyani', 'Tseikuru', 'Nguni', 'Waita',
      'Mui', 'Nuu', 'Mutha', 'Voo', 'Ikanga', 'Athi', 'Kanziko', 'Tulia',
      'Katulani', 'Chuluni', 'Kalundu', 'Kyangwithya', 'Mulango', 'Miambani', 'Endau',
      'Nzeluni', 'Nguutani', 'Thaana Nzau',
    ],
  },
  {
    name: 'Machakos',
    lat: -1.5177,
    lng: 37.2634,
    places: [
      'Machakos Town', 'Mlolongo', 'Syokimau', 'Athi River', 'Kangundo', 'Tala',
      'Matuu', 'Masii', 'Kathiani', 'Mwala', 'Mitaboni', 'Joska', 'Kamulu Edge',
      'Koma', 'Katoloni', 'Masinga', 'Kithimani', 'Kivaa', 'Ekalakala', 'Muthetheni',
      'Wamunyu', 'Kibauni', 'Ndithini', 'Kalama', 'Mua Hills', 'Kinanie', 'Lukenya',
      'Daystar', 'Katangi', 'Kyumbi', 'Makutano Maanzoni', 'Matetani', 'Kakuyuni',
    ],
  },
  {
    name: 'Makueni',
    lat: -1.7808,
    lng: 37.6288,
    places: [
      'Wote', 'Makindu', 'Emali', 'Sultan Hamud', 'Kibwezi', 'Mtito Andei', 'Mbooni',
      'Tawa', 'Nunguni', 'Kilungu', 'Salama Makueni', 'Kathonzweni', 'Kalawa', 'Kikima',
      'Kasikeu', 'Mukaa', 'Kaiti', 'Kee', 'Kilome', 'Kola', 'Kathonzweni Market',
      'Kambu', 'Masongaleni', 'Nguu', 'Thange', 'Ivingoni', 'Mbitini', 'Matiliku',
      'Nduluku', 'Kako', 'Kisau', 'Kalamba',
    ],
  },
  {
    name: 'Nyandarua',
    lat: -0.2709,
    lng: 36.3792,
    places: [
      'Ol Kalou', 'Nyahururu Annex', 'Engineer', 'Njabini', 'Mairo Inya', 'Ndaragwa',
      'Ol Joro Orok', 'Kipipiri', 'Miharati', 'Geta', 'Magumu', 'Kinangop', 'North Kinangop',
      'Murungaru', 'Githioro', 'Kaimbaga', 'Mirangine', 'Tumaini', 'Dundori West',
      'Shamenei', 'Kiriita', 'Leshau', 'Pondo', 'Charagita', 'Karau', 'Kanjuiri',
      'Gathanji', 'Gatimu', 'Weru', 'Wanjohi',
    ],
  },
  {
    name: 'Nyeri',
    lat: -0.4197,
    lng: 36.9553,
    places: [
      'Nyeri Town', 'DeKUT / Bomas', 'Karatina', 'Othaya', 'Mweiga', 'Naro Moru',
      'Chaka', 'Mukurweini', 'Endarasha', 'Kiawara', 'Skuta', 'Ruringu', 'Kamakwa',
      'Kingongo', 'Mathari', 'Kimathi Estate', 'Giakanja', 'Tetū', 'Wamagana',
      'Kangubiri', 'Ihuru', 'Kagumo', 'Gakindu', 'Mukurweini Central', 'Gatarakwa',
      'Mugunda', 'Kieni', 'Kiamariga', 'Kagere', 'Kirichu', 'Chinga', 'Iria-ini',
    ],
  },
  {
    name: 'Kirinyaga',
    lat: -0.4989,
    lng: 37.2803,
    places: [
      'Kerugoya', 'Kutus', 'Sagana', 'Wanguru', 'Mwea', 'Kagio', 'Baricho',
      'Kianyaga', 'Kimbimbi', 'Ngurubani', 'Makutano Kirinyaga', 'Kiamutugu',
      'Kangaita', 'Gathambi', 'Kabare', 'Mutira', 'Inoi', 'Kiine', 'Kariti',
      'Murinduko', 'Nyangati', 'Tebere', 'Wamumu', 'Thiba', 'Kagumo Kirinyaga',
      'Kibingoti', 'Kiandai', 'Kii', 'Gakonya', 'Ngariama',
    ],
  },
  {
    name: "Murang'a",
    lat: -0.7167,
    lng: 37.15,
    places: [
      "Murang'a Town", 'Kenol', 'Makuyu', 'Maragua', 'Kangema', 'Kandara', 'Kigumo',
      'Kiria-ini', 'Kangari', 'Sabasaba', 'Kabati', 'Kahuro', 'Kiharu', 'Kambiti',
      'Ithanga', 'Kakuzi', 'Gatanga', 'Kirwara', 'Kariara', 'Gacharage', 'Muthithi',
      'Kinyona', 'Kamacharia', 'Rwathia', 'Mugoiri', 'Mukurwe', 'Gakira', 'Kagundu-ini',
      'Nginda', 'Wempa', 'Township Muranga',
    ],
  },
  {
    name: 'Kiambu',
    lat: -1.1714,
    lng: 36.8356,
    places: [
      'Thika', 'Ruaka', 'Juja', 'Ruiru', 'Kiambu Town', 'Kikuyu', 'Limuru', 'Githurai',
      'Kahawa Sukari', 'Kahawa Wendani', 'Kinoo', 'Uthiru', 'Wangige', 'Kabete',
      'Banana Hill', 'Karuri', 'Ndenderu', 'Tigoni', 'Kamakis', 'Membley', 'Tatu City',
      'Muguga', 'Kihara', 'Kirigiti', 'Ndumberi', 'Riabai', 'Kamburu', 'Githunguri',
      'Ikinu', 'Ngewa', 'Gatundu', 'Juja Farm', 'Makongeni Thika', 'Section 9',
      'Ngoingwa', 'Landless', 'Kimbo', 'Toll', 'Witeithie', 'Mang’u', 'Lari', 'Uplands',
    ],
  },
  {
    name: 'Turkana',
    lat: 3.1167,
    lng: 35.6,
    places: [
      'Lodwar', 'Kakuma', 'Lokichogio', 'Lokichar', 'Kalokol', 'Lokori', 'Kibish',
      'Kaaling', 'Lokitaung', 'Katilu', 'Turkwel', 'Kainuk', 'Lomelo', 'Kapedo North',
      'Kerio Valley North', 'Eliye Springs', 'Kanamkemer', 'Kawalathe', 'Nakwamekwi',
      'Napeikar', 'Letia', 'Songot', 'Lopur', 'Nadapal', 'Nanam', 'Lobei', 'Lobokat',
      'Kaputir', 'Nakwamoru', 'Lorugum',
    ],
  },
  {
    name: 'West Pokot',
    lat: 1.2389,
    lng: 35.1119,
    places: [
      'Kapenguria', 'Makutano West Pokot', 'Chepareria', 'Sigor', 'Ortum', 'Kacheliba',
      'Alale', 'Kasei', 'Konyao', 'Kabichbich', 'Lelan', 'Tamkal', 'Sina', 'Lomut',
      'Sekerr', 'Weiwei', 'Marich Pass', 'Turkwel Gorge', 'Sook', 'Endugh', 'Riwo',
      'Mnagei', 'Kapkoris', 'Kishaunet', 'Keringet Pokot', 'Siyoi', 'Talau', 'Kodich',
      'Kiwawa', 'Masol',
    ],
  },
  {
    name: 'Samburu',
    lat: 1.1,
    lng: 36.7,
    places: [
      'Maralal', 'Baragoi', 'Wamba', 'Archers Post North', 'Kisima', 'Suguta Marmar',
      'Loosuk', 'Poro', 'Baawa', 'Opiroi', 'Ndoto', 'South Horr Edge', 'Elbarta',
      'Nachola', 'Nyiro', 'Waso', 'Lodokejek', 'Angata Nanyukie', 'Kirimon', 'Lpartuk',
      'Tuum', 'Lesirikan', 'Lolkuniyiani', 'Ngilai', 'Serolipi', 'Mathews Range',
      'Sereolipi', 'Kaule', 'Lorok', 'Mbaringon',
    ],
  },
  {
    name: 'Trans-Nzoia',
    lat: 1.0157,
    lng: 35.0062,
    places: [
      'Kitale', 'Kiminini', 'Endebess', 'Kwanza', 'Saboti', 'Cherangany', 'Sibanga',
      'Maili Saba Kitale', 'Kipsongo', 'Matisi', 'Tuwani', 'Milimani Kitale', 'Kapkoi',
      'Chepchoina', 'Matumbei', 'Keiyo', 'Bidii', 'Hospital Ward', 'Motosiet', 'Sitatunga',
      'Makutano Kitale', 'Kachibora', 'Kapsara', 'Suwerwa', 'Sinyerere', 'Machewa',
      'Gitwamba', 'Sikhendu', 'Waitaluk', 'Nabiswa', 'Sirende',
    ],
  },
  {
    name: 'Uasin Gishu',
    lat: 0.5143,
    lng: 35.2698,
    places: [
      'Eldoret', 'Langas', 'Huruma Eldoret', 'Kapsoya', 'Elgon View', 'Pioneer',
      'Annex', 'Kimumu', 'Maili Nne', 'Ziwa', 'Soy', 'Turbo', 'Moiben', 'Burnt Forest',
      'Cheptiret', 'Kesses', 'Moi University', 'Kipkaren', 'Kamukunji Eldoret', 'Munyaka',
      'Action', 'Kapseret', 'Ngeria', 'Megun', 'Simat', 'Tarakwa', 'Ainabkoi',
      'Olare', 'Kaptagat', 'Sergoit', 'Karuna', 'Tembelio', 'Kuinet', 'Kiplombe',
    ],
  },
  {
    name: 'Elgeyo-Marakwet',
    lat: 0.6708,
    lng: 35.5082,
    places: [
      'Iten', 'Kapsowar', 'Chepkorio', 'Tambach', 'Chesoi', 'Tot', 'Kaptarakwa',
      'Nyaru', 'Flax', 'Kamwosor', 'bugar', 'Kamariny', 'Arror', 'Embobut', 'Kapyego',
      'Endo', 'Sambirir', 'Lelan Marakwet', 'Sengwer', 'Cherangany East', 'Moiben Kuserwo',
      'Kapchemutwa', 'Kiptuilong', 'Emsea', 'Kabiemit', 'Metkei', 'Soy North', 'Soy South',
      'Chebiemit', 'Chesongoch',
    ],
  },
  {
    name: 'Nandi',
    lat: 0.2016,
    lng: 35.105,
    places: [
      'Kapsabet', 'Nandi Hills', 'Mosoriot', 'Kobujoi', 'Kaiboi', 'Kabiyet', 'Kilibwoni',
      'Chepterit', 'Baraton', 'Namgoi', 'Kapsisiywa', 'Lelmokwo', 'Kaptumo', 'Kemeloi',
      'Maraba', 'Songhor East', 'Tindiret', 'Kapsimotwo', 'Lessos', 'Ollessos',
      'Kipchabo', 'Kapkangani', 'Chemundu', 'Kosirai', 'Mutwot', 'Ndalat', 'Kipkaren Salient',
      'Sangalo', 'Chepkumia', 'Terik', 'Serem',
    ],
  },
  {
    name: 'Baringo',
    lat: 0.4919,
    lng: 35.743,
    places: [
      'Kabarnet', 'Eldama Ravine', 'Marigat', 'Mogotio', 'Kabartonjo', 'Chemolingot',
      'Tenges', 'Sacho', 'Mochongoi', 'Tangulbei', 'Nginyang', 'Kampi ya Samaki',
      'Emining', 'Torongo', 'Mumberes', 'Maji Mazuri', 'Equitor', 'Kisanana',
      'Bartabwa', 'Barwessa', 'Kipsaraman', 'Saimo', 'Kabimoi', 'Kabarnet Soi',
      'Lembus', 'Ravine', 'Koibatek', 'Loyamorok', 'Silale', 'Ribkwo',
    ],
  },
  {
    name: 'Laikipia',
    lat: 0.0167,
    lng: 37.0667,
    places: [
      'Nanyuki', 'Nyahururu', 'Rumuruti', 'Doldol', 'Kinamba', 'Sipili', 'Ol Moran',
      'Wiyumiririe', 'Lamuria', 'Matanya', 'Majengo Nanyuki', 'Thingithu', 'Likii',
      'Nturukuma', 'Umande', 'Segera', 'Sosian', 'Mukogodo', 'Il Polei', 'Kimugandura',
      'Igwamiti', 'Salama Laikipia', 'Marmanet', 'Githiga', 'Karaba Laikipia',
      'Mwenje', 'Ngobit', 'Tigithi', 'Solio', 'Kalalu',
    ],
  },
  {
    name: 'Nakuru',
    lat: -0.3031,
    lng: 36.08,
    places: [
      'Nakuru City', 'Naivasha', 'Gilgil', 'Molo', 'Njoro', 'Mai Mahiu', 'Subukia',
      'Bahati', 'Salgaa', 'Rongai', 'Elburgon', 'Keringet', 'Mau Narok', 'Egerton',
      'Milimani Nakuru', 'Section 58', 'London Nakuru', 'Kaptembwa', 'Kivumbini',
      'Free Area', 'Lanet', 'Pipeline Nakuru', 'Barnabas', 'Whitehouse', 'Kabarak',
      'Menengai', 'Solai', 'Dundori', 'Karagita', 'Kayole Naivasha', 'Flyover',
      'Kikopey', 'Elementaita', 'Olenguruone', 'Kuresoi', 'Kamara', 'Turi',
    ],
  },
  {
    name: 'Narok',
    lat: -1.0833,
    lng: 35.8667,
    places: [
      'Narok Town', 'Kilgoris', 'Suswa', 'Ntulele', 'Duka Moja', 'Ololulung’a', 'Mulot',
      'Sogoo', 'Sekenani', 'Talek', 'Aitong', 'Lemek', 'Emarti', 'Lolgorian',
      'Angata Barikoi', 'Keyian', 'Shartuka', 'Enabelbel', 'Eor Ekule', 'Nairagie Enkare',
      'Maji Moto', 'Narosura', 'Loita', 'Ilmotiook', 'Melelo', 'Olkurto', 'Nkareta',
      'Olorropil', 'Sagamian', 'Tendwet',
    ],
  },
  {
    name: 'Kajiado',
    lat: -1.8524,
    lng: 36.7768,
    places: [
      'Kitengela', 'Ongata Rongai', 'Ngong', 'Kiserian', 'Kajiado Town', 'Namanga',
      'Loitokitok', 'Isinya', 'Bissil', 'Mashuru', 'Magadi', 'Emali South', 'Kimana',
      'Illasit', 'Rombo', 'Matasia', 'Oloolua', 'Bulbul', 'Olekasasi', 'Nkoroi',
      'Tuala', 'Birika', 'Ilbisil', 'Maili Tisa', 'Enkaroni', 'Oloosirkon', 'Sholinke',
      'Kumpa', 'Sultan Hamud West', 'Ewuaso Kedong', 'Keekonyokie', 'Milimani Kitengela',
    ],
  },
  {
    name: 'Kericho',
    lat: -0.3677,
    lng: 35.2831,
    places: [
      'Kericho Town', 'Litein', 'Londiani', 'Kipkelion', 'Sosiot', 'Kapsuser', 'Brooke',
      'Kapsoit', 'Ainabkoi West', 'Fort Ternan', 'Kedowa', 'Chepseon', 'Roret',
      'Cheborge', 'Kapkatet', 'Kabianga', 'Belgut', 'Waldai', 'Kapsaos', 'Ainamoi',
      'Kipchimchim', 'Nyagacho', 'Kapkugerwet', 'Sigowet', 'Soin', 'Soliat',
      'Kamasian', 'Chilchila', 'Kunyak', 'Tendeno',
    ],
  },
  {
    name: 'Bomet',
    lat: -0.7813,
    lng: 35.3416,
    places: [
      'Bomet Town', 'Sotik', 'Longisa', 'Mulot West', 'Silibwet', 'Chebunyo', 'Kapkwen',
      'Mogogosiek', 'Ndany', 'Koiwa', 'Boito', 'Chemaner', 'Kembu', 'Merigi',
      'Nyangores', 'Sigor Bomet', 'Kipreres', 'Siongiroi', 'Chepalungu', 'Makimeny',
      'Kipsonoi', 'Kapletundo', 'Rongena', 'Ndanai', 'Abosi', 'Mutarakwa', 'Embomos',
      'Kimulot', 'Kongasis', 'Singorwet',
    ],
  },
  {
    name: 'Kakamega',
    lat: 0.2827,
    lng: 34.7519,
    places: [
      'Kakamega', 'Mumias', 'Butere', 'Malava', 'Lugari', 'Lumakanda', 'Matunda',
      'Shianda', 'Shinyalu', 'Khayega', 'Khwisero', 'Navakholo', 'Matete', 'Kabras',
      'Ekero', 'Lubao', 'Lurambi', 'Mahiakalo', 'Milimani Kakamega', 'Amalemba',
      'Shikoti', 'Bukura', 'Sabatia Kakamega', 'Koyonzo', 'Mayoni', 'Etenje',
      'Musanda', 'Isukha', 'Murhanda', 'Mautuma', 'Chekalini', 'Kongoni',
    ],
  },
  {
    name: 'Vihiga',
    lat: 0.0833,
    lng: 34.7167,
    places: [
      'Mbale', 'Luanda', 'Chavakali', 'Majengo Vihiga', 'Mudete', 'Serem West',
      'Kaimosi', 'Shamakhokho', 'Maseno East', 'Emuhaya', 'Esibuye', 'Esirulo',
      'Sabatia Vihiga', 'Wodanga', 'Chango', 'Vihiga Town', 'Mungoma', 'Lugaga',
      'Wamuluma', 'Lyaduywa', 'Izava', 'North Maragoli', 'Busali', 'Tambua',
      'Jepkoyai', 'Banjo', 'Muhudu', 'Gisambai', 'Shiru', 'Hamisi',
    ],
  },
  {
    name: 'Bungoma',
    lat: 0.5635,
    lng: 34.5606,
    places: [
      'Bungoma Town', 'Webuye', 'Kimilili', 'Chwele', 'Malakisi', 'Kamukuywa',
      'Kapsokwony', 'Sirisia', 'Naitiri', 'Tongaren', 'Bokoli', 'Misikhu', 'Kanduyi',
      'Sangalo Bungoma', 'Mayanja', 'Musikoma', 'Khalaba', 'Tuuti', 'Marakaru',
      'Matulo', 'Mihuu', 'Ndivisi', 'Mbakalo', 'Ndalu', 'Milima', 'Soysambu Bungoma',
      'Cheptais', 'Kaptama', 'Elgon', 'Chepyuk', 'Lwakhakha', 'Lwandanyi',
    ],
  },
  {
    name: 'Busia',
    lat: 0.4608,
    lng: 34.1115,
    places: [
      'Busia Town', 'Malaba', 'Port Victoria', 'Nambale', 'Bumala', 'Funyula',
      'Sio Port', 'Amagoro', 'Adungosi', 'Angurai', 'Matayos', 'Mundika', 'Korinda',
      'Burumba', 'Mayenje', 'Marachi', 'Bukhayo', 'Elugulu', 'Agenga', 'Nangina',
      'Namboboto', 'Bujwanga', 'Mukhobola', 'Bunyala', 'Ruambwa', 'Budalangi',
      'Kocholia', 'Moding', 'Kimaeti West', 'Bulemia',
    ],
  },
  {
    name: 'Siaya',
    lat: 0.0612,
    lng: 34.2881,
    places: [
      'Siaya Town', 'Bondo', 'Ugunja', 'Usenge', 'Yala', 'Ukwala', 'Sega', 'Ngiya',
      'Akala', 'Asembo Bay', 'Aram', 'Ndori', 'Ramba', 'Kombewa West', 'Madiany',
      'Nyangoma', 'Usigu', 'Wagai', 'Marenyo', 'Nyandiwa', 'Sidindi', 'Ambira',
      'Sigomre', 'Bar Ober', 'Boro', 'Alego', 'Karemo', 'Nyangweso', 'Uyawi',
      'Maranda', 'Uranga',
    ],
  },
  {
    name: 'Kisumu',
    lat: -0.0917,
    lng: 34.768,
    places: [
      'Kisumu City', 'Kondele', 'Mamboleo', 'Milimani Kisumu', 'Nyalenda', 'Manyatta Kisumu',
      'Ahero', 'Maseno', 'Muhoroni', 'Chemelil', 'Katito', 'Pap Onditi', 'Sondu',
      'Kombewa', 'Holo', 'Kisian', 'Riat Hills', 'Dunga', 'Obunga', 'Migosi',
      'Lolwe', 'Polyview', 'Nyahera', 'Awasi', 'Koru', 'Miwani', 'Kibigori',
      'Kobura', 'Ombeyi', 'Nyakach', 'Seme', 'kajulu',
    ],
  },
  {
    name: 'Homa Bay',
    lat: -0.5273,
    lng: 34.4571,
    places: [
      'Homa Bay Town', 'Mbita', 'Oyugis', 'Kendu Bay', 'Ndhiwa', 'Rodi Kopany',
      'Sindo', 'Mfangano', 'Rusinga', 'Karachuonyo', 'Kosele', 'Kadongo', 'Pala',
      'Kadel', 'Rangwe', 'Gem', 'Kochia', 'Arujo', 'Shauri Yako', 'Sofia',
      'Makongeni Homa Bay', 'Mirogi', 'Magina', 'Kanyamwa', 'Gwassi', 'Kaksingri',
      'Nyandiwa Homa', 'Homa Hills', 'Kibiri', 'Wangchieng',
    ],
  },
  {
    name: 'Migori',
    lat: -1.0634,
    lng: 34.4731,
    places: [
      'Migori Town', 'Kehancha', 'Awendo', 'Rongo', 'Isebania', 'Suna', 'Uriri',
      'Muhuru Bay', 'Macalder', 'Karungu', 'Ntimaru', 'Mabera', 'Taranganya',
      'Kegonga', 'Kakrao', 'Oruba', 'Ragana', 'Wasweta', 'God Jope', 'Kwa',
      'Kanyamkago', 'North Kamagambo', 'South Kamagambo', 'Ranen', 'Sare',
      'Got Kachola', 'Kaler', 'Nyatike', 'Kadem', 'Kachieng',
    ],
  },
  {
    name: 'Kisii',
    lat: -0.6817,
    lng: 34.7667,
    places: [
      'Kisii Town', 'Ogembo', 'Suneka', 'Keroka', 'Nyamache', 'Kenyenya', 'Tabaka',
      'Marani', 'Mosocho', 'Keumbu', 'Masimba', 'Igare', 'Itumbe', 'Nyakoe',
      'Jogoo', 'Daraja Mbili', 'Mwembe Kisii', 'Nyanchwa', 'Milimani Kisii', 'Kitutu',
      'Bomorenda', 'Bogiakumu', 'Riana', 'Nyatieko', 'Sensi', 'Kegati', 'Bobasi',
      'Sameta', 'Moticho', 'Gesusu', 'Ramasha', 'Ichuni',
    ],
  },
  {
    name: 'Nyamira',
    lat: -0.5633,
    lng: 34.9358,
    places: [
      'Nyamira Town', 'Keroka North', 'Nyamaiya', 'Ikonge', 'Ekerenyo', 'Kebirigo',
      'Ting’a', 'Manga', 'Rigoma', 'Magombo', 'Gachuba', 'Kemera', 'Esise',
      'Bonyamatuta', 'Bosamaro', 'Nyamusi', 'Itibo', 'Obwari', 'Magwagwa', 'Nyansiongo',
      'Gesima', 'Mekenene', 'Kiabonyoru', 'Bogichora', 'Tombe', 'Miriri', 'Bokeira',
      'Bomwagamo', 'Nyangoge', 'Kijauri',
    ],
  },
  {
    name: 'Nairobi',
    lat: -1.2921,
    lng: 36.8219,
    places: [
      'Nairobi CBD', 'Westlands', 'Kilimani', 'Lavington', 'Karen', 'Langata',
      'Kasarani', 'Ruaraka', 'Roysambu', 'Embakasi', 'Donholm', 'Buruburu', 'Umoja',
      'Eastleigh', 'South B', 'South C', 'Kileleshwa', 'Parklands', 'Pangani', 'Ngara',
      'Upper Hill', 'Hurlingham', 'Yaya', 'Adams Arcade', 'Kawangware', 'Dagoretti',
      'Kinoo Edge', 'Uthiru Edge', 'Kangemi', 'Mountain View', 'Gigiri', 'Runda',
      'Muthaiga', 'Rosslyn', 'Kitisuru', 'Spring Valley', 'Kyuna', 'Loresho',
      'Kahawa West', 'Zimmerman', 'Githurai 44', 'Githurai 45', 'Mirema', 'Kariobangi',
      'Dandora', 'Kayole', 'Komarock', 'Utawala', 'Ruai', 'Njiru', 'Pipeline',
      'Fedha', 'Tassia', 'Imara Daima', 'Southlands', 'Nairobi West', 'Madaraka',
      'Makadara', 'Jogoo Road', 'Gikomba', 'Kamukunji', 'Kibera', 'Kawangware North',
      'Riruta', 'Satellite', 'Waithaka', 'Kenyatta Market', 'Mlolongo Gate',
    ],
  },
];

const PLACE_COORDS: Record<string, { county: string; lat: number; lng: number }> = {
  ruaka: { county: 'Kiambu', lat: -1.204, lng: 36.779 },
  juja: { county: 'Kiambu', lat: -1.1026, lng: 37.0144 },
  thika: { county: 'Kiambu', lat: -1.0332, lng: 37.0693 },
  ruiru: { county: 'Kiambu', lat: -1.1459, lng: 36.9611 },
  kikuyu: { county: 'Kiambu', lat: -1.2464, lng: 36.6629 },
  limuru: { county: 'Kiambu', lat: -1.1069, lng: 36.642 },
  'nairobi cbd': { county: 'Nairobi', lat: -1.2864, lng: 36.8172 },
  westlands: { county: 'Nairobi', lat: -1.2675, lng: 36.811 },
  kilimani: { county: 'Nairobi', lat: -1.2906, lng: 36.7836 },
  lavington: { county: 'Nairobi', lat: -1.2797, lng: 36.7717 },
  karen: { county: 'Nairobi', lat: -1.3189, lng: 36.7069 },
  kasarani: { county: 'Nairobi', lat: -1.221, lng: 36.8968 },
  ruaraka: { county: 'Nairobi', lat: -1.2478, lng: 36.8794 },
  diani: { county: 'Kwale', lat: -4.2798, lng: 39.5947 },
  'mombasa island': { county: 'Mombasa', lat: -4.05, lng: 39.6667 },
  'nakuru city': { county: 'Nakuru', lat: -0.3031, lng: 36.08 },
  naivasha: { county: 'Nakuru', lat: -0.7172, lng: 36.431 },
  'kisumu city': { county: 'Kisumu', lat: -0.0917, lng: 34.768 },
  eldoret: { county: 'Uasin Gishu', lat: 0.5143, lng: 35.2698 },
  kitale: { county: 'Trans-Nzoia', lat: 1.0157, lng: 35.0062 },
  kakamega: { county: 'Kakamega', lat: 0.2827, lng: 34.7519 },
  lodwar: { county: 'Turkana', lat: 3.1167, lng: 35.6 },
  'dekut / bomas': { county: 'Nyeri', lat: -0.3979, lng: 36.9609 },
  kitengela: { county: 'Kajiado', lat: -1.4748, lng: 36.9597 },
  'ongata rongai': { county: 'Kajiado', lat: -1.3958, lng: 36.7438 },
};

const LOCALITY_MODIFIERS = [
  'Central',
  'Market',
  'North',
  'South',
  'East',
  'West',
  'Junction',
  'Centre',
  'Estate',
  'Stage',
  'Hills',
  'Bridge',
];

function expandCountyTowns(seed: RawCountySeed): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    unique.push(clean);
  };

  for (const place of seed.places) {
    push(place);
  }

  let modIdx = 0;
  while (unique.length < 105 && modIdx < LOCALITY_MODIFIERS.length) {
    const suffix = LOCALITY_MODIFIERS[modIdx++];
    for (const place of seed.places) {
      if (unique.length >= 105) break;
      push(`${place} ${suffix}`);
    }
  }

  return unique;
}

export const KENYA_COUNTIES: readonly KenyaCountySpec[] = RAW_COUNTY_SEEDS.map((seed, idx) => ({
  code: String(idx + 1).padStart(3, '0'),
  name: seed.name,
  lat: seed.lat,
  lng: seed.lng,
  towns: expandCountyTowns(seed),
}));

export const ALL_KENYA_TOWNS: readonly TownOption[] = KENYA_COUNTIES.flatMap((c) =>
  c.towns.map((town) => ({ town, county: c.name }))
);

function normalizeCountyKey(name?: string | null): string {
  const raw = String(name || '').trim().toLowerCase();
  if (!raw) return '';
  return raw.replace(/[\s_-]+/g, ' ').replace(/^trans nzoia$/, 'trans-nzoia');
}

function findCountySpec(county?: string | null): KenyaCountySpec | undefined {
  const key = normalizeCountyKey(county);
  if (!key) return undefined;
  return KENYA_COUNTIES.find(
    (c) => normalizeCountyKey(c.name) === key || c.name.toLowerCase() === key
  );
}

export function isValidKenyanCounty(county?: string | null): boolean {
  return Boolean(findCountySpec(county));
}

export function townsForCounty(county?: string | null): string[] {
  const found = findCountySpec(county);
  return found ? [...found.towns] : [];
}

export function searchKenyaTowns(
  query: string,
  county?: string,
  limit = 100
): TownOption[] {
  const max = Math.max(1, Math.min(500, Math.trunc(Number(limit) || 100)));
  const cleanQuery = String(query || '').trim().toLowerCase();
  const targetCounty = county ? findCountySpec(county) : undefined;
  const pool: TownOption[] = targetCounty
    ? targetCounty.towns.map((town) => ({ town, county: targetCounty.name }))
    : [...ALL_KENYA_TOWNS];

  if (!cleanQuery) {
    return pool.slice(0, max);
  }

  const exact: TownOption[] = [];
  const prefix: TownOption[] = [];
  const contains: TownOption[] = [];
  const countyMatches: TownOption[] = [];

  for (const opt of pool) {
    const tLow = opt.town.toLowerCase();
    const cLow = opt.county.toLowerCase();
    if (tLow === cleanQuery) {
      exact.push(opt);
    } else if (tLow.startsWith(cleanQuery)) {
      prefix.push(opt);
    } else if (tLow.includes(cleanQuery)) {
      contains.push(opt);
    } else if (cLow.includes(cleanQuery)) {
      countyMatches.push(opt);
    }
  }

  return [...exact, ...prefix, ...contains, ...countyMatches].slice(0, max);
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export function findNearestKenyanLocation(
  lat: number,
  lng: number
): { county: string; town: string; lat: number; lng: number; distanceKm: number } {
  let best: { county: string; town: string; lat: number; lng: number; distanceKm: number } = {
    county: 'Nairobi',
    town: 'Nairobi CBD',
    lat: -1.2864,
    lng: 36.8172,
    distanceKm: Number.POSITIVE_INFINITY,
  };

  for (const [key, pt] of Object.entries(PLACE_COORDS)) {
    const dist = haversineKm(lat, lng, pt.lat, pt.lng);
    if (dist < best.distanceKm) {
      const countySpec = findCountySpec(pt.county);
      const matchedTown =
        countySpec?.towns.find((t) => t.toLowerCase() === key) || countySpec?.towns[0] || key;
      best = {
        county: pt.county,
        town: matchedTown,
        lat: pt.lat,
        lng: pt.lng,
        distanceKm: dist,
      };
    }
  }

  for (const c of KENYA_COUNTIES) {
    const dist = haversineKm(lat, lng, c.lat, c.lng);
    if (dist < best.distanceKm) {
      best = {
        county: c.name,
        town: c.towns[0] || c.name,
        lat: c.lat,
        lng: c.lng,
        distanceKm: dist,
      };
    }
  }

  return best;
}

interface CapacitorGeolocationPermissionStatus {
  location?: string;
  coarseLocation?: string;
}

interface CapacitorGeolocationPlugin {
  checkPermissions?: () => Promise<CapacitorGeolocationPermissionStatus>;
  requestPermissions?: () => Promise<CapacitorGeolocationPermissionStatus>;
  getCurrentPosition?: (options?: {
    enableHighAccuracy?: boolean;
    timeout?: number;
    maximumAge?: number;
  }) => Promise<{ coords?: { latitude?: number; longitude?: number } }>;
}

interface CapacitorRuntimeGlobal {
  isNativePlatform?: () => boolean;
  Plugins?: {
    Geolocation?: CapacitorGeolocationPlugin;
  };
}

function getCapacitorGeolocation(): CapacitorGeolocationPlugin | null {
  const g = globalThis as { Capacitor?: CapacitorRuntimeGlobal };
  const w =
    typeof window !== 'undefined'
      ? (window as unknown as { Capacitor?: CapacitorRuntimeGlobal })
      : undefined;
  const cap = g.Capacitor || w?.Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  const plugin = cap.Plugins?.Geolocation;
  return plugin && typeof plugin.getCurrentPosition === 'function' ? plugin : null;
}

export async function detectBrowserKenyanLocation(): Promise<{
  county: string;
  town: string;
  lat: number;
  lng: number;
  source: 'gps';
}> {
  const nativeGeo = getCapacitorGeolocation();
  if (nativeGeo?.getCurrentPosition) {
    if (typeof nativeGeo.checkPermissions === 'function') {
      const status = await nativeGeo.checkPermissions();
      const granted = status?.location === 'granted' || status?.coarseLocation === 'granted';
      if (!granted && typeof nativeGeo.requestPermissions === 'function') {
        const req = await nativeGeo.requestPermissions();
        const reqGranted = req?.location === 'granted' || req?.coarseLocation === 'granted';
        if (!reqGranted) {
          throw new Error('Location permission denied.');
        }
      } else if (!granted) {
        throw new Error('Location permission denied.');
      }
    } else if (typeof nativeGeo.requestPermissions === 'function') {
      const req = await nativeGeo.requestPermissions();
      const reqGranted = req?.location === 'granted' || req?.coarseLocation === 'granted';
      if (!reqGranted) {
        throw new Error('Location permission denied.');
      }
    }

    const pos = await nativeGeo.getCurrentPosition({
      enableHighAccuracy: false,
      timeout: 8000,
      maximumAge: 60000,
    });
    const lat = pos?.coords?.latitude;
    const lng = pos?.coords?.longitude;
    if (
      typeof lat !== 'number' ||
      !Number.isFinite(lat) ||
      typeof lng !== 'number' ||
      !Number.isFinite(lng)
    ) {
      throw new Error('Unable to detect device location.');
    }
    const nearest = findNearestKenyanLocation(lat, lng);
    return {
      county: nearest.county,
      town: nearest.town,
      lat,
      lng,
      source: 'gps',
    };
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Geolocation is not supported in this browser.');
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const nearest = findNearestKenyanLocation(lat, lng);
        resolve({
          county: nearest.county,
          town: nearest.town,
          lat,
          lng,
          source: 'gps',
        });
      },
      (err) => {
        reject(new Error(err?.message || 'Unable to detect browser location.'));
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
    );
  });
}

function resolvePointCoords(loc: {
  county?: string | null;
  town?: string | null;
  lat?: number | null;
  lng?: number | null;
}): { lat: number; lng: number } | null {
  if (
    typeof loc.lat === 'number' &&
    Number.isFinite(loc.lat) &&
    typeof loc.lng === 'number' &&
    Number.isFinite(loc.lng)
  ) {
    return { lat: loc.lat, lng: loc.lng };
  }
  const townKey = String(loc.town || '').trim().toLowerCase();
  if (townKey && PLACE_COORDS[townKey]) {
    return { lat: PLACE_COORDS[townKey].lat, lng: PLACE_COORDS[townKey].lng };
  }
  const countySpec = findCountySpec(loc.county);
  if (countySpec) {
    return { lat: countySpec.lat, lng: countySpec.lng };
  }
  return null;
}

export function resolveKenyaCoords(
  county?: string | null,
  town?: string | null,
  lat?: number | null,
  lng?: number | null
): { lat: number; lng: number } | null {
  return resolvePointCoords({ county, town, lat, lng });
}

export function estimateDistanceBetweenLocationsKm(
  a: { county?: string | null; town?: string | null; lat?: number | null; lng?: number | null },
  b: { county?: string | null; town?: string | null; lat?: number | null; lng?: number | null }
): number | null {
  const cA = resolvePointCoords(a);
  const cB = resolvePointCoords(b);
  if (!cA || !cB) return null;
  return haversineKm(cA.lat, cA.lng, cB.lat, cB.lng);
}

export function locationMatchScore(
  fields: readonly (string | null | undefined)[],
  county?: string | null,
  town?: string | null
): number {
  const haystack = fields
    .map((f) => String(f || '').trim().toLowerCase())
    .filter(Boolean)
    .join(' ');
  if (!haystack) return 0;

  let score = 0;
  const cleanTown = String(town || '').trim().toLowerCase();
  const townCore = cleanTown.replace(/\s+(city|town|cbd|island)$/i, '').trim();
  const cleanCounty = String(county || '').trim().toLowerCase();
  if (
    (cleanTown && haystack.includes(cleanTown)) ||
    (townCore.length >= 3 && haystack.includes(townCore))
  ) {
    score += 3;
  }
  if (cleanCounty && haystack.includes(cleanCounty)) {
    score += 2;
  }
  return score;
}
