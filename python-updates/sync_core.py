"""
Combines changes from several devices, one record at a time. No network or UI code.
Also holds the 500 built-in Kenyan household products locally so static catalog items
are never duplicated or synced repeatedly through Redis.
"""

import copy

LISTS = {"products": "name", "purchases": "id", "shopping_items": "id", "trips": "id"}
SEP = "\x1f"
UNITS = ("ml", "L", "kg", "unit(s)")
MARKET_MAX_ENTRIES = 200
MAX_ADS = 20
APP_VERSION = "1.0.2"
DEFAULT_DOWNLOAD_URL = "https://peruvianyazz-ux.github.io/maze-releases/"
SUPPORT_EMAIL = "mazeverif@gmail.com"
SUPPORT_PHONE = "0702 708 683"
SUPPORT_WA_URL = "https://wa.me/254702708683"
COMPANY_NAME = "Maze Technologies Limited"
COMPANY_ADDRESS = "P.O. Box 00100, Nairobi, Kenya"
COPYRIGHT_NOTICE = "© 2026 Maze Technologies Limited. All rights reserved."

CATEGORIES = (
    "Pantry & Kitchen",
    "Cleaning & Laundry",
    "Bath & Personal Care",
    "Home & Essentials",
    "Utilities",
    "Medicine",
    "Beddings",
    "Electronics",
    "Clothes",
    "Tools",
    "Miscellaneous",
)

NO_DEPLETE_CATEGORIES = frozenset({
    "Miscellaneous",
    "Beddings",
    "Electronics",
    "Clothes",
    "Tools",
})

