# Release 8: lists and product fields for all business types

Generated from the code on 27 Dec 2026. No field is required, so nothing blocks a sale. Expiry, batch, serial and warranty stay in their own records.

## Regulated goods: what Kenyan law says

Checked by web search on 27 Dec 2026. This is not legal advice. The app marks these categories but enforces none of the rules below.

| Group | Main rule | Source |
|---|---|---|
| Alcohol | Licensed sellers only; no sale to under 18; county licence conditions and hours | [Alcoholic Drinks Control Act 2010](https://interior.go.ke/wp-content/uploads/2026/06/32.-Alcoholic-Drinks-Control-Act-2010.pdf) |
| Tobacco | No sale to under 18, no single cigarettes, no vending machines | [Tobacco Control Act 2007](https://new.kenyalaw.org/akn/ke/act/2007/4/eng@2022-12-31), [summary](https://www.tobaccocontrollaws.org/legislation/kenya) |
| Prescription and other medicines | Premises registered and licensed by the Pharmacy and Poisons Board; prescription-only medicines need a prescription and cannot be sold by general retailers | [report](https://www.the-star.co.ke/news/2025-12-17-crackdown-looms-as-ppb-targets-unlicensed-sellers-of-drugs) |
| LPG | EPRA licence, written consent of the cylinder brand owner, per-cylinder records | [EPRA notice](https://epra.go.ke/sites/default/files/2026-02/Safety%20Requirements%20for%20LPG%20Cylinder%20Wholesalers%20and%20Retailers%20Notice.pdf) |
| Fuel and lubricants | EPRA licence | [EPRA](https://epra.go.ke/sites/default/files/2025-02/Licence%20for%20Retail%20of%20Petroleum%20Products%20%28Except%20LPG%29.pdf) |
| Veterinary medicines | Registered medicines; permitted veterinary pharmacy premises run by a qualified person | [LN 209 of 2015](https://new.kenyalaw.org/akn/ke/act/ln/2015/209/eng@2015-10-16) |
| Crop protection | Registered products; premises licensed by the Pest Control Products Board | [PCPB notice](https://www.kenyanews.go.ke/?p=173647) |

Not marked in the list, but also licensed:

- Seed: sellers deal through KEPHIS registration and licensing ([Seeds Regulations 2016](https://absch.cbd.int/api/v2013/documents/7752380D-6020-721C-76D0-0A594A5EBB55/attachments/220-SeedsandPlantVarieties_Seeds_Regulations_2016.pdf)).
- Internet service: reselling bandwidth needs a Communications Authority licence ([CA](https://www.ca.go.ke/sites/default/files/2026-07/PCAC_Licence%2007.07.2026.pdf)).

Bills that are NOT law: one would raise the drinking age to 21 and end supermarket and online alcohol sales ([report](https://www.the-star.co.ke/news/2026-11-06-state-bans-alcohol-sale-in-supermarkets-in-new-bill)); another would ban nicotine pouches and regulate e-cigarettes ([report](https://allafrica.com/stories/202612010082.html)).

Not checked: fertiliser dealers, food handling, passenger transport, estate agency, events.

## Fields by business type

### Shopping

- **Flour, cereals and grains**: Net weight (g), Made in, Fortified
- **Cooking essentials**: Net weight (g), Volume (ml), Made in
- **Baking**: Net weight (g), Made in
- **Dairy and eggs**: Net weight (g), Volume (ml), Keep refrigerated, Fat
- **Bakery**: Net weight (g), Contains
- **Snacks and confectionery**: Net weight (g), Pieces in pack, Contains
- **Beverages**: Volume (ml), Pieces in pack, Sugar free
- **Alcoholic drinks**: Volume (ml), Alcohol (%), Made in
- **Tobacco**: Pieces in pack
- **Frozen and chilled**: Net weight (g), Keep frozen
- **Fresh produce**: Made in, Organic
- **Laundry**: Net weight (g), Volume (ml), For
- **Household cleaning**: Volume (ml), Net weight (g), Scent
- **Paper and disposables**: Pieces in pack
- **Personal care**: Volume (ml), Net weight (g), Scent
- **Health and hygiene**: Pieces in pack, Volume (ml)
- **Baby**: Age range, Size, Pieces in pack
- **Electronics and accessories**: Model, Colour, Power (W)
- **Home appliances**: Model, Power (W), Capacity, Colour
- **Kitchenware**: Material, Size, Colour
- **Stationery**: Pieces in pack, Colour, Size
- **Household fuel and lighting**: Power (W), Pieces in pack
- **Pet supplies**: Animal, Net weight (g)
- **Automotive basics**: Volume (ml), Fits
- **Airtime and tokens**: none
- **Gifts, party and seasonal**: Material, Colour, Size

### Groceries

- **Leafy vegetables**: Sold by, Made in, Organic
- **Other vegetables**: Sold by, Made in, Organic
- **Tubers and bananas**: Sold by, Made in, Variety
- **Fruits**: Sold by, Variety, Made in
- **Herbs and spices**: Sold by, Made in
- **Grains and pulses**: Net weight (g), Variety, Made in
- **Proteins**: Sold by, Made in, Keep refrigerated
- **Ready to cook**: Net weight (g), Keep refrigerated
- **Nuts, seeds and plants**: Net weight (g), Variety
- **Sundries**: Net weight (g), Volume (ml)

### Wholesalers

- **Foodstuffs in bulk**: Weight (kg), Units in a bale or carton, Made in
- **Beverages**: Volume (ml), Bottles in a crate or pack, Sugar free
- **Alcoholic drinks**: Volume (ml), Alcohol (%), Bottles in a case, Made in
- **Confectionery and snacks**: Net weight (g), Pieces in outer, Contains
- **Household and detergents**: Net weight (g), Volume (ml), Units in carton
- **Personal care**: Size, Units in carton
- **General merchandise**: Material, Size, Units in carton
- **Hardware lines**: Weight (kg), Size
- **Agricultural lines**: Weight (kg), Manufacturer
- **Institutional and industry supplies**: Units in carton, Made in, Specification
- **Packaging**: Size, Material, Pieces in bundle
- **Returnables**: Deposit (KSh), Size

### Pharmacy

- **Prescription medicines**: Active ingredient, Strength, Form, Pieces in pack, PPB registration number
- **Over-the-counter medicines**: Active ingredient, Strength, Form, Pieces in pack, PPB registration number
- **Vitamins and supplements**: Strength, Pieces in pack, Age range
- **First aid and wound care**: Size, Pieces in pack, Sterile
- **Medical devices**: Model, Size
- **Mother and baby**: Age range, Size, Net weight (g)
- **Family planning and sexual health**: Pieces in pack
- **Skin, hair and cosmetics**: Volume (ml), Net weight (g), Skin or hair type
- **Oral and eye care**: Volume (ml), Pieces in pack
- **Pharmacy services**: Time needed (min)

### Electronics

- **Phones and tablets**: Model, Storage (GB), Memory (GB), Screen size (in), Colour, Condition
- **Phone accessories**: Fits, Colour, Connector
- **Computers**: Model, Processor, Memory (GB), Storage (GB), Screen size (in), Condition
- **Computer accessories**: Model, Colour, Storage (GB), Wireless
- **Audio**: Model, Power (W), Wireless, Colour
- **TV and video**: Model, Screen size (in), Resolution, Smart TV
- **Networking**: Model, Speed (Mbps), Ports
- **Security**: Model, Resolution, Indoor or outdoor
- **Gaming**: Model, Platform, Condition
- **Large appliances**: Model, Capacity (L), Power (W), Colour
- **Small appliances**: Model, Power (W), Colour
- **Power**: Power (W), Capacity, Sockets
- **Office equipment**: Model, Fits, Colour
- **Repair and setup services**: Time needed (min), Fits

### Clothes & Shoes

- **Men**: Size, Colour, Material
- **Women**: Size, Colour, Material
- **Children**: Size, Colour, Material, Age range
- **Traditional and cultural**: Size, Colour, Material, Made to order
- **Workwear**: Size, Colour, Material
- **Footwear, men**: Shoe size, Colour, Material
- **Footwear, women**: Shoe size, Colour, Material
- **Footwear, children**: Shoe size, Colour, Material
- **Shoe care and extras**: Colour, Size

### Fashion

- **Bags**: Colour, Material, Size
- **Jewellery**: Material, Colour, Size
- **Watches and eyewear**: Model, Colour, Material
- **Accessories**: Colour, Material, Size
- **Make-up**: Shade, Volume (ml), Net weight (g)
- **Skin and body**: Volume (ml), Net weight (g), Skin type
- **Fragrance**: Volume (ml), Scent, For
- **Hair**: Colour, Length (in), Hair type
- **Occasion wear**: Size, Colour, For hire
- **Made-to-order and alterations**: Material, Notice needed (days)

### Furniture

- **Living room**: Material, Colour, Dimensions, Made to order, Needs assembly, Seats
- **Bedroom**: Material, Colour, Dimensions, Made to order, Needs assembly, Bed or mattress size
- **Dining**: Material, Colour, Dimensions, Made to order, Needs assembly, Seats
- **Office**: Material, Colour, Dimensions, Made to order, Needs assembly
- **Children**: Material, Colour, Dimensions, Made to order, Needs assembly, Age range
- **Outdoor**: Material, Colour, Dimensions, Made to order, Needs assembly, Weather resistant
- **Institutional**: Material, Colour, Dimensions, Made to order, Needs assembly
- **Workshop materials**: Material, Dimensions, Colour
- **Furniture services**: Notice needed (days), Delivery included

### Home Accessories

- **Bedding**: Size, Material, Colour, Pieces in set
- **Bath**: Size, Material, Colour
- **Curtains and blinds**: Dimensions, Material, Colour, Made to order
- **Floor**: Dimensions, Material, Colour
- **Table and kitchen linen**: Size, Material, Colour
- **Decor**: Material, Colour, Dimensions
- **Lighting**: Power (W), Colour, Bulb included
- **Organisation**: Material, Dimensions, Colour
- **Nets and protection**: Size, Material, Colour

### Kitchen

- **Cookware**: Material, Capacity (L), Works on induction
- **Bakeware**: Material, Size
- **Tableware**: Material, Colour, Pieces in set
- **Cutlery and tools**: Material, Pieces in pack
- **Storage**: Material, Capacity (L), Colour
- **Appliances**: Model, Power (W), Capacity (L)
- **Stoves and gas**: Model, Burners, Fuel
- **Catering equipment**: Material, Capacity (L), People served
- **Racks and fittings**: Material, Dimensions

### Building

- **Cement and aggregates**: Sold by, Grade, Weight (kg)
- **Steel and metal**: Gauge or diameter, Length (m), Grade
- **Roofing**: Gauge, Length (m), Colour, Profile
- **Timber and boards**: Dimensions, Wood type, Treated
- **Plumbing**: Diameter, Material, Pressure class
- **Sanitary ware**: Material, Colour, Dimensions
- **Electrical**: Rating, Length (m), Colour
- **Paint and finishes**: Capacity (L), Colour, Finish, Coverage
- **Tiles and flooring**: Dimensions, Pieces in box, Box covers (m²), Colour
- **Doors, windows and glass**: Material, Dimensions, Made to order
- **Fasteners and sealants**: Size, Material, Pieces in pack
- **Fencing**: Gauge, Length (m), Height (m)

### Utilities & Tools

- **Hand tools**: Size, Material
- **Power tools**: Model, Power (W), Runs on
- **Workshop machines**: Model, Power (W), Runs on
- **Garden and farm tools**: Material, Size
- **Safety gear**: Size, Colour, Standard met
- **Automotive**: Fits, Size, Volume (ml)
- **Cleaning equipment**: Model, Power (W), Height (m)
- **Consumables**: Size, Fits, Pieces in pack
- **Construction equipment hire**: Model, Charged per, Deposit (KSh), Operator included
- **Hire and repair services**: Charged per, Deposit (KSh)

### Energy

- **Solar generation**: Power (W), Voltage (V), Dimensions
- **Energy storage**: Capacity (Ah), Voltage (V)
- **Conversion and control**: Power (W), Voltage (V), Current (A)
- **Solar appliances**: Model, Power (W), Capacity
- **Cables and accessories**: Size or rating, Length (m)
- **LPG**: Cylinder refills: Cylinder size (kg), New cylinders: Cylinder size (kg), New cylinders: Deposit included, Burners and grills: Material, Burners and grills: Burners, Regulators and hoses: Fits, Regulators and hoses: Length (m)
- **Fuels**: Lubricants: Volume (ml), Lubricants: Grade, Lubricants: For
- **Clean cooking**: Material, Size, Net weight (g)
- **Backup power**: Model, Output (kVA), Runs on
- **Energy services**: Charged per

### Agrovet

- **Animal feeds**: Animal, Weight (kg), Stage, Protein (%), Manufacturer
- **Animal health**: Active ingredient, Animal, Volume (ml), Net weight (g), Withdrawal period (days), VMD registration number
- **Seeds and seedlings**: Variety, Net weight (g), Days to maturity, Suited to
- **Fertiliser and soil**: Grade (N-P-K), Weight (kg), Manufacturer
- **Crop protection**: Active ingredient, Target pests, Volume (ml), Net weight (g), Days before harvest, PCPB registration number
- **Farm equipment**: Material, Capacity (L), Model
- **Irrigation**: Diameter, Length (m), Capacity (L)
- **Structures and materials**: Dimensions, Gauge or density
- **Farm services**: Charged per

### School

- **Textbooks**: Grade or form, Subject, Publisher, Edition
- **Revision and reference**: Grade or form, Subject, Publisher
- **General books**: Author, Publisher, Language
- **Exercise books and paper**: Pages, Ruling, Size
- **Writing and drawing**: Colour, Pieces in pack
- **School items**: Size, Colour, Material
- **Office supplies**: Size, Pieces in pack
- **Learning aids**: Age range, Subject
- **Print and copy services**: Paper size, Print

### Services

- **Hair, women**: Time needed (min), Hair included
- **Barber**: Time needed (min)
- **Nails**: Time needed (min)
- **Beauty**: Time needed (min)
- **Spa and wellness**: Time needed (min)
- **Packages**: Time needed (min), Visits included
- **Retail products**: Volume (ml), Net weight (g)
- **Salon supplies**: Volume (ml), Pieces in pack
- **Other professional services**: Charged per, Time needed (min)

### Food

- **Breakfast**: Portion, Ready in (min), Contains
- **Main meals**: Portion, Ready in (min), Contains
- **Meat and fish**: Portion, Ready in (min), Contains
- **Fast food**: Portion, Ready in (min), Contains
- **Vegetarian and sides**: Portion, Ready in (min), Contains
- **Drinks**: Volume (ml), Served
- **Alcoholic drinks**: Volume (ml), Alcohol (%)
- **Bakery and desserts**: Contains, Notice needed (days)
- **Combos and catering**: People served, Notice needed (days)
- **Add-ons**: Portion size
- **Kitchen stock**: Net weight (g), Volume (ml)

### Transport

- **Passenger**: Route, Seats
- **Ride and hire**: Vehicle, Seats, Charged per, Driver included
- **Cargo**: Route or area, Load limit (kg), Charged per
- **Fares and extras**: Route, Valid for (days)

### Events

- **Tents and structures**: Dimensions, Seats under cover, Charged per
- **Seating and tables**: Material, Colour, Charged per
- **Decor**: Colour, Charged per
- **Sound and light**: Model, Power (W), Charged per
- **Catering hire**: Material, Capacity (L), Charged per
- **Sanitation and support**: Charged per
- **Talent and media**: Charged per
- **Planning services**: Guests covered, Notice needed (days)
- **Event tickets**: Event date, Venue

### Real Estate

- **Residential rentals**: Bedrooms, Location, Furnished, Parking
- **Commercial rentals**: Floor area (m²), Location, Parking
- **Short stay**: Bedrooms, Location, Furnished, Parking, Guests
- **Property sales**: Location, Plot size, Title type, Bedrooms
- **Charges and fees**: Charged, Refundable
- **Maintenance**: Charged per
- **Property services**: Charged per

### ISPs

- **Home plans**: Download speed (Mbps), Upload speed (Mbps), Data limit (GB), Valid for (days)
- **Business plans**: Download speed (Mbps), Upload speed (Mbps), Data limit (GB), Valid for (days), Uptime promised (%)
- **Hotspot vouchers**: Speed (Mbps), Data limit (GB), Valid for (hours), Devices
- **Installation**: Hardware included, Notice needed (days)
- **Customer equipment**: Model, Wi-Fi, Ports
- **Network materials**: Specification, Length (m)
- **Value-added services**: Charged
- **Support**: Charged per