DEFAULT_PRODUCTS = [
    # Pantry & Kitchen — Grains & Flour (22)
    ("White Maize Flour (Unga)", "Pantry & Kitchen", "Weekly"),
    ("Fortified Maize Flour", "Pantry & Kitchen", "Weekly"),
    ("Wimbi (Finger Millet) Flour", "Pantry & Kitchen", "Monthly"),
    ("Sorghum Flour", "Pantry & Kitchen", "Monthly"),
    ("Uji Mix (Porridge Flour)", "Pantry & Kitchen", "Biweekly"),
    ("All-Purpose Wheat Flour", "Pantry & Kitchen", "Biweekly"),
    ("Self-Raising Wheat Flour", "Pantry & Kitchen", "Monthly"),
    ("Atta Mark 1 Whole Wheat Flour", "Pantry & Kitchen", "Monthly"),
    ("Chapati Baking Flour", "Pantry & Kitchen", "Biweekly"),
    ("Basmati Rice", "Pantry & Kitchen", "Biweekly"),
    ("Pishori Rice (Mwea)", "Pantry & Kitchen", "Biweekly"),
    ("Long Grain White Rice", "Pantry & Kitchen", "Biweekly"),
    ("Brown Rice", "Pantry & Kitchen", "Monthly"),
    ("Spaghetti", "Pantry & Kitchen", "Biweekly"),
    ("Macaroni", "Pantry & Kitchen", "Monthly"),
    ("Penne Pasta", "Pantry & Kitchen", "Monthly"),
    ("Instant Noodles", "Pantry & Kitchen", "Weekly"),
    ("Rolled Oats", "Pantry & Kitchen", "Monthly"),
    ("Cornflakes Cereal", "Pantry & Kitchen", "Monthly"),
    ("Weetabix Cereal", "Pantry & Kitchen", "Monthly"),
    ("Breadcrumbs", "Pantry & Kitchen", "Monthly"),
    ("Semolina (Suji)", "Pantry & Kitchen", "Monthly"),
    # Pantry & Kitchen — Legumes, Pulses & Bakery (18)
    ("Yellow Beans (Mwitemania)", "Pantry & Kitchen", "Biweekly"),
    ("Red Kidney Beans (Nyayo)", "Pantry & Kitchen", "Biweekly"),
    ("Rosecoco Beans", "Pantry & Kitchen", "Biweekly"),
    ("Green Grams (Ndengu)", "Pantry & Kitchen", "Biweekly"),
    ("Black Beans (Njahi)", "Pantry & Kitchen", "Monthly"),
    ("Pigeon Peas (Mbaazi)", "Pantry & Kitchen", "Monthly"),
    ("Cowpeas (Kunde)", "Pantry & Kitchen", "Monthly"),
    ("Red Lentils (Kamande)", "Pantry & Kitchen", "Biweekly"),
    ("Chickpeas", "Pantry & Kitchen", "Monthly"),
    ("Split Yellow Peas", "Pantry & Kitchen", "Monthly"),
    ("White Sliced Bread", "Pantry & Kitchen", "Weekly"),
    ("Brown Wholemeal Bread", "Pantry & Kitchen", "Weekly"),
    ("Burger Buns", "Pantry & Kitchen", "As Needed"),
    ("Hotdog Rolls", "Pantry & Kitchen", "As Needed"),
    ("Mandazi Flour Mix", "Pantry & Kitchen", "Biweekly"),
    ("Samosa Wrappers", "Pantry & Kitchen", "As Needed"),
    ("Tea Biscuits", "Pantry & Kitchen", "Weekly"),
    ("Cream Crackers", "Pantry & Kitchen", "Monthly"),
    # Pantry & Kitchen — Dairy & Eggs (22)
    ("Fresh Whole Milk", "Pantry & Kitchen", "Weekly"),
    ("Long-Life UHT Milk", "Pantry & Kitchen", "Weekly/Biweekly"),
    ("Skimmed Milk", "Pantry & Kitchen", "Weekly"),
    ("Mala (Fermented Milk)", "Pantry & Kitchen", "Weekly"),
    ("Plain Yoghurt", "Pantry & Kitchen", "Weekly"),
    ("Flavoured Yoghurt", "Pantry & Kitchen", "Weekly"),
    ("Fresh Farm Eggs", "Pantry & Kitchen", "Weekly"),
    ("Salted Butter", "Pantry & Kitchen", "Monthly"),
    ("Unsalted Butter", "Pantry & Kitchen", "Monthly"),
    ("Margarine (Blue Band)", "Pantry & Kitchen", "Monthly"),
    ("Cheddar Cheese", "Pantry & Kitchen", "Monthly"),
    ("Mozzarella Cheese", "Pantry & Kitchen", "Monthly"),
    ("Processed Cheese Slices", "Pantry & Kitchen", "Monthly"),
    ("Cooking Cream", "Pantry & Kitchen", "As Needed"),
    ("Whipping Cream", "Pantry & Kitchen", "As Needed"),
    ("Condensed Milk", "Pantry & Kitchen", "Monthly"),
    ("Evaporated Milk", "Pantry & Kitchen", "Monthly"),
    ("Ghee (Clarified Butter)", "Pantry & Kitchen", "Monthly"),
    ("Paneer", "Pantry & Kitchen", "As Needed"),
    ("Sour Cream", "Pantry & Kitchen", "As Needed"),
    ("Milk Powder", "Pantry & Kitchen", "Monthly"),
    ("Soy Milk", "Pantry & Kitchen", "Biweekly"),
    # Pantry & Kitchen — Cooking Oils, Fats & Condiments (28)
    ("Vegetable Cooking Oil", "Pantry & Kitchen", "Weekly/Biweekly"),
    ("Sunflower Cooking Oil", "Pantry & Kitchen", "Biweekly"),
    ("Corn Cooking Oil", "Pantry & Kitchen", "Monthly"),
    ("Olive Oil", "Pantry & Kitchen", "Monthly"),
    ("Extra Virgin Olive Oil", "Pantry & Kitchen", "Quarterly"),
    ("Coconut Oil", "Pantry & Kitchen", "Monthly"),
    ("Cooking Fat (Kimbo / Kasuku)", "Pantry & Kitchen", "Monthly"),
    ("Table Salt", "Pantry & Kitchen", "Monthly"),
    ("Sea Salt", "Pantry & Kitchen", "Quarterly"),
    ("White Granulated Sugar", "Pantry & Kitchen", "Biweekly"),
    ("Brown Cane Sugar", "Pantry & Kitchen", "Biweekly"),
    ("Icing Sugar", "Pantry & Kitchen", "Quarterly"),
    ("Pure Natural Honey", "Pantry & Kitchen", "Monthly"),
    ("Strawberry Jam", "Pantry & Kitchen", "Monthly"),
    ("Mixed Fruit Jam", "Pantry & Kitchen", "Monthly"),
    ("Peanut Butter", "Pantry & Kitchen", "Monthly"),
    ("Chocolate Spread", "Pantry & Kitchen", "Monthly"),
    ("Tomato Ketchup", "Pantry & Kitchen", "Monthly"),
    ("Tomato Paste", "Pantry & Kitchen", "Biweekly"),
    ("Chilli Sauce", "Pantry & Kitchen", "Monthly"),
    ("Soy Sauce", "Pantry & Kitchen", "Monthly"),
    ("Oyster Sauce", "Pantry & Kitchen", "Monthly"),
    ("Mayonnaise", "Pantry & Kitchen", "Monthly"),
    ("Salad Dressing", "Pantry & Kitchen", "Monthly"),
    ("White Vinegar", "Pantry & Kitchen", "Monthly"),
    ("Apple Cider Vinegar", "Pantry & Kitchen", "Quarterly"),
    ("Mustard Sauce", "Pantry & Kitchen", "Quarterly"),
    ("Barbecue Sauce", "Pantry & Kitchen", "Monthly"),
    # Pantry & Kitchen — Spices, Stock & Baking (24)
    ("Black Pepper", "Pantry & Kitchen", "Monthly"),
    ("White Pepper", "Pantry & Kitchen", "Quarterly"),
    ("Pilau Masala", "Pantry & Kitchen", "Monthly"),
    ("Garam Masala", "Pantry & Kitchen", "Monthly"),
    ("Curry Powder", "Pantry & Kitchen", "Monthly"),
    ("Turmeric Powder", "Pantry & Kitchen", "Monthly"),
    ("Paprika", "Pantry & Kitchen", "Monthly"),
    ("Cumin (Jeera)", "Pantry & Kitchen", "Monthly"),
    ("Coriander Powder (Dhania)", "Pantry & Kitchen", "Monthly"),
    ("Cinnamon Powder", "Pantry & Kitchen", "Quarterly"),
    ("Cardamom (Iliki)", "Pantry & Kitchen", "Quarterly"),
    ("Cloves (Karafuu)", "Pantry & Kitchen", "Quarterly"),
    ("Ginger Powder", "Pantry & Kitchen", "Monthly"),
    ("Garlic Powder", "Pantry & Kitchen", "Monthly"),
    ("Chilli Flakes / Cayenne", "Pantry & Kitchen", "Monthly"),
    ("Royco Mchuzi Mix", "Pantry & Kitchen", "Biweekly"),
    ("Beef Stock Cubes", "Pantry & Kitchen", "Monthly"),
    ("Chicken Stock Cubes", "Pantry & Kitchen", "Monthly"),
    ("Baking Powder", "Pantry & Kitchen", "Monthly"),
    ("Bicarbonate of Soda", "Pantry & Kitchen", "Monthly"),
    ("Instant Dry Yeast", "Pantry & Kitchen", "Monthly"),
    ("Vanilla Essence", "Pantry & Kitchen", "Quarterly"),
    ("Cocoa Powder", "Pantry & Kitchen", "Monthly"),
    ("Cornstarch", "Pantry & Kitchen", "Monthly"),
    # Pantry & Kitchen — Beverages & Tea/Coffee (18)
    ("Kenyan Black Tea Leaves", "Pantry & Kitchen", "Monthly"),
    ("Tea Bags", "Pantry & Kitchen", "Monthly"),
    ("Green Tea", "Pantry & Kitchen", "Monthly"),
    ("Instant Coffee", "Pantry & Kitchen", "Monthly"),
    ("Ground Roast Coffee", "Pantry & Kitchen", "Monthly"),
    ("Drinking Chocolate", "Pantry & Kitchen", "Monthly"),
    ("Still Drinking Water", "Pantry & Kitchen", "Weekly"),
    ("Sparkling Water", "Pantry & Kitchen", "As Needed"),
    ("Concentrated Fruit Squash", "Pantry & Kitchen", "Monthly"),
    ("Mango Juice", "Pantry & Kitchen", "Weekly"),
    ("Orange Juice", "Pantry & Kitchen", "Weekly"),
    ("Passion Fruit Juice", "Pantry & Kitchen", "Weekly"),
    ("Pineapple Juice", "Pantry & Kitchen", "Weekly"),
    ("Soda / Soft Drink", "Pantry & Kitchen", "Weekly"),
    ("Tonic Water", "Pantry & Kitchen", "As Needed"),
    ("Ginger Beer / Tangawizi", "Pantry & Kitchen", "As Needed"),
    ("Herbal / Hibiscus Tea", "Pantry & Kitchen", "Monthly"),
    ("Almond Milk", "Pantry & Kitchen", "Biweekly"),
    # Pantry & Kitchen — Fruits & Vegetables (32)
    ("Tomatoes", "Pantry & Kitchen", "Weekly"),
    ("Red Onions", "Pantry & Kitchen", "Weekly"),
    ("White Onions", "Pantry & Kitchen", "Biweekly"),
    ("Spring Onions", "Pantry & Kitchen", "Weekly"),
    ("Garlic Bulbs", "Pantry & Kitchen", "Biweekly"),
    ("Fresh Ginger Root", "Pantry & Kitchen", "Biweekly"),
    ("Irish Potatoes", "Pantry & Kitchen", "Weekly"),
    ("Sweet Potatoes (Ngwaci)", "Pantry & Kitchen", "Weekly"),
    ("Arrowroots (Nduma)", "Pantry & Kitchen", "Weekly"),
    ("Green Bananas (Matoke)", "Pantry & Kitchen", "Weekly"),
    ("Ripe Bananas", "Pantry & Kitchen", "Weekly"),
    ("Sukuma Wiki (Collard Greens)", "Pantry & Kitchen", "Weekly"),
    ("Spinach", "Pantry & Kitchen", "Weekly"),
    ("White Cabbage", "Pantry & Kitchen", "Weekly"),
    ("Red Cabbage", "Pantry & Kitchen", "Biweekly"),
    ("Carrots", "Pantry & Kitchen", "Weekly"),
    ("Green Capsicum (Hoho)", "Pantry & Kitchen", "Weekly"),
    ("Red & Yellow Peppers", "Pantry & Kitchen", "Biweekly"),
    ("Fresh Coriander (Dhania)", "Pantry & Kitchen", "Weekly"),
    ("French Beans", "Pantry & Kitchen", "Weekly"),
    ("Green Peas (Minji)", "Pantry & Kitchen", "Biweekly"),
    ("Courgettes / Zucchini", "Pantry & Kitchen", "Biweekly"),
    ("Eggplant (Birinjani)", "Pantry & Kitchen", "Biweekly"),
    ("Avocado", "Pantry & Kitchen", "Weekly"),
    ("Mangoes", "Pantry & Kitchen", "Weekly"),
    ("Pineapples", "Pantry & Kitchen", "Weekly"),
    ("Pawpaw (Papaya)", "Pantry & Kitchen", "Weekly"),
    ("Watermelon", "Pantry & Kitchen", "Weekly"),
    ("Oranges", "Pantry & Kitchen", "Weekly"),
    ("Lemons", "Pantry & Kitchen", "Weekly"),
    ("Limes", "Pantry & Kitchen", "Biweekly"),
    ("Apples", "Pantry & Kitchen", "Weekly"),
    # Pantry & Kitchen — Meat, Fish & Protein (16)
    ("Beef Steak / Stew Cuts", "Pantry & Kitchen", "Weekly"),
    ("Minced Beef", "Pantry & Kitchen", "Weekly"),
    ("Beef Sausages", "Pantry & Kitchen", "Biweekly"),
    ("Goat Meat (Mbuzi)", "Pantry & Kitchen", "Biweekly"),
    ("Pork Chops", "Pantry & Kitchen", "Biweekly"),
    ("Bacon", "Pantry & Kitchen", "Monthly"),
    ("Whole Chicken", "Pantry & Kitchen", "Weekly"),
    ("Chicken Breasts", "Pantry & Kitchen", "Weekly"),
    ("Chicken Drumsticks / Wings", "Pantry & Kitchen", "Weekly"),
    ("Tilapia Fish", "Pantry & Kitchen", "Biweekly"),
    ("Nile Perch Fillet", "Pantry & Kitchen", "Biweekly"),
    ("Omena (Silver Cyprinid)", "Pantry & Kitchen", "Biweekly"),
    ("Canned Tuna", "Pantry & Kitchen", "Monthly"),
    ("Canned Baked Beans", "Pantry & Kitchen", "Monthly"),
    ("Smokies", "Pantry & Kitchen", "Biweekly"),
    ("Salami / Cold Cuts", "Pantry & Kitchen", "Monthly"),
    # Cleaning & Laundry (40)
    ("Laundry Detergent Powder", "Cleaning & Laundry", "Biweekly"),
    ("Liquid Laundry Detergent", "Cleaning & Laundry", "Monthly"),
    ("Laundry Bar Soap", "Cleaning & Laundry", "Biweekly"),
    ("Fabric Softener", "Cleaning & Laundry", "Monthly"),
    ("Stain Remover", "Cleaning & Laundry", "Monthly"),
    ("Laundry Bleach (Jik)", "Cleaning & Laundry", "Monthly"),
    ("Colour-Safe Bleach", "Cleaning & Laundry", "Monthly"),
    ("Dishwashing Liquid", "Cleaning & Laundry", "Monthly"),
    ("Dishwashing Paste", "Cleaning & Laundry", "Monthly"),
    ("Dishwasher Tablets", "Cleaning & Laundry", "Monthly"),
    ("Dishwasher Rinse Aid", "Cleaning & Laundry", "Quarterly"),
    ("Kitchen Scouring Sponges", "Cleaning & Laundry", "Monthly"),
    ("Steel Wool Pads", "Cleaning & Laundry", "Monthly"),
    ("Microfibre Cleaning Cloths", "Cleaning & Laundry", "Quarterly"),
    ("Floor Cleaner / Pine Disinfectant", "Cleaning & Laundry", "Monthly"),
    ("Antiseptic Disinfectant (Dettol)", "Cleaning & Laundry", "Monthly"),
    ("Toilet Bowl Cleaner", "Cleaning & Laundry", "Monthly"),
    ("Toilet Rim Blocks", "Cleaning & Laundry", "Monthly"),
    ("Glass & Window Spray", "Cleaning & Laundry", "Monthly"),
    ("Multi-Surface Kitchen Spray", "Cleaning & Laundry", "Monthly"),
    ("Oven & Grill Degreaser", "Cleaning & Laundry", "Quarterly"),
    ("Tile & Grout Cleaner", "Cleaning & Laundry", "Quarterly"),
    ("Furniture Polish Spray", "Cleaning & Laundry", "Quarterly"),
    ("Drain Unblocker", "Cleaning & Laundry", "As Needed"),
    ("Air Freshener Spray", "Cleaning & Laundry", "Monthly"),
    ("Reed Diffuser / Room Gel", "Cleaning & Laundry", "Monthly"),
    ("Bin Liners (Small)", "Cleaning & Laundry", "Biweekly"),
    ("Heavy-Duty Trash Bags", "Cleaning & Laundry", "Biweekly"),
    ("Mop Head Refill", "Cleaning & Laundry", "Quarterly"),
    ("Soft Floor Broom", "Cleaning & Laundry", "As Needed"),
    ("Dustpan & Brush Set", "Cleaning & Laundry", "As Needed"),
    ("Toilet Brush", "Cleaning & Laundry", "As Needed"),
    ("Rubber Cleaning Gloves", "Cleaning & Laundry", "Quarterly"),
    ("Clothes Pegs", "Cleaning & Laundry", "As Needed"),
    ("Laundry Basket", "Cleaning & Laundry", "As Needed"),
    ("Ironing Starch Spray", "Cleaning & Laundry", "Monthly"),
    ("Shoe Polish", "Cleaning & Laundry", "Monthly"),
    ("Shoe Brush", "Cleaning & Laundry", "As Needed"),
    ("Wardrobe Freshener / Mothballs", "Cleaning & Laundry", "Quarterly"),
    ("Pest & Cockroach Spray", "Cleaning & Laundry", "Monthly"),
    # Bath & Personal Care — Personal, Baby & Health (48)
    ("Bathing Bar Soap", "Bath & Personal Care", "Monthly"),
    ("Shower Gel / Body Wash", "Bath & Personal Care", "Monthly"),
    ("Antiseptic Bath Soap", "Bath & Personal Care", "Monthly"),
    ("Liquid Hand Wash", "Bath & Personal Care", "Monthly"),
    ("Hand Sanitizer", "Bath & Personal Care", "Monthly"),
    ("Hair Shampoo", "Bath & Personal Care", "Monthly"),
    ("Hair Conditioner", "Bath & Personal Care", "Monthly"),
    ("Hair Oil / Shea Butter", "Bath & Personal Care", "Monthly"),
    ("Body Lotion", "Bath & Personal Care", "Monthly"),
    ("Petroleum Jelly", "Bath & Personal Care", "Monthly"),
    ("Lip Balm", "Bath & Personal Care", "Monthly"),
    ("Deodorant Roll-On", "Bath & Personal Care", "Monthly"),
    ("Deodorant Body Spray", "Bath & Personal Care", "Monthly"),
    ("Toothpaste", "Bath & Personal Care", "Monthly"),
    ("Kids Toothpaste", "Bath & Personal Care", "Monthly"),
    ("Adult Toothbrushes", "Bath & Personal Care", "Quarterly"),
    ("Kids Toothbrushes", "Bath & Personal Care", "Quarterly"),
    ("Mouthwash", "Bath & Personal Care", "Monthly"),
    ("Dental Floss", "Bath & Personal Care", "Monthly"),
    ("Toilet Paper", "Bath & Personal Care", "Biweekly"),
    ("Facial Tissues", "Bath & Personal Care", "Monthly"),
    ("Pocket Tissues", "Bath & Personal Care", "Monthly"),
    ("Wet Wipes", "Bath & Personal Care", "Monthly"),
    ("Sanitary Pads", "Bath & Personal Care", "Monthly"),
    ("Panty Liners", "Bath & Personal Care", "Monthly"),
    ("Tampons", "Bath & Personal Care", "Monthly"),
    ("Disposable Razors", "Bath & Personal Care", "Monthly"),
    ("Shaving Cream / Gel", "Bath & Personal Care", "Monthly"),
    ("Aftershave Lotion", "Bath & Personal Care", "Quarterly"),
    ("Cotton Wool", "Bath & Personal Care", "Monthly"),
    ("Cotton Buds (Ear Swabs)", "Bath & Personal Care", "Monthly"),
    ("Sunscreen Lotion", "Bath & Personal Care", "Quarterly"),
    ("Baby Diapers", "Bath & Personal Care", "Weekly"),
    ("Baby Wipes", "Bath & Personal Care", "Biweekly"),
    ("Baby Petroleum Jelly", "Bath & Personal Care", "Monthly"),
    ("Baby Powder", "Bath & Personal Care", "Monthly"),
    ("Baby Wash & Shampoo", "Bath & Personal Care", "Monthly"),
    ("Infant Formula", "Bath & Personal Care", "Biweekly"),
    ("Baby Cereal", "Bath & Personal Care", "Biweekly"),
    ("Paracetamol Tablets", "Bath & Personal Care", "As Needed"),
    ("Ibuprofen Tablets", "Bath & Personal Care", "As Needed"),
    ("Antacid Tablets / Syrup", "Bath & Personal Care", "As Needed"),
    ("Cough Syrup", "Bath & Personal Care", "As Needed"),
    ("Throat Lozenges", "Bath & Personal Care", "As Needed"),
    ("Oral Rehydration Salts (ORS)", "Bath & Personal Care", "As Needed"),
    ("Adhesive Bandages (Plasters)", "Bath & Personal Care", "As Needed"),
    ("Antiseptic Spirit / Cream", "Bath & Personal Care", "Quarterly"),
    ("Multivitamin Supplements", "Bath & Personal Care", "Monthly"),
    # Home & Essentials — Household & Kitchen (22)
    ("LPG Cooking Gas Refill", "Home & Essentials", "Monthly"),
    ("Charcoal / Briquettes", "Home & Essentials", "Monthly"),
    ("Firelighters", "Home & Essentials", "Monthly"),
    ("Matchboxes", "Home & Essentials", "Monthly"),
    ("Gas Lighter", "Home & Essentials", "Quarterly"),
    ("Aluminum Foil", "Home & Essentials", "Monthly"),
    ("Cling Film", "Home & Essentials", "Monthly"),
    ("Baking / Parchment Paper", "Home & Essentials", "Monthly"),
    ("Kitchen Paper Towels", "Home & Essentials", "Biweekly"),
    ("Serviettes / Paper Napkins", "Home & Essentials", "Monthly"),
    ("Zip-Lock Storage Bags", "Home & Essentials", "Monthly"),
    ("Toothpicks", "Home & Essentials", "Quarterly"),
    ("LED Light Bulbs", "Home & Essentials", "As Needed"),
    ("AA Batteries", "Home & Essentials", "As Needed"),
    ("AAA Batteries", "Home & Essentials", "As Needed"),
    ("Extension Cord / Surge Protector", "Home & Essentials", "As Needed"),
    ("Candles", "Home & Essentials", "As Needed"),
    ("Mosquito Coil / Repellent Liquid", "Home & Essentials", "Monthly"),
    ("Mosquito Net", "Home & Essentials", "As Needed"),
    ("Water Filter Cartridge", "Home & Essentials", "Quarterly"),
    ("Super Glue / Adhesive Tape", "Home & Essentials", "As Needed"),
    ("Padlock & Keys", "Home & Essentials", "As Needed"),
    # Miscellaneous (10)
    ("Bus / Matatu Fare", "Miscellaneous", "As Needed"),
    ("Fuel / Petrol", "Miscellaneous", "As Needed"),
    ("Mobile Airtime / Data Bundles", "Miscellaneous", "As Needed"),
    ("Electricity Tokens (KPLC)", "Miscellaneous", "Monthly"),
    ("Water Utility Bill", "Miscellaneous", "Monthly"),
    ("Internet / Wi-Fi Subscription", "Miscellaneous", "Monthly"),
    ("Exercise Books / Notebooks", "Miscellaneous", "As Needed"),
    ("Pens & Stationery", "Miscellaneous", "As Needed"),
    ("Gift Bags / Wrapping Paper", "Miscellaneous", "As Needed"),
    ("Newspaper / Magazines", "Miscellaneous", "As Needed"),
    # Beddings (30)
    ("Cotton Bed Sheets Set (4x6 / 5x6)", "Beddings", "As Needed"),
    ("King Size Bed Sheets Set (6x6)", "Beddings", "As Needed"),
    ("Fitted Bed Sheet", "Beddings", "As Needed"),
    ("Heavy Mink Blanket", "Beddings", "As Needed"),
    ("Fleece Throw Blanket", "Beddings", "As Needed"),
    ("Microfibre Duvet (4x6 / 5x6)", "Beddings", "As Needed"),
    ("King Size Microfibre Duvet (6x6)", "Beddings", "As Needed"),
    ("Duvet Cover Set", "Beddings", "As Needed"),
    ("Cotton Pillowcases (Pair)", "Beddings", "As Needed"),
    ("Sleeping Pillows (Standard)", "Beddings", "As Needed"),
    ("Orthopedic Memory Foam Pillow", "Beddings", "As Needed"),
    ("Waterproof Mattress Protector", "Beddings", "As Needed"),
    ("Quilted Mattress Topper", "Beddings", "As Needed"),
    ("Treated Mosquito Netting (Single / Double)", "Beddings", "As Needed"),
    ("King Size Canopy Mosquito Net", "Beddings", "As Needed"),
    ("Baby Cot Sheet Set", "Beddings", "As Needed"),
    ("Baby Receiving Blanket", "Beddings", "As Needed"),
    ("Bedspread / Bedcover", "Beddings", "As Needed"),
    ("Satin Bonnet / Silk Pillowcase", "Beddings", "As Needed"),
    ("Bolster Cushion Pillow", "Beddings", "As Needed"),
    ("Decorative Throw Cushion", "Beddings", "As Needed"),
    ("Maasai Shuka Throw", "Beddings", "As Needed"),
    ("Travel Neck Pillow", "Beddings", "As Needed"),
    ("Electric Underblanket / Bed Warmer", "Beddings", "As Needed"),
    ("Flannel Bed Sheets Set", "Beddings", "As Needed"),
    ("Kids Character Bedding Set", "Beddings", "As Needed"),
    ("Pillow Protectors (Zippered)", "Beddings", "As Needed"),
    ("Mattress Cover (Heavy Duty)", "Beddings", "As Needed"),
    ("Guest Folding Mattress", "Beddings", "As Needed"),
    ("Crib Bumper & Baby Duvet", "Beddings", "As Needed"),
    # Electronics (35)
    ("Smartphone Fast Charger Adapter", "Electronics", "As Needed"),
    ("USB-C Charging Cable", "Electronics", "As Needed"),
    ("Lightning / iPhone Cable", "Electronics", "As Needed"),
    ("Portable Power Bank (10,000-20,000mAh)", "Electronics", "As Needed"),
    ("Multi-Socket Power Extension Strip", "Electronics", "As Needed"),
    ("Fridge / TV Voltage Guard", "Electronics", "As Needed"),
    ("Electric Water Kettle", "Electronics", "As Needed"),
    ("Dry / Steam Clothes Iron", "Electronics", "As Needed"),
    ("Kitchen Blender / Grinder", "Electronics", "As Needed"),
    ("Microwave Oven", "Electronics", "As Needed"),
    ("Pop-Up Bread Toaster", "Electronics", "As Needed"),
    ("Sandwich Maker / Grill", "Electronics", "As Needed"),
    ("Rice Cooker", "Electronics", "As Needed"),
    ("Air Fryer", "Electronics", "As Needed"),
    ("Hand Food Mixer", "Electronics", "As Needed"),
    ("Water Dispenser (Hot & Cold)", "Electronics", "As Needed"),
    ("Standing Pedestal Fan", "Electronics", "As Needed"),
    ("Electric Room Heater", "Electronics", "As Needed"),
    ("Bluetooth Portable Speaker", "Electronics", "As Needed"),
    ("Wired Earphones / Headset", "Electronics", "As Needed"),
    ("Wireless Bluetooth Earbuds", "Electronics", "As Needed"),
    ("HDMI Display Cable", "Electronics", "As Needed"),
    ("Wi-Fi Router / MiFi Modem", "Electronics", "As Needed"),
    ("Universal TV Remote Control", "Electronics", "As Needed"),
    ("Digital TV Decoder / Antenna", "Electronics", "As Needed"),
    ("Rechargeable LED Emergency Lamp", "Electronics", "As Needed"),
    ("Solar Lantern / Home Kit", "Electronics", "As Needed"),
    ("Smart LED Bulb", "Electronics", "As Needed"),
    ("Hair Blow Dryer", "Electronics", "As Needed"),
    ("Electric Hair Clipper / Shaver", "Electronics", "As Needed"),
    ("UPS Battery Backup", "Electronics", "As Needed"),
    ("Laptop Power Adapter", "Electronics", "As Needed"),
    ("Flash Drive / Memory Card", "Electronics", "As Needed"),
    ("Electronic Kitchen Scale", "Electronics", "As Needed"),
    ("Insect Zapper Lamp", "Electronics", "As Needed"),
    # Clothes (35)
    ("Cotton Crew-Neck T-Shirts", "Clothes", "As Needed"),
    ("Collared Polo Shirts", "Clothes", "As Needed"),
    ("Formal Dress Shirts", "Clothes", "As Needed"),
    ("Denim Jeans", "Clothes", "As Needed"),
    ("Chino / Khaki Trousers", "Clothes", "As Needed"),
    ("Sweatpants / Joggers", "Clothes", "As Needed"),
    ("Fleece Hoodie / Pullover", "Clothes", "As Needed"),
    ("Knitted Cardigan / Sweater", "Clothes", "As Needed"),
    ("Waterproof Raincoat / Jacket", "Clothes", "As Needed"),
    ("Warm Puffer Jacket", "Clothes", "As Needed"),
    ("Men Boxers / Briefs Pack", "Clothes", "As Needed"),
    ("Ladies Panties Pack", "Clothes", "As Needed"),
    ("Bras / Everyday Undergarments", "Clothes", "As Needed"),
    ("Cotton Undershirts / Vests", "Clothes", "As Needed"),
    ("Cotton Ankle & Crew Socks", "Clothes", "As Needed"),
    ("Pajamas / Nightwear Set", "Clothes", "As Needed"),
    ("Bathrobe / Dressing Gown", "Clothes", "As Needed"),
    ("Everyday Casual Dress", "Clothes", "As Needed"),
    ("Office Skirt / Slacks", "Clothes", "As Needed"),
    ("School Uniform Shirt / Blouse", "Clothes", "As Needed"),
    ("School Uniform Shorts / Tunic", "Clothes", "As Needed"),
    ("School Sweater / Blazer", "Clothes", "As Needed"),
    ("Kids Everyday Playwear Set", "Clothes", "As Needed"),
    ("Baby Rompers / Bodysuits", "Clothes", "As Needed"),
    ("Running Sneakers / Trainers", "Clothes", "As Needed"),
    ("School Leather Shoes", "Clothes", "As Needed"),
    ("Rubber Bathroom Slippers (Akala / Crocs)", "Clothes", "As Needed"),
    ("Formal Leather Dress Shoes", "Clothes", "As Needed"),
    ("Ladies Flat Sandals", "Clothes", "As Needed"),
    ("Gumboots / Rain Boots", "Clothes", "As Needed"),
    ("Leather Waist Belt", "Clothes", "As Needed"),
    ("Baseball Cap / Sun Hat", "Clothes", "As Needed"),
    ("Woollen Beanie / Scarf", "Clothes", "As Needed"),
    ("School Backpack / Rucksack", "Clothes", "As Needed"),
    ("Kitchen Cooking Apron", "Clothes", "As Needed"),
    # Tools (35)
    ("Claw Hammer", "Tools", "As Needed"),
    ("Screwdriver Set (Flat & Star)", "Tools", "As Needed"),
    ("Combination Pliers", "Tools", "As Needed"),
    ("Adjustable Wrench / Spanner", "Tools", "As Needed"),
    ("Retractable Measuring Tape", "Tools", "As Needed"),
    ("Spirit Level", "Tools", "As Needed"),
    ("Utility Snap-Off Cutter Knife", "Tools", "As Needed"),
    ("Hacksaw & Spare Blades", "Tools", "As Needed"),
    ("Cordless Electric Drill & Bits", "Tools", "As Needed"),
    ("Voltage Tester Screwdriver", "Tools", "As Needed"),
    ("PVC Electrical Insulation Tape", "Tools", "As Needed"),
    ("Plumbing PTFE Thread Seal Tape", "Tools", "As Needed"),
    ("Heavy-Duty Brass Padlock", "Tools", "As Needed"),
    ("Door Hinges & Wood Screws Pack", "Tools", "As Needed"),
    ("Wall Plugs & Anchor Screws", "Tools", "As Needed"),
    ("Assorted Wire Nails", "Tools", "As Needed"),
    ("Sandpaper / Emery Sheets", "Tools", "As Needed"),
    ("Paint Brush & Roller Kit", "Tools", "As Needed"),
    ("Wood Glue / PVA Adhesive", "Tools", "As Needed"),
    ("Clear Silicone Sealant Tube", "Tools", "As Needed"),
    ("Silicone Caulking Gun", "Tools", "As Needed"),
    ("WD-40 Lubricant Spray", "Tools", "As Needed"),
    ("Sink & Toilet Plunger", "Tools", "As Needed"),
    ("Drain Snake / Auger", "Tools", "As Needed"),
    ("Garden Panga / Machete", "Tools", "As Needed"),
    ("Garden Hoe (Jembe)", "Tools", "As Needed"),
    ("Garden Pruning Shears", "Tools", "As Needed"),
    ("Garden Hose Pipe & Nozzle", "Tools", "As Needed"),
    ("Heavy-Duty Work Gloves", "Tools", "As Needed"),
    ("Safety Goggles / Dust Mask", "Tools", "As Needed"),
    ("Car Tyre Pressure Gauge & Pump", "Tools", "As Needed"),
    ("Jumper Cables", "Tools", "As Needed"),
    ("Step Ladder (Aluminium)", "Tools", "As Needed"),
    ("Headlamp / Heavy-Duty Torch", "Tools", "As Needed"),
    ("Cable Ties (Assorted Pack)", "Tools", "As Needed"),
    # Utilities (30)
    ("KPLC Prepaid Tokens", "Utilities", "Monthly"),
    ("KPLC Postpaid Electricity Bill", "Utilities", "Monthly"),
    ("County Piped Water Bill", "Utilities", "Monthly"),
    ("20L Drinking Water Dispenser Refill", "Utilities", "Weekly"),
    ("13kg Cooking Gas Cylinder Swap", "Utilities", "Monthly"),
    ("6kg Cooking Gas Cylinder Refill", "Utilities", "Monthly"),
    ("Home Fibre Internet Subscription", "Utilities", "Monthly"),
    ("Mobile 4G/5G Data Plan", "Utilities", "Monthly"),
    ("Voice Call Airtime Top-Up", "Utilities", "Biweekly"),
    ("Pay-TV Bouquet Subscription (DStv / GOtv / Startimes)", "Utilities", "Monthly"),
    ("Garbage & Waste Collection Fee", "Utilities", "Monthly"),
    ("Estate Security & Service Charge", "Utilities", "Monthly"),
    ("Paraffin / Kerosene Stove Fuel", "Utilities", "Biweekly"),
    ("Backup Generator Petrol / Diesel", "Utilities", "As Needed"),
    ("Solar Battery Maintenance / Token", "Utilities", "Monthly"),
    ("Borehole / Water Bowser Delivery", "Utilities", "Monthly"),
    ("Septic Tank / Exhauster Service", "Utilities", "Quarterly"),
    ("Laundry & Dry Cleaning Service", "Utilities", "Biweekly"),
    ("Gas Regulator & Hose Replacement", "Utilities", "As Needed"),
    ("3-Pin Plug Top / Fuse Replacement", "Utilities", "As Needed"),
    ("Wall Socket / Light Switch Module", "Utilities", "As Needed"),
    ("Fluorescent Tube / Batten Fitting", "Utilities", "As Needed"),
    ("Doorbell Battery / Chime", "Utilities", "As Needed"),
    ("Water Tap Washer / Cartridge", "Utilities", "As Needed"),
    ("Toilet Cistern Syphon / Float Valve", "Utilities", "As Needed"),
    ("Cooking Gas Leak Detector / Seal", "Utilities", "As Needed"),
    ("Water Storage Tank Cleaning", "Utilities", "Quarterly"),
    ("Post Office Box Renewal", "Utilities", "Quarterly"),
    ("Cloud Storage / Family Subscription", "Utilities", "Monthly"),
    ("Domestic Help / Cleaning Day Rate", "Utilities", "Weekly"),
    # Medicine (35)
    ("Diclofenac Pain Relief Tablets / Gel", "Medicine", "As Needed"),
    ("Aspirin Tablets", "Medicine", "As Needed"),
    ("Cetirizine Antihistamine Tablets", "Medicine", "As Needed"),
    ("Loratadine Allergy Tablets", "Medicine", "As Needed"),
    ("Chlorpheniramine (Piriton) Tablets", "Medicine", "As Needed"),
    ("Cold & Flu Relief Capsules", "Medicine", "As Needed"),
    ("Nasal Decongestant Spray / Drops", "Medicine", "As Needed"),
    ("Saline Nasal Spray (Adult & Baby)", "Medicine", "As Needed"),
    ("Omeprazole Stomach Acid Capsules", "Medicine", "As Needed"),
    ("Loperamide Anti-Diarrhoeal Capsules", "Medicine", "As Needed"),
    ("Deworming Tablets (Albendazole / Mebendazole)", "Medicine", "Quarterly"),
    ("Artemether-Lumefantrine (Malaria Dose)", "Medicine", "As Needed"),
    ("Prescribed Antibiotic Course (Amoxicillin)", "Medicine", "As Needed"),
    ("Zinc Sulphate Tablets", "Medicine", "As Needed"),
    ("Vitamin C Effervescent / Chewable", "Medicine", "Monthly"),
    ("Vitamin D3 Supplements", "Medicine", "Monthly"),
    ("Iron & Folic Acid Supplements", "Medicine", "Monthly"),
    ("Calcium & Magnesium Tablets", "Medicine", "Monthly"),
    ("Electrolyte Rehydration Sachet", "Medicine", "As Needed"),
    ("Antibiotic Skin Ointment", "Medicine", "As Needed"),
    ("Hydrocortisone Anti-Itch Cream", "Medicine", "As Needed"),
    ("Antifungal Cream (Clotrimazole)", "Medicine", "As Needed"),
    ("Burn Soothing Gel (Silver Sulfadiazine)", "Medicine", "As Needed"),
    ("Calamine Skin Lotion", "Medicine", "As Needed"),
    ("Povidone-Iodine Antiseptic Solution", "Medicine", "Quarterly"),
    ("Hydrogen Peroxide (Medical)", "Medicine", "Quarterly"),
    ("Surgical Spirit (70% Isopropyl)", "Medicine", "Monthly"),
    ("Sterile Gauze Pads & Roll", "Medicine", "As Needed"),
    ("Elastic Crepe Bandage", "Medicine", "As Needed"),
    ("Medical Micropore Tape", "Medicine", "As Needed"),
    ("Lubricating Eye Drops", "Medicine", "As Needed"),
    ("Ear Wax / Soothing Ear Drops", "Medicine", "As Needed"),
    ("Asthma Inhaler Refill", "Medicine", "Monthly"),
    ("Digital Fever Thermometer", "Medicine", "As Needed"),
    ("Blood Pressure / Glucose Test Strips", "Medicine", "Monthly"),
]

assert len(DEFAULT_PRODUCTS) == 500, len(DEFAULT_PRODUCTS)
assert len({n.casefold() for n, _, _ in DEFAULT_PRODUCTS}) == 500

_DEFAULT_MAP = {n.casefold(): {"name": n, "category": c, "cadence": k} for n, c, k in DEFAULT_PRODUCTS}


def default_product_dicts() -> list[dict]:
    return [{"name": n, "category": c, "cadence": k} for n, c, k in DEFAULT_PRODUCTS]


def strip_static_products(data: dict) -> dict:
    """Exclude unmodified built-in products when storing to Redis or sending over sync."""
    out = dict(data)
    out["products"] = [
        p for p in data.get("products", [])
        if _DEFAULT_MAP.get(str(p.get("name", "")).casefold()) != p
    ]
    return out


def with_static_products(data: dict) -> dict:
    """Restore built-in products locally in memory alongside custom/edited ones."""
    out = dict(data)
    existing = list(data.get("products", []))
    have = {str(p.get("name", "")).casefold() for p in existing}
    out["products"] = existing + [
        {"name": n, "category": c, "cadence": k}
        for n, c, k in DEFAULT_PRODUCTS
        if n.casefold() not in have
    ]
    return out


def flatten(data: dict) -> dict:
    """{(kind, key): record}. Each ticked habit day is its own record."""
    records = {}
    for kind, field in LISTS.items():
        for item in data.get(kind, []):
            key = str(item[field])
            records[(kind, key.casefold() if kind == "products" else key)] = item
    for habit in data.get("habits", []):
        records[("habits", habit)] = habit
    for month, record in data.get("months", {}).items():
        for habit, days in record.get("habit_days", {}).items():
            for day in days:
                records[("habit_day", SEP.join((month, habit, str(day))))] = True
        for name, value in record.items():
            if name != "habit_days":
                records[("month_field", SEP.join((month, name)))] = value
    return records


def unflatten(records: dict, template: dict) -> dict:
    """Rebuild the app's data. Unknown top-level fields are carried over from `template`."""
    data = {k: copy.deepcopy(v) for k, v in template.items()
            if k not in LISTS and k not in ("habits", "months")}
    for kind in LISTS:
        data[kind] = []
    data["habits"], data["months"] = [], {}
    for (kind, key), value in records.items():
        value = copy.deepcopy(value)
        if kind in LISTS or kind == "habits":
            data[kind].append(value)
        else:
            parts = key.split(SEP)
            month = data["months"].setdefault(parts[0], {"habit_days": {}})
            if kind == "habit_day":
                month["habit_days"].setdefault(parts[1], []).append(int(parts[2]))
            else:
                month[parts[1]] = value
    for month in data["months"].values():
        for days in month["habit_days"].values():
            days.sort()
    trips = {t["id"] for t in data["trips"]}
    for item in data["shopping_items"]:
        if item.get("trip_id") and item["trip_id"] not in trips:
            item["trip_id"] = None
    return data


def _put(records: dict, key, value):
    if value is None:
        records.pop(key, None)
    else:
        records[key] = copy.deepcopy(value)


def diff(base: dict, local: dict) -> list[dict]:
    """What a device needs to send."""
    old, new = flatten(base), flatten(local)
    return [{"kind": k[0], "key": k[1], "base": copy.deepcopy(old.get(k)), "new": copy.deepcopy(new.get(k))}
            for k in list(old) + [k for k in new if k not in old] if old.get(k) != new.get(k)]


def apply_changes(server: dict, changes: list[dict]) -> tuple[dict, list[dict]]:
    """Server side. Returns (new data, conflicts). Conflicting records are left as they were."""
    records, conflicts = flatten(server), []
    for change in changes:
        key = (change["kind"], change["key"])
        current = records.get(key)
        if current == change["new"]:
            continue
        if current == change["base"]:
            _put(records, key, change["new"])
        else:
            conflicts.append({"kind": key[0], "key": key[1],
                              "mine": copy.deepcopy(change["new"]), "theirs": copy.deepcopy(current)})
    return unflatten(records, server), conflicts


def finish_sync(base: dict, sent: dict, local_now: dict, server: dict, conflicts: list[dict]):
    """Device side, after the server replies. Returns the new (base, local)."""
    old, was_sent, now, remote = map(flatten, (base, sent, local_now, server))
    clashed = {(c["kind"], c["key"]) for c in conflicts}
    new_base, new_local = dict(remote), dict(remote)
    for key in set(old) | set(was_sent) | set(now) | set(remote):
        edited_meanwhile = now.get(key) != was_sent.get(key)
        if key in clashed:
            _put(new_local, key, now.get(key))
            _put(new_base, key, old.get(key))
        elif edited_meanwhile:
            _put(new_local, key, now.get(key))
            _put(new_base, key, was_sent.get(key) if remote.get(key) == was_sent.get(key) else old.get(key))
    return unflatten(new_base, server), unflatten(new_local, server)


def clean_http_url(url) -> str:
    text = str(url or "").strip()
    if not text:
        return ""
    if not (text.startswith("https://") or text.startswith("http://")):
        raise ValueError("URL must start with https:// or http://")
    return text[:500]


def normalize_market_entry(
    payload: dict,
    display_name: str,
    entry_id: str,
    today_iso: str,
    owner_uid: str | None = None,
) -> dict:
    if not isinstance(payload, dict):
        raise ValueError("Invalid price entry")
    product = str(payload.get("product") or "").strip()[:100]
    if not product:
        raise ValueError("Choose or enter a product")
    brand = str(payload.get("brand") or "").strip()[:60]
    store_name = str(payload.get("store") or "").strip()[:80]
    if not store_name:
        raise ValueError("Enter a store or market name")
    try:
        qty = float(payload.get("qty") or 0)
        price = float(payload.get("price") or -1)
    except (TypeError, ValueError):
        raise ValueError("Enter a valid quantity and price")
    if qty <= 0 or price < 0:
        raise ValueError("Quantity must be above 0 and price cannot be negative")
    unit = str(payload.get("unit") or "unit(s)").strip()
    if unit not in UNITS:
        unit = "unit(s)"
    anonymous = bool(payload.get("anonymous"))
    entry_date = str(payload.get("date") or today_iso).strip()[:10] or today_iso
    entry = {
        "id": entry_id,
        "product": product,
        "brand": brand,
        "qty": qty,
        "unit": unit,
        "store": store_name,
        "price": price,
        "display_name": "Anonymous" if anonymous else (str(display_name or "Member").strip()[:40] or "Member"),
        "date": entry_date,
        "anonymous": anonymous,
    }
    if owner_uid:
        entry["owner_uid"] = str(owner_uid)
    return entry


def normalize_ad(payload: dict, ad_id: str, now_iso: str) -> dict:
    if not isinstance(payload, dict):
        raise ValueError("Invalid ad")
    title = str(payload.get("title") or "").strip()[:80]
    description = str(payload.get("description") or "").strip()[:220]
    sponsor = str(payload.get("sponsor") or "").strip()[:60]
    if not title or not description or not sponsor:
        raise ValueError("Title, description, and sponsor / store name are required")
    return {
        "id": ad_id,
        "title": title,
        "description": description,
        "sponsor": sponsor,
        "link_url": clean_http_url(payload.get("link_url")),
        "image_url": clean_http_url(payload.get("image_url")),
        "active": bool(payload.get("active", True)),
        "updated": now_iso,
    }


DEFAULT_SETUP_GUIDE = (
    "1. Android App (APK)\n"
    "- Download the latest Maze APK from our official release portal.\n"
    "- Open the downloaded .apk file and allow 'Install unknown apps' for your browser/files app if prompted.\n"
    "- Sign in once while online; after that, Maze works offline and syncs automatically.\n\n"
    "2. Windows App / Installer\n"
    "- Install Maze from the Microsoft Store or Maze-Setup.exe release package.\n"
    "- Sign in with your existing account to sync purchases, planner, and market prices.\n\n"
    "3. Web & Installable PWA (iPhone / iPad / Chrome / Edge)\n"
    "- Open Maze on the web and tap 'Install App' (or Share -> Add to Home Screen in iOS Safari).\n"
    "- Changes cache locally right away and sync cleanly with all your devices.\n\n"
    "4. Offline Mode & Sync\n"
    "- Every purchase, habit tick, and shopping item saves to your device immediately.\n"
    "- When you reconnect, changes sync automatically. If two devices edit the same record, Maze lets you choose which to keep."
)

DEFAULT_PRIVACY_POLICY = (
    "Maze® (Nyumba Yangu), operated by Maze Technologies Limited (P.O. Box 00100, Nairobi, Kenya), respects your privacy and complies with the Kenya Data Protection Act, 2019, as well as Google Play and Apple App Store data safety standards.\n\n"
    "1. Data Controller & Contact\n"
    "- Company: Maze Technologies Limited, P.O. Box 00100, Nairobi, Kenya\n"
    "- Privacy & Support Email: mazeverif@gmail.com | Phone / WhatsApp: 0702 708 683\n\n"
    "2. What Data We Collect\n"
    "- Account Details: Username and verified email address for account security, 6-digit verification codes, and password recovery.\n"
    "- User-Inputted Household Records: Your private product catalog, purchase logs, depletion dates, shopping trips/items, habit check-ins, and support messages.\n"
    "- Optional Community Market Prices: Store prices you explicitly choose to share on the Market Prices tab (which may be posted as Anonymous).\n\n"
    "3. How Your Data Is Stored & Protected\n"
    "- Offline-First Storage: Records save locally on your device so the app works without internet.\n"
    "- Encrypted Cloud Sync: Your household ledger synchronizes securely across your authorized Web, Android, and Windows devices with cryptographic password protection.\n"
    "- Private Isolation: Your household inventory and purchase records belong solely to your account and are never visible to other household members.\n\n"
    "4. No Sale of Personal Data\n"
    "- Maze Technologies Limited does NOT sell, rent, or trade your personal information or household purchase data to any third parties, advertisers, or data brokers.\n\n"
    "5. Your Rights & Account Deletion\n"
    "- Access & Portability: View your records anytime or export A4 PDF expenditure statements directly from the app.\n"
    "- Permanent Deletion: You may permanently delete your account and all synced cloud and device data in-app (Account -> Delete Account & Cloud Data) or by emailing mazeverif@gmail.com."
)

DEFAULT_TERMS_OF_SERVICE = (
    "Maze® (Nyumba Yangu) — Terms of Service & End-User License Agreement (EULA)\n"
    "Effective: 2026  |  Maze Technologies Limited, P.O. Box 00100, Nairobi, Kenya\n\n"
    "1. License Grant\n"
    "- Maze Technologies Limited grants you a personal, non-exclusive, non-transferable, revocable license to install and use the Maze® application across Web, Android, and Windows solely for lawful personal or household inventory and expense tracking.\n\n"
    "2. User Responsibilities\n"
    "- Account Security: You are responsible for safeguarding your password, verification codes, and signed-in devices.\n"
    "- Accuracy of Records: You are solely responsible for the accuracy of purchase records, household budgets, and any optional community market prices you choose to share. Misleading, spam, or unlawful submissions are prohibited.\n\n"
    "3. Service Availability & Liability Disclaimer\n"
    "- While Maze® provides offline storage and cloud-synced backups across devices, the service is provided on an 'as is' and 'as available' basis without warranties of uninterrupted availability.\n"
    "- Maze Technologies Limited is not liable for household budgeting, spending, or financial decisions made using the app, nor for loss of unsynced local records caused by device damage, uninstallation, or loss prior to cloud synchronization.\n\n"
    "4. Termination & Governing Law\n"
    "- You may stop using Maze® and permanently delete your account and data at any time via Account settings.\n"
    "- These Terms are governed by the laws of the Republic of Kenya. © 2026 Maze Technologies Limited. All rights reserved."
)

DEFAULT_AD_POLICY = (
    "Maze® Advertising Standards:\n\n"
    "- Clearly Labelled: Every promotional card carries a clear 'Sponsored' label and the sponsor's store name.\n"
    "- Zero Pop-Ups or Interstitials: Maze® never displays full-screen popups, auto-playing video/audio, or flashing banners.\n"
    "- No Behavioral Tracking: Ads are static community promotions managed by the Admin; Maze® does not track or sell your personal purchases for ad targeting.\n"
    "- Prohibited Content: Fraudulent offers, misleading pricing, adult content, gambling, tobacco/alcohol promotions, and unverified medical claims are strictly prohibited."
)


def default_policies() -> dict:
    return {
        "setup_guide": DEFAULT_SETUP_GUIDE,
        "privacy_policy": DEFAULT_PRIVACY_POLICY,
        "terms_of_service": DEFAULT_TERMS_OF_SERVICE,
        "ad_policy": DEFAULT_AD_POLICY,
        "latest_android_version": APP_VERSION,
        "android_download_url": DEFAULT_DOWNLOAD_URL,
        "updated": "",
    }


def parse_version(ver: str) -> tuple[int, ...]:
    nums = []
    for part in str(ver or "").strip().lstrip("vV").split("."):
        digits = "".join(ch for ch in part if ch.isdigit())
        nums.append(int(digits) if digits else 0)
    return tuple(nums) or (0,)


def is_newer_version(latest: str, current: str = APP_VERSION) -> bool:
    a, b = parse_version(latest), parse_version(current)
    width = max(len(a), len(b))
    a = a + (0,) * (width - len(a))
    b = b + (0,) * (width - len(b))
    return a > b


def normalize_policies(payload: dict, now_iso: str) -> dict:
    if not isinstance(payload, dict):
        raise ValueError("Invalid policies payload")
    base = default_policies()
    setup = str(payload.get("setup_guide") or base["setup_guide"]).strip()[:8000]
    privacy = str(payload.get("privacy_policy") or base["privacy_policy"]).strip()[:8000]
    terms = str(payload.get("terms_of_service") or base["terms_of_service"]).strip()[:8000]
    ad_pol = str(payload.get("ad_policy") or base["ad_policy"]).strip()[:8000]
    ver = str(payload.get("latest_android_version") or base["latest_android_version"]).strip().lstrip("vV")[:24]
    if not ver or not any(ch.isdigit() for ch in ver):
        raise ValueError("Enter a valid version number such as 1.0.2")
    url = clean_http_url(payload.get("android_download_url") or base["android_download_url"])
    if not url:
        raise ValueError("Enter a valid Android download URL starting with https://")
    return {
        "setup_guide": setup,
        "privacy_policy": privacy,
        "terms_of_service": terms,
        "ad_policy": ad_pol,
        "latest_android_version": ver,
        "android_download_url": url,
        "updated": now_iso,
    }


def resolve(base: dict, local: dict, conflict: dict, keep: str):
    """Apply the person's choice ('mine' or 'theirs'). Returns the new (base, local)."""
    if keep not in ("mine", "theirs"):
        raise ValueError("keep must be 'mine' or 'theirs'")
    key = (conflict["kind"], conflict["key"])
    old, now = flatten(base), flatten(local)
    _put(old, key, conflict["theirs"])
    if keep == "theirs":
        _put(now, key, conflict["theirs"])
    return unflatten(old, base), unflatten(now, local)
