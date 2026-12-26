'use strict';

const { db } = require('./pg');
const { hashPassword } = require('./auth');

// Dates are kept as UTC text ("2026-12-24 09:45:00"), which is also Senegal's local time
const NOW = "to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS')";

function slugify(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'item';
}

const SCHEMA = `
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'admin',
      created_at TEXT NOT NULL DEFAULT (${NOW})
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at BIGINT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (${NOW}),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      name TEXT NOT NULL,
      name_es TEXT DEFAULT '',
      slug TEXT UNIQUE NOT NULL,
      description TEXT DEFAULT '',
      description_es TEXT DEFAULT '',
      image_url TEXT DEFAULT '',
      parent_id INTEGER DEFAULT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (${NOW}),
      FOREIGN KEY (parent_id) REFERENCES categories(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      name TEXT NOT NULL,
      name_es TEXT DEFAULT '',
      slug TEXT UNIQUE NOT NULL,
      category_id INTEGER DEFAULT NULL,
      subcategory_id INTEGER DEFAULT NULL,
      price_xof INTEGER NOT NULL DEFAULT 0,
      compare_price_xof INTEGER DEFAULT NULL,
      description TEXT DEFAULT '',
      description_es TEXT DEFAULT '',
      stock INTEGER NOT NULL DEFAULT 0,
      sku TEXT DEFAULT '',
      image_url TEXT DEFAULT '',
      gallery_json TEXT NOT NULL DEFAULT '[]',
      specs_json TEXT NOT NULL DEFAULT '[]',
      is_featured INTEGER NOT NULL DEFAULT 0,
      is_new INTEGER NOT NULL DEFAULT 0,
      is_offer INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (${NOW}),
      updated_at TEXT NOT NULL DEFAULT (${NOW}),
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL,
      FOREIGN KEY (subcategory_id) REFERENCES categories(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS delivery_zones (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      name TEXT NOT NULL,
      name_es TEXT DEFAULT '',
      areas TEXT DEFAULT '',
      fee_xof INTEGER NOT NULL DEFAULT 0,
      free_above_xof INTEGER DEFAULT NULL,
      estimated_time TEXT DEFAULT '',
      estimated_time_es TEXT DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS payment_methods (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      name_es TEXT DEFAULT '',
      name_en TEXT DEFAULT '',
      details_fr TEXT DEFAULT '',
      details_es TEXT DEFAULT '',
      details_en TEXT DEFAULT '',
      countries_json TEXT NOT NULL DEFAULT '[]',
      requires_ref INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (${NOW}),
      updated_at TEXT NOT NULL DEFAULT (${NOW})
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      order_number TEXT UNIQUE NOT NULL,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      customer_email TEXT DEFAULT '',
      lang TEXT NOT NULL DEFAULT 'fr',
      zone_id INTEGER DEFAULT NULL,
      zone_name TEXT DEFAULT '',
      country_code TEXT NOT NULL DEFAULT 'SN',
      address TEXT NOT NULL,
      city TEXT DEFAULT 'Dakar',
      notes TEXT DEFAULT '',
      payment_method TEXT NOT NULL,
      payment_method_name TEXT DEFAULT '',
      payment_status TEXT NOT NULL DEFAULT 'pending',
      payment_ref TEXT DEFAULT '',
      order_status TEXT NOT NULL DEFAULT 'pending',
      subtotal_xof INTEGER NOT NULL DEFAULT 0,
      delivery_fee_xof INTEGER NOT NULL DEFAULT 0,
      total_xof INTEGER NOT NULL DEFAULT 0,
      items_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (${NOW}),
      updated_at TEXT NOT NULL DEFAULT (${NOW}),
      FOREIGN KEY (zone_id) REFERENCES delivery_zones(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS contact_messages (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      subject TEXT DEFAULT '',
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new',
      created_at TEXT NOT NULL DEFAULT (${NOW})
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS login_attempts (
      address TEXT PRIMARY KEY,
      count INTEGER NOT NULL DEFAULT 0,
      until BIGINT NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS sidjong_meta (version INTEGER NOT NULL);
`;

// Supabase publishes the "public" schema through its own web API. Row level security
// with no policies closes that door; this server connects as owner and is not affected.
const LOCK_DOWN = ['users', 'sessions', 'categories', 'products', 'delivery_zones', 'payment_methods', 'orders', 'contact_messages', 'settings', 'login_attempts', 'sidjong_meta']
  .map((t) => `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;`)
  .join('\n');

// Tables added after the first release; safe to run on every start
const MIGRATIONS = `
    CREATE TABLE IF NOT EXISTS rate_limits (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL DEFAULT 0,
      reset_at BIGINT NOT NULL
    );
    ALTER TABLE rate_limits ENABLE ROW LEVEL SECURITY;
`;

// The store's real contact details replace the first-release placeholders.
// Only values still equal to the placeholder change, so edits made in the admin panel are kept.
const PLACEHOLDER_UPDATES = [
  ['whatsapp_number', '221770000000', '221785961479'],
  ['phone_display', '+221 77 000 00 00', '+221 78 596 14 79'],
  ['wave_number', '+221 77 000 00 00', '+221 78 596 14 79'],
  ['orange_money_number', '+221 77 000 00 00', '+221 78 596 14 79'],
  ['instagram_url', 'https://instagram.com/sidjong.sn', 'https://www.instagram.com/sidjongstore'],
  ['tiktok_url', 'https://tiktok.com/@sidjong.sn', 'https://www.tiktok.com/@sidjong.store'],
  ['facebook_url', 'https://facebook.com/sidjong.sn', ''],
];

async function replacePlaceholderSettings() {
  const rows = PLACEHOLDER_UPDATES.map(() => '(?, ?, ?)').join(', ');
  await db.prepare(`
    UPDATE settings AS s SET value = v.next
    FROM (VALUES ${rows}) AS v(key, old, next)
    WHERE s.key = v.key AND s.value = v.old
  `).run(...PLACEHOLDER_UPDATES.flat());
}

// English columns and starting texts (French stays the fallback)
const ENGLISH = {
  'accessoires-mobiles': 'Mobile accessories', informatique: 'Computing', 'maison-cuisine': 'Home & kitchen', 'autres-produits': 'Other products',
  'coques-protection': 'Cases & protection', 'chargeurs-cables': 'Chargers & cables', 'audio-ecouteurs': 'Audio & earphones', 'batteries-externes': 'Power banks',
  'claviers-souris': 'Keyboards & mice', 'hubs-adaptateurs': 'Hubs & adapters', 'stockage-usb': 'USB storage', 'cuisine-pratique': 'Handy kitchen', 'enceintes-lifestyle': 'Speakers & lifestyle',
};
const ENGLISH_SETTINGS = {
  tagline_en: 'Shop • Save time • With total confidence',
  address_en: 'Dakar, Senegal — Delivery nationwide',
  hours_en: 'Mon - Sat: 09:00 - 20:00 · Sun: 10:00 - 17:00',
  hero_badge_en: 'Express delivery in Dakar & all over Senegal',
  hero_title_en: 'Tech & everyday essentials, delivered fast',
  hero_subtitle_en: 'Mobile, computing and home essentials chosen to last. Pay easily with Wave, Orange Money or on delivery.',
  hero_cta_en: 'Explore the shop',
  promo_bar_en: 'FREE delivery in Dakar from 15,000 FCFA · Wave, Orange Money & cash on delivery',
};

async function addEnglish() {
  const done = await db.prepare("SELECT 1 AS ok FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'delivery_zones' AND column_name = 'estimated_time_en'").get();
  if (done) return;
  await db.tx(async (t) => {
    await t.exec('SELECT pg_advisory_xact_lock(727001)');
    for (const [table, fields] of [['categories', ['name', 'description']], ['products', ['name', 'description']], ['delivery_zones', ['name', 'estimated_time']]]) {
      for (const f of fields) await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${f}_en TEXT DEFAULT ''`);
    }
    for (const [slug, name] of Object.entries(ENGLISH)) await t.prepare('UPDATE categories SET name_en = ? WHERE slug = ?').run(name, slug);
    for (const [key, value] of Object.entries(ENGLISH_SETTINGS)) await t.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING').run(key, value);
  });
}

// Phase 2 of the brief: five main categories and the new slogan. Runs once;
// afterwards the owner can rename, hide or delete anything in the admin panel.
// [slug, fr, es, en, image, subcategories as [slug, fr, es, en]]
const MAIN_CATEGORIES = [
  ['accessoires-mobiles', 'Tech & Mobiles', 'Tecnología y móviles', 'Tech & Mobile', null, [
    ['accessoires-informatiques', 'Accessoires informatiques', 'Accesorios informáticos', 'Computer accessories'],
    ['gadgets', 'Gadgets', 'Gadgets', 'Gadgets']]],
  ['maison-cuisine', 'Maison', 'Hogar', 'Home', null, [
    ['rangement', 'Rangement', 'Organización', 'Storage & organisation'],
    ['decoration', 'Décoration', 'Decoración', 'Decoration']]],
  ['auto', 'Auto', 'Coches', 'Car', '/images/cat-cars.svg', [
    ['supports-voiture', 'Supports téléphone', 'Soportes para móvil', 'Phone holders'],
    ['chargeurs-voiture', 'Chargeurs voiture', 'Cargadores de coche', 'Car chargers'],
    ['entretien-auto', 'Rangement & nettoyage', 'Organización y limpieza', 'Organisers & cleaning']]],
  ['hommes-femmes', 'Hommes & Femmes', 'Hombres y mujeres', 'Men & Women', '/images/cat-people.svg', [
    ['mode', 'Mode & accessoires', 'Moda y accesorios', 'Fashion & accessories'],
    ['soins', 'Soin personnel', 'Cuidado personal', 'Personal care']]],
  ['education', 'Éducation', 'Educación', 'Education', '/images/cat-education.svg', [
    ['papeterie', 'Papeterie', 'Papelería', 'Stationery'],
    ['etudes', 'Accessoires d’étude', 'Accesorios de estudio', 'Study accessories']]],
  ['sports', 'Sports', 'Deportes', 'Sports', '/images/cat-sports.png', [
    ['fitness', 'Fitness', 'Fitness', 'Fitness'],
    ['plein-air', 'Plein air', 'Aire libre', 'Outdoor']]],
];

const SPORTS_DESCRIPTION = [
  'Fitness, yoga, football et accessoires de plein air pour rester en forme partout au Sénégal.',
  'Fitness, yoga, fútbol y accesorios de aire libre para mantenerte en forma.',
  'Fitness, yoga, football and outdoor gear to stay active anywhere.',
];

// Photo covers and descriptions for the main categories that were still using pictograms
const CATEGORY_COVERS = [
  ['auto', '/images/cat-cars.png',
    'Supports téléphone, chargeurs voiture et accessoires de rangement et nettoyage pour votre voiture.',
    'Soportes para móvil, cargadores de coche y accesorios de organización y limpieza para tu coche.',
    'Phone holders, car chargers and organiser and cleaning accessories for your car.'],
  ['hommes-femmes', '/images/cat-people.png',
    'Mode, sacs, accessoires et soins personnels sélectionnés pour hommes et femmes.',
    'Moda, bolsos, accesorios y cuidado personal seleccionados para hombres y mujeres.',
    'Fashion, bags, accessories and personal care selected for men and women.'],
  ['education', '/images/cat-education.png',
    'Papeterie et accessoires d’étude pratiques pour les élèves et étudiants.',
    'Papelería y accesorios de estudio prácticos para estudiantes.',
    'Practical stationery and study accessories for pupils and students.'],
];

// One-time fill of the categories that opened without products (Sports included)
const CATALOGUE_PRODUCTS = [
  {
    slug: 'ecouteurs-bluetooth-pro-anc', cat: 'accessoires-mobiles', sub: 'audio-ecouteurs',
    img: '/images/prod-earbuds.png', fallback: '/images/cat-mobile.png', sku: 'SDJ-MOB-006',
    price: 12900, compare: 15900, stock: 24, featured: 1, isNew: 1, offer: 1,
    name: 'Écouteurs Bluetooth Pro ANC', name_es: 'Auriculares Bluetooth Pro ANC', name_en: 'Pro ANC Bluetooth Earbuds',
    desc: 'Écouteurs sans fil avec réduction de bruit active, son clair et boîtier de charge compact. Jusqu’à 24 h d’autonomie avec le boîtier, compatibles avec tous les smartphones.',
    desc_es: 'Auriculares inalámbricos con cancelación activa de ruido, sonido nítido y estuche de carga compacto. Hasta 24 h de autonomía con el estuche, compatibles con cualquier smartphone.',
    desc_en: 'Wireless earbuds with active noise cancellation, clear sound and a compact charging case. Up to 24h of listening with the case, compatible with any smartphone.',
    specs: ['Réduction de bruit active (ANC)', 'Autonomie : 6 h + 18 h avec boîtier', 'Bluetooth 5.3 · micro intégré', 'Recharge USB-C rapide'],
    specs_es: ['Cancelación activa de ruido (ANC)', 'Autonomía: 6 h + 18 h con estuche', 'Bluetooth 5.3 · micrófono integrado', 'Carga rápida USB-C'],
    specs_en: ['Active noise cancellation (ANC)', 'Battery: 6h + 18h with case', 'Bluetooth 5.3 · built-in mic', 'Fast USB-C charging'],
  },
  {
    slug: 'sacoche-ordinateur-156-impermeable', cat: 'accessoires-mobiles', sub: 'accessoires-informatiques',
    img: '/images/prod-laptop-sleeve.png', fallback: '/images/cat-mobile.png', sku: 'SDJ-MOB-007',
    price: 9900, compare: 12500, stock: 18, featured: 0, isNew: 0, offer: 1,
    name: 'Sacoche Ordinateur 15,6" Imperméable', name_es: 'Funda Portátil 15,6" Impermeable', name_en: '15.6" Waterproof Laptop Case',
    desc: 'Housse matelassée imperméable avec poche zippée pour chargeur et accessoires. Protège votre ordinateur portable des chocs et des éclaboussures au quotidien.',
    desc_es: 'Funda acolchada impermeable con bolsillo con cremallera para cargador y accesorios. Protege tu portátil de golpes y salpicaduras cada día.',
    desc_en: 'Waterproof padded sleeve with a zipped pocket for charger and accessories. Protects your laptop from knocks and everyday splashes.',
    specs: ['Taille : 15 à 15,6 pouces', 'Tissu imperméable renforcé', 'Poche avant zippée', 'Doublure antichoc polaire'],
    specs_es: ['Talla: 15 a 15,6 pulgadas', 'Tejido impermeable reforzado', 'Bolsillo frontal con cremallera', 'Forro polar antigolpes'],
    specs_en: ['Fits 15 to 15.6 inch laptops', 'Reinforced waterproof fabric', 'Zipped front pocket', 'Shock-absorbing fleece lining'],
  },
  {
    slug: 'tripede-selfie-stabilisateur-compact', cat: 'accessoires-mobiles', sub: 'gadgets',
    img: '/images/prod-tripod.png', fallback: '/images/cat-mobile.png', sku: 'SDJ-MOB-008',
    price: 13500, compare: null, stock: 16, featured: 0, isNew: 1, offer: 0,
    name: 'Trépied Selfie & Stabilisateur Compact', name_es: 'Trípode Selfie y Estabilizador Compacto', name_en: 'Compact Selfie Tripod & Stabiliser',
    desc: 'Trépied pliable avec pince téléphone réglable et télécommande Bluetooth amovible. Idéal pour vos vidéos TikTok, cours en ligne et photos de groupe.',
    desc_es: 'Trípode plegable con pinza ajustable para móvil y mando Bluetooth extraíble. Ideal para vídeos, clases en línea y fotos en grupo.',
    desc_en: 'Foldable tripod with adjustable phone clamp and detachable Bluetooth remote. Ideal for videos, online classes and group photos.',
    specs: ['Hauteur réglable jusqu’à 1,2 m', 'Télécommande Bluetooth incluse', 'Rotation 360° portrait & paysage', 'Pliable au format poche'],
    specs_es: ['Altura ajustable hasta 1,2 m', 'Mando Bluetooth incluido', 'Rotación 360° vertical y horizontal', 'Plegable tamaño bolsillo'],
    specs_en: ['Height adjustable up to 1.2 m', 'Bluetooth remote included', '360° portrait & landscape rotation', 'Folds to pocket size'],
  },
  {
    slug: 'montre-connectee-sport-fit-pro', cat: 'accessoires-mobiles', sub: 'gadgets',
    img: '/images/prod-smartwatch.png', fallback: '/images/cat-mobile.png', sku: 'SDJ-MOB-009',
    price: 19900, compare: null, stock: 20, featured: 1, isNew: 1, offer: 0,
    name: 'Montre Connectée Sport Fit Pro', name_es: 'Reloj Inteligente Sport Fit Pro', name_en: 'Sport Fit Pro Smartwatch',
    desc: 'Montre connectée avec suivi d’activité, fréquence cardiaque, notifications et étanchéité IP67. Autonomie de plusieurs jours et bracelet silicone confortable.',
    desc_es: 'Reloj inteligente con seguimiento de actividad, ritmo cardíaco, notificaciones y resistencia al agua IP67. Varios días de batería y correa de silicona cómoda.',
    desc_en: 'Smartwatch with activity tracking, heart-rate monitoring, notifications and IP67 water resistance. Multi-day battery and a comfortable silicone strap.',
    specs: ['Écran couleur tactile 1,85"', 'Suivi pas, calories et sommeil', 'Étanche IP67 · Bluetooth 5.0', 'Autonomie : jusqu’à 7 jours'],
    specs_es: ['Pantalla táctil a color de 1,85"', 'Seguimiento de pasos, calorías y sueño', 'Resistente al agua IP67 · Bluetooth 5.0', 'Batería: hasta 7 días'],
    specs_en: ['1.85" colour touchscreen', 'Steps, calories and sleep tracking', 'IP67 water resistant · Bluetooth 5.0', 'Battery: up to 7 days'],
  },
  {
    slug: 'paniers-rangement-tissu-lot-3', cat: 'maison-cuisine', sub: 'rangement',
    img: '/images/prod-baskets.png', fallback: '/images/cat-home.png', sku: 'SDJ-MAI-004',
    price: 6900, compare: 8900, stock: 34, featured: 0, isNew: 0, offer: 1,
    name: 'Paniers de Rangement Tissu Pliables (Lot de 3)', name_es: 'Cestas de Almacenaje Plegables (Lote de 3)', name_en: 'Foldable Fabric Storage Baskets (Set of 3)',
    desc: 'Trois paniers en tissu épais avec poignées renforcées pour organiser vêtements, linge, jouets ou produits maison. Pliables à plat quand ils ne servent pas.',
    desc_es: 'Tres cestas de tela gruesa con asas reforzadas para organizar ropa, juguetes o productos del hogar. Se pliegan planas cuando no se usan.',
    desc_en: 'Three thick fabric baskets with reinforced handles to organise clothes, towels, toys or household items. Fold flat when not in use.',
    specs: ['Dimensions : 32 × 22 × 26 cm', 'Lot de 3 paniers empilables', 'Poignées latérales renforcées', 'Pliables à plat'],
    specs_es: ['Medidas: 32 × 22 × 26 cm', 'Lote de 3 cestas apilables', 'Asas laterales reforzadas', 'Plegables en plano'],
    specs_en: ['Size: 32 × 22 × 26 cm', 'Set of 3 stackable baskets', 'Reinforced side handles', 'Fold flat for storage'],
  },
  {
    slug: 'guirlande-led-decorative-10m', cat: 'maison-cuisine', sub: 'decoration',
    img: '/images/prod-string-lights.png', fallback: '/images/cat-home.png', sku: 'SDJ-MAI-005',
    price: 5900, compare: null, stock: 40, featured: 0, isNew: 1, offer: 0,
    name: 'Guirlande LED Décorative 10 m Télécommande', name_es: 'Guirnalda LED Decorativa 10 m con Mando', name_en: '10 m Decorative LED String Lights with Remote',
    desc: 'Guirlande lumineuse 100 LED à lumière chaude pour chambre, salon, terrasse ou boutique. Télécommande, 8 modes de clignotement et minuterie intégrée.',
    desc_es: 'Guirnalda luminosa de 100 LED con luz cálida para habitación, salón, terraza o tienda. Mando a distancia, 8 modos de parpadeo y temporizador.',
    desc_en: '100-LED warm white garland for bedrooms, living rooms, terraces or shops. Remote control, 8 flashing modes and built-in timer.',
    specs: ['Longueur : 10 m · 100 LED', 'Lumière chaude 2700 K', 'Télécommande 8 modes', 'Alimentation USB · usage intérieur/extérieur'],
    specs_es: ['Longitud: 10 m · 100 LED', 'Luz cálida 2700 K', 'Mando a distancia 8 modos', 'Alimentación USB · interior/exterior'],
    specs_en: ['10 m long · 100 LEDs', 'Warm white 2700 K', '8-mode remote control', 'USB powered · indoor/outdoor'],
  },
  {
    slug: 'bouilloire-electrique-inox-17l', cat: 'maison-cuisine', sub: 'cuisine-pratique',
    img: '/images/prod-kettle.png', fallback: '/images/cat-home.png', sku: 'SDJ-MAI-006',
    price: 14900, compare: 18900, stock: 15, featured: 0, isNew: 0, offer: 1,
    name: 'Bouilloire Électrique Inox 1,7 L', name_es: 'Hervidor Eléctrico Inox 1,7 L', name_en: '1.7 L Stainless Steel Electric Kettle',
    desc: 'Bouilloire rapide 2200 W en acier inoxydable brossé avec arrêt automatique et protection contre la marche à sec. Parfaite pour le café Touba, le thé ou l’eau chaude.',
    desc_es: 'Hervidor rápido de 2200 W en acero inoxidable cepillado con apagado automático y protección contra marcha en seco. Perfecto para café, té o agua caliente.',
    desc_en: 'Fast 2200 W brushed stainless steel kettle with auto shut-off and boil-dry protection. Perfect for coffee, tea or hot water.',
    specs: ['Capacité : 1,7 L · 2200 W', 'Corps en acier inoxydable', 'Arrêt automatique à ébullition', 'Base rotative 360° sans fil'],
    specs_es: ['Capacidad: 1,7 L · 2200 W', 'Cuerpo de acero inoxidable', 'Apagado automático al hervir', 'Base giratoria 360° inalámbrica'],
    specs_en: ['Capacity: 1.7 L · 2200 W', 'Stainless steel body', 'Automatic boil shut-off', 'Cordless 360° rotating base'],
  },
  {
    slug: 'support-telephone-magnetique-voiture', cat: 'auto', sub: 'supports-voiture',
    img: '/images/prod-car-mount.png', fallback: '/images/cat-cars.png', sku: 'SDJ-AUT-003',
    price: 5500, compare: null, stock: 36, featured: 0, isNew: 1, offer: 0,
    name: 'Support Téléphone Magnétique Voiture', name_es: 'Soporte Magnético para Móvil de Coche', name_en: 'Magnetic Car Phone Mount',
    desc: 'Support magnétique puissant à fixer sur la grille d’aération ou le tableau de bord. Rotation à 360° pour garder votre GPS à portée de vue en toute sécurité.',
    desc_es: 'Soporte magnético potente para la rejilla de ventilación o el salpicadero. Rotación de 360° para ver el GPS con seguridad.',
    desc_en: 'Strong magnetic mount for the air vent or dashboard. 360° rotation keeps your GPS safely in view while driving.',
    specs: ['6 aimants néodyme ultrapuissants', 'Fixation grille d’aération', 'Rotation 360° sur rotule', 'Compatible tous smartphones'],
    specs_es: ['6 imanes de neodimio de alta potencia', 'Fijación a la rejilla del aire', 'Rotación 360° con rótula', 'Compatible con todos los smartphones'],
    specs_en: ['6 ultra-strong neodymium magnets', 'Air vent clip attachment', '360° ball-joint rotation', 'Fits all smartphones'],
  },
  {
    slug: 'chargeur-voiture-65w-usbc', cat: 'auto', sub: 'chargeurs-voiture',
    img: '/images/prod-car-charger.png', fallback: '/images/cat-cars.png', sku: 'SDJ-AUT-004',
    price: 7900, compare: 9900, stock: 32, featured: 0, isNew: 0, offer: 1,
    name: 'Chargeur Voiture 65W USB-C & USB-A', name_es: 'Cargador de Coche 65W USB-C y USB-A', name_en: '65W Car Charger USB-C & USB-A',
    desc: 'Chargeur allume-cigare 65W avec Power Delivery pour recharger rapidement téléphone, tablette ou ordinateur portable. Deux ports et protection contre les surtensions.',
    desc_es: 'Cargador de coche de 65W con Power Delivery para cargar rápido móvil, tableta o portátil. Dos puertos y protección contra sobretensiones.',
    desc_en: '65W car charger with Power Delivery to quickly charge a phone, tablet or laptop. Two ports and surge protection.',
    specs: ['Puissance : 65W Power Delivery', '1× USB-C 65W + 1× USB-A 18W', 'Charge simultanée 2 appareils', 'Protection surtension & surchauffe'],
    specs_es: ['Potencia: 65W Power Delivery', '1× USB-C 65W + 1× USB-A 18W', 'Carga simultánea de 2 equipos', 'Protección contra sobretensión y calor'],
    specs_en: ['Output: 65W Power Delivery', '1× USB-C 65W + 1× USB-A 18W', 'Charge two devices at once', 'Overvoltage & overheat protection'],
  },
  {
    slug: 'aspirateur-voiture-sans-fil-120w', cat: 'auto', sub: 'entretien-auto',
    img: '/images/prod-car-vacuum.png', fallback: '/images/cat-cars.png', sku: 'SDJ-AUT-005',
    price: 19900, compare: 24900, stock: 12, featured: 1, isNew: 1, offer: 1,
    name: 'Aspirateur Voiture Sans Fil 120W', name_es: 'Aspirador para Coche Inalámbrico 120W', name_en: '120W Cordless Car Vacuum',
    desc: 'Aspirateur compact sans fil 120W avec forte aspiration pour sable, miettes et poussière dans la voiture. Livré avec deux embouts et sac de rangement.',
    desc_es: 'Aspirador compacto inalámbrico de 120W con gran succión para arena, migas y polvo en el coche. Incluye dos boquillas y bolsa de transporte.',
    desc_en: 'Compact 120W cordless vacuum with strong suction for sand, crumbs and dust in the car. Includes two nozzles and a carry bag.',
    specs: ['Aspiration 120W · 8500 Pa', 'Batterie amovible 2500 mAh', 'Filtre HEPA lavable', '2 embouts + sac de transport'],
    specs_es: ['Succión 120W · 8500 Pa', 'Batería extraíble de 2500 mAh', 'Filtro HEPA lavable', '2 boquillas + bolsa de transporte'],
    specs_en: ['120W suction · 8500 Pa', 'Removable 2500 mAh battery', 'Washable HEPA filter', '2 nozzles + carry bag'],
  },
  {
    slug: 'sac-bandouliere-urbain-impermeable', cat: 'hommes-femmes', sub: 'mode',
    img: '/images/prod-crossbody.png', fallback: '/images/cat-people.png', sku: 'SDJ-HOM-001',
    price: 11900, compare: null, stock: 22, featured: 0, isNew: 0, offer: 0,
    name: 'Sac Bandoulière Urbain Imperméable', name_es: 'Bolso Bandolera Urbano Impermeable', name_en: 'Urban Waterproof Crossbody Bag',
    desc: 'Sac bandoulière compact en tissu imperméable avec plusieurs compartiments et poche arrière antivol. Sangle réglable pour sorties, voyages et trajets quotidiens.',
    desc_es: 'Bolso bandolera compacto en tejido impermeable con varios compartimentos y bolsillo trasero antirrobo. Correa ajustable para salidas y viajes.',
    desc_en: 'Compact waterproof crossbody bag with several compartments and an anti-theft back pocket. Adjustable strap for outings and daily commutes.',
    specs: ['Tissu imperméable Oxford', 'Compartiment tablette 9"', 'Poche arrière antivol', 'Sangle réglable 70–130 cm'],
    specs_es: ['Tejido impermeable Oxford', 'Compartimento para tableta de 9"', 'Bolsillo trasero antirrobo', 'Correa ajustable 70–130 cm'],
    specs_en: ['Waterproof Oxford fabric', 'Fits a 9" tablet', 'Anti-theft back pocket', 'Adjustable 70–130 cm strap'],
  },
  {
    slug: 'lunettes-soleil-polarisees-uv400', cat: 'hommes-femmes', sub: 'mode',
    img: '/images/prod-sunglasses.png', fallback: '/images/cat-people.png', sku: 'SDJ-HOM-002',
    price: 7900, compare: 9900, stock: 30, featured: 0, isNew: 0, offer: 1,
    name: 'Lunettes de Soleil Polarisées UV400', name_es: 'Gafas de Sol Polarizadas UV400', name_en: 'UV400 Polarised Sunglasses',
    desc: 'Lunettes de soleil légères avec verres polarisés anti-reflets et protection UV400. Monture résistante et étui de transport inclus, idéales sous le soleil de Dakar.',
    desc_es: 'Gafas de sol ligeras con lentes polarizadas antirreflejo y protección UV400. Montura resistente y estuche incluido, ideales para el sol de Dakar.',
    desc_en: 'Lightweight sunglasses with anti-glare polarised lenses and UV400 protection. Durable frame and carry case included, ideal for sunny days.',
    specs: ['Verres polarisés UV400', 'Monture légère TR90', 'Verres catégorie 3', 'Étui rigide + chiffon inclus'],
    specs_es: ['Lentes polarizadas UV400', 'Montura ligera TR90', 'Lentes categoría 3', 'Estuche rígido + paño incluido'],
    specs_en: ['UV400 polarised lenses', 'Lightweight TR90 frame', 'Category 3 lenses', 'Hard case + cloth included'],
  },
  {
    slug: 'tondeuse-barbe-cheveux-3-en-1', cat: 'hommes-femmes', sub: 'soins',
    img: '/images/prod-trimmer.png', fallback: '/images/cat-people.png', sku: 'SDJ-HOM-003',
    price: 16900, compare: 21900, stock: 17, featured: 0, isNew: 1, offer: 1,
    name: 'Tondeuse Barbe & Cheveux Sans Fil 3-en-1', name_es: 'Afeitadora Barba y Pelo Inalámbrica 3 en 1', name_en: '3-in-1 Cordless Beard & Hair Trimmer',
    desc: 'Tondeuse rechargeable avec lames en acier inoxydable, sabot réglable et accessoires de précision pour barbe, cheveux et contours. Autonomie de 120 minutes.',
    desc_es: 'Afeitadora recargable con cuchillas de acero inoxidable, guía ajustable y accesorios de precisión para barba, pelo y contornos. Autonomía de 120 minutos.',
    desc_en: 'Rechargeable trimmer with stainless steel blades, adjustable guide and precision heads for beard, hair and edges. 120-minute runtime.',
    specs: ['Autonomie : 120 minutes', 'Lames acier inoxydable', '3 sabots + lame de précision', 'Recharge USB-C · écran LED'],
    specs_es: ['Autonomía: 120 minutos', 'Cuchillas de acero inoxidable', '3 guías + cuchilla de precisión', 'Carga USB-C · pantalla LED'],
    specs_en: ['120-minute runtime', 'Stainless steel blades', '3 guide combs + precision blade', 'USB-C charging · LED display'],
  },
  {
    slug: 'carnets-pointilles-a5-lot-3', cat: 'education', sub: 'papeterie',
    img: '/images/prod-notebooks.png', fallback: '/images/cat-education.png', sku: 'SDJ-EDU-001',
    price: 4900, compare: null, stock: 45, featured: 0, isNew: 1, offer: 0,
    name: 'Set 3 Carnets Pointillés A5 Couverture Rigide', name_es: 'Set 3 Cuadernos Punteados A5 Tapa Dura', name_en: 'Set of 3 A5 Dotted Hardcover Notebooks',
    desc: 'Trois carnets A5 à pages pointillées, parfaits pour les cours, le bullet journal et les notes. Couverture rigide, élastique de fermeture et papier 120 g/m².',
    desc_es: 'Tres cuadernos A5 con páginas punteadas, perfectos para clases, bullet journal y apuntes. Tapa dura, banda elástica y papel de 120 g/m².',
    desc_en: 'Three A5 dotted-page notebooks, perfect for classes, bullet journaling and notes. Hardcover, elastic closure and 120 gsm paper.',
    specs: ['Format A5 · 120 pages chacun', 'Papier pointillé 120 g/m²', 'Couverture rigide + élastique', 'Lot de 3 coloris navy, blanc, orange'],
    specs_es: ['Formato A5 · 120 páginas cada uno', 'Papel punteado 120 g/m²', 'Tapa dura + banda elástica', 'Lote de 3 colores navy, blanco, naranja'],
    specs_en: ['A5 format · 120 pages each', '120 gsm dotted paper', 'Hardcover + elastic band', 'Set of 3: navy, white, orange'],
  },
  {
    slug: 'stylos-gel-effacables-lot-12', cat: 'education', sub: 'papeterie',
    img: '/images/prod-pens.png', fallback: '/images/cat-education.png', sku: 'SDJ-EDU-002',
    price: 3900, compare: 4900, stock: 50, featured: 0, isNew: 0, offer: 1,
    name: 'Pack 12 Stylos Gel Effaçables Couleurs', name_es: 'Pack 12 Bolígrafos Gel Borrables de Colores', name_en: 'Pack of 12 Erasable Colour Gel Pens',
    desc: 'Douze stylos gel à encre effaçable avec gomme intégrée, en couleurs vives pour surligner, dessiner et prendre des notes proprement.',
    desc_es: 'Doce bolígrafos de gel con tinta borrable y goma integrada, en colores vivos para subrayar, dibujar y tomar apuntes limpiamente.',
    desc_en: 'Twelve gel pens with erasable ink and a built-in eraser, in bright colours for highlighting, drawing and clean note-taking.',
    specs: ['Encre gel effaçable 0,5 mm', '12 couleurs assorties', 'Gomme intégrée au capuchon', 'Prise ergonomique antidérapante'],
    specs_es: ['Tinta gel borrable de 0,5 mm', '12 colores surtidos', 'Goma integrada en la tapa', 'Agarre ergonómico antideslizante'],
    specs_en: ['0.5 mm erasable gel ink', '12 assorted colours', 'Built-in cap eraser', 'Ergonomic non-slip grip'],
  },
  {
    slug: 'lampe-bureau-led-pliable-usb', cat: 'education', sub: 'etudes',
    img: '/images/prod-desk-lamp.png', fallback: '/images/cat-education.png', sku: 'SDJ-EDU-003',
    price: 8900, compare: 11500, stock: 25, featured: 1, isNew: 1, offer: 1,
    name: 'Lampe de Bureau LED Pliable Rechargeable USB', name_es: 'Lámpara de Escritorio LED Plegable Recargable USB', name_en: 'Foldable Rechargeable LED Desk Lamp',
    desc: 'Lampe d’étude LED pliable avec 3 températures de lumière et intensité réglable. Batterie rechargeable USB pour réviser même en cas de coupure de courant.',
    desc_es: 'Lámpara de estudio LED plegable con 3 temperaturas de luz e intensidad regulable. Batería recargable USB para estudiar incluso sin electricidad.',
    desc_en: 'Foldable LED study lamp with 3 colour temperatures and adjustable brightness. USB-rechargeable battery so you can study even during power cuts.',
    specs: ['3 températures de lumière', 'Intensité réglable par tactile', 'Batterie 2000 mAh recharge USB', 'Tête pliable 180° sans éblouissement'],
    specs_es: ['3 temperaturas de luz', 'Intensidad regulable al tacto', 'Batería de 2000 mAh recargable USB', 'Cabezal plegable 180° sin deslumbramiento'],
    specs_en: ['3 light colour temperatures', 'Touch-adjustable brightness', '2000 mAh USB-rechargeable battery', '180° foldable glare-free head'],
  },
  {
    slug: 'tapis-yoga-antiderapant-6mm', cat: 'sports', sub: 'fitness',
    img: '/images/prod-yoga-mat.png', fallback: '/images/cat-sports.png', sku: 'SDJ-SPO-001',
    price: 9900, compare: 12900, stock: 26, featured: 1, isNew: 1, offer: 1,
    name: 'Tapis de Yoga Antidérapant 6 mm', name_es: 'Esterilla de Yoga Antideslizante 6 mm', name_en: '6 mm Non-Slip Yoga Mat',
    desc: 'Tapis épais 6 mm en mousse haute densité pour yoga, pilates et exercices au sol. Surface antidérapante, confortable pour les genoux et livré avec sangle de transport.',
    desc_es: 'Esterilla gruesa de 6 mm de espuma de alta densidad para yoga, pilates y ejercicios en el suelo. Superficie antideslizante, cómoda y con correa de transporte.',
    desc_en: 'Thick 6 mm high-density foam mat for yoga, pilates and floor workouts. Non-slip surface, joint-friendly cushioning and a carry strap included.',
    specs: ['Dimensions : 183 × 61 cm', 'Épaisseur : 6 mm haute densité', 'Surface antidérapante deux faces', 'Sangle de transport incluse'],
    specs_es: ['Medidas: 183 × 61 cm', 'Grosor: 6 mm de alta densidad', 'Superficie antideslizante por ambas caras', 'Correa de transporte incluida'],
    specs_en: ['Size: 183 × 61 cm', 'Thickness: 6 mm high density', 'Non-slip on both sides', 'Carry strap included'],
  },
  {
    slug: 'bandes-resistance-lot-5', cat: 'sports', sub: 'fitness',
    img: '/images/prod-resistance-bands.png', fallback: '/images/cat-sports.png', sku: 'SDJ-SPO-002',
    price: 5900, compare: null, stock: 38, featured: 0, isNew: 0, offer: 0,
    name: 'Kit Bandes de Résistance (Lot de 5)', name_es: 'Kit de Bandas de Resistencia (Lote de 5)', name_en: 'Resistance Bands Kit (Set of 5)',
    desc: 'Cinq bandes élastiques de résistances progressives pour renforcer bras, jambes et fessiers à la maison ou en voyage. Livrées avec sac de transport et guide d’exercices.',
    desc_es: 'Cinco bandas elásticas de resistencia progresiva para tonificar brazos, piernas y glúteos en casa o de viaje. Incluye bolsa y guía de ejercicios.',
    desc_en: 'Five latex bands with progressive resistance to strengthen arms, legs and glutes at home or while travelling. Carry bag and exercise guide included.',
    specs: ['5 niveaux de résistance', 'Latex naturel antidérapant', 'Étirements jusqu’à 2,5 m', 'Sac de transport + guide inclus'],
    specs_es: ['5 niveles de resistencia', 'Látex natural antideslizante', 'Elasticidad hasta 2,5 m', 'Bolsa de transporte + guía incluidas'],
    specs_en: ['5 resistance levels', 'Non-slip natural latex', 'Stretches up to 2.5 m', 'Carry bag + guide included'],
  },
  {
    slug: 'corde-sauter-compteur-digital', cat: 'sports', sub: 'fitness',
    img: '/images/prod-jump-rope.png', fallback: '/images/cat-sports.png', sku: 'SDJ-SPO-003',
    price: 4900, compare: null, stock: 33, featured: 0, isNew: 0, offer: 0,
    name: 'Corde à Sauter avec Compteur Digital', name_es: 'Cuerda para Saltar con Contador Digital', name_en: 'Jump Rope with Digital Counter',
    desc: 'Corde à sauter réglable avec compteur digital pour suivre vos sauts et calories. Roulements fluides et poignées antidérapantes pour un cardio efficace.',
    desc_es: 'Cuerda para saltar ajustable con contador digital para seguir saltos y calorías. Rodamientos suaves y mangos antideslizantes para un cardio eficaz.',
    desc_en: 'Adjustable jump rope with a digital counter to track jumps and calories. Smooth bearings and non-slip handles for effective cardio.',
    specs: ['Longueur réglable jusqu’à 3 m', 'Compteur de sauts et calories', 'Roulements à billes fluides', 'Poignées mousse antidérapantes'],
    specs_es: ['Longitud ajustable hasta 3 m', 'Contador de saltos y calorías', 'Rodamientos de bolas suaves', 'Mangos de espuma antideslizante'],
    specs_en: ['Adjustable length up to 3 m', 'Jump and calorie counter', 'Smooth ball bearings', 'Non-slip foam handles'],
  },
  {
    slug: 'gourde-isotherme-sport-1l', cat: 'sports', sub: 'plein-air',
    img: '/images/prod-sports-bottle.png', fallback: '/images/cat-sports.png', sku: 'SDJ-SPO-004',
    price: 6900, compare: 8500, stock: 40, featured: 0, isNew: 0, offer: 1,
    name: 'Gourde Isotherme Sport 1 L Sans BPA', name_es: 'Botella Isotérmica Deportiva 1 L Sin BPA', name_en: '1 L Insulated Sports Bottle BPA-Free',
    desc: 'Gourde en acier inoxydable double paroi qui garde vos boissons fraîches 24 h ou chaudes 12 h. Bouchon étanche à boucle et housse de transport incluse.',
    desc_es: 'Botella de acero inoxidable de doble pared que mantiene las bebidas frías 24 h o calientes 12 h. Tapa hermética con asa y funda de transporte incluidas.',
    desc_en: 'Double-wall stainless steel bottle that keeps drinks cold for 24h or hot for 12h. Leakproof loop lid and carry sleeve included.',
    specs: ['Capacité : 1 L sans BPA', 'Isolation 24 h froid / 12 h chaud', 'Acier inox 304 double paroi', 'Bouchon étanche à mousqueton'],
    specs_es: ['Capacidad: 1 L sin BPA', 'Aislamiento 24 h frío / 12 h calor', 'Acero inox 304 de doble pared', 'Tapa hermética con mosquetón'],
    specs_en: ['1 L capacity, BPA-free', '24h cold / 12h hot insulation', 'Double-wall 304 stainless steel', 'Leakproof lid with carabiner loop'],
  },
  {
    slug: 'ballon-football-match-pro-taille-5', cat: 'sports', sub: 'plein-air',
    img: '/images/prod-football.png', fallback: '/images/cat-sports.png', sku: 'SDJ-SPO-005',
    price: 7500, compare: null, stock: 28, featured: 0, isNew: 1, offer: 0,
    name: 'Ballon de Football Match Pro Taille 5', name_es: 'Balón de Fútbol Match Pro Talla 5', name_en: 'Match Pro Size 5 Football',
    desc: 'Ballon de football taille 5 cousu à la machine avec revêtement antidérapant et bladder latex pour un rebond régulier. Idéal pour les matchs sur gazon et terrain sec.',
    desc_es: 'Balón de fútbol talla 5 cosido a máquina con revestimiento antideslizante y cámara de látex para un bote regular. Ideal para partidos en césped y tierra.',
    desc_en: 'Size 5 machine-stitched football with a grippy surface and latex bladder for a consistent bounce. Great for matches on grass and dry pitches.',
    specs: ['Taille officielle 5', 'Revêtement PU antidérapant', 'Coutures machine renforcées', 'Bladder latex haute tenue'],
    specs_es: ['Talla oficial 5', 'Revestimiento PU antideslizante', 'Costuras a máquina reforzadas', 'Cámara de látex de alta resistencia'],
    specs_en: ['Official size 5', 'Non-slip PU cover', 'Reinforced machine stitching', 'Durable latex bladder'],
  },
];

// [key, first-release text, new text]: a text the owner has edited is left alone
const SLOGAN = [
  ['tagline_fr', 'Achetez • Gagnez du temps • En toute confiance', 'L’univers des accessoires'],
  ['tagline_es', 'Compra • Ahorra tiempo • Con total confianza', 'El universo de los accesorios'],
  ['tagline_en', 'Shop • Save time • With total confidence', 'The universe of accessories'],
  ['hero_title_fr', 'La tech & le pratique, livrés vite chez vous', 'L’univers des accessoires'],
  ['hero_title_es', 'Tecnología y hogar, directo a tu puerta', 'El universo de los accesorios'],
  ['hero_title_en', 'Tech & everyday essentials, delivered fast', 'The universe of accessories'],
  ['hero_subtitle_fr', 'Accessoires mobiles, informatique et essentiels maison sélectionnés pour durer. Payez facilement avec Wave, Orange Money ou à la livraison.', 'Tech, maison, auto, mode et études : trouvez l’accessoire qu’il vous faut. Payez avec Wave, Orange Money ou à la livraison.'],
  ['hero_subtitle_es', 'Accesorios móviles, informática y esenciales del hogar seleccionados para durar. Paga fácil con Wave, Orange Money o contra entrega.', 'Tecnología, hogar, coche, moda y estudios: encuentra el accesorio que necesitas. Paga con Wave, Orange Money o contra entrega.'],
  ['hero_subtitle_en', 'Mobile, computing and home essentials chosen to last. Pay easily with Wave, Orange Money or on delivery.', 'Tech, home, car, fashion and study: find the accessory you need. Pay with Wave, Orange Money or on delivery.'],
];

async function applyNewCategories() {
  const flag = "SELECT 1 AS ok FROM settings WHERE key = 'brief_categories'";
  if (await db.prepare(flag).get()) return;
  await db.tx(async (t) => {
    await t.exec('SELECT pg_advisory_xact_lock(727001)');
    if (await t.prepare(flag).get()) return;
    const find = (slug) => t.prepare('SELECT id FROM categories WHERE slug = ?').get(slug);
    const add = (slug, fr, es, en, image, parent, order) => t.prepare(
      'INSERT INTO categories (slug, name, name_es, name_en, image_url, parent_id, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (slug) DO NOTHING'
    ).run(slug, fr, es, en, image, parent, order);

    for (const [i, [slug, fr, es, en, image, subs]] of MAIN_CATEGORIES.entries()) {
      if (await find(slug)) {
        await t.prepare('UPDATE categories SET name = ?, name_es = ?, name_en = ?, sort_order = ? WHERE slug = ?').run(fr, es, en, i + 1, slug);
      } else await add(slug, fr, es, en, image || '', null, i + 1);
      const parent = (await find(slug)).id;
      for (const [j, [s, sfr, ses, sen]] of subs.entries()) await add(s, sfr, ses, sen, '', parent, 10 + j);
    }

    // Computing and the speakers move under Tech; products follow and none are deleted
    const tech = await find('accessoires-mobiles');
    const computing = await find('informatique');
    if (computing) {
      await t.prepare('UPDATE products SET category_id = ? WHERE category_id = ?').run(tech.id, computing.id);
      await t.prepare('UPDATE categories SET parent_id = ? WHERE parent_id = ?').run(tech.id, computing.id);
      await t.prepare('UPDATE categories SET is_active = 0 WHERE id = ?').run(computing.id);
    }
    const speakers = await find('enceintes-lifestyle');
    if (speakers) {
      await t.prepare('UPDATE categories SET parent_id = ? WHERE id = ?').run(tech.id, speakers.id);
      await t.prepare('UPDATE products SET category_id = ? WHERE subcategory_id = ?').run(tech.id, speakers.id);
    }
    // "Other products" is hidden only if nothing is left in it
    await t.prepare(`UPDATE categories SET is_active = 0 WHERE slug = 'autres-produits'
      AND NOT EXISTS (SELECT 1 FROM products p WHERE p.category_id = categories.id)`).run();

    for (const [key, old, next] of SLOGAN) await t.prepare('UPDATE settings SET value = ? WHERE key = ? AND value = ?').run(next, key, old);
    await t.prepare("INSERT INTO settings (key, value) VALUES ('brief_categories', '1')").run();
  });
}

// Phase 6: a full shop window. Sports arrives with the other categories that
// opened without products, and every category gets a cover that matches.
async function fillCatalogue() {
  const flag = "SELECT 1 AS ok FROM settings WHERE key = 'full_catalogue_v1'";
  if (await db.prepare(flag).get()) return;
  await db.tx(async (t) => {
    await t.exec('SELECT pg_advisory_xact_lock(727001)');
    if (await t.prepare(flag).get()) return;

    const find = (slug) => t.prepare('SELECT id FROM categories WHERE slug = ?').get(slug);
    const add = (slug, fr, es, en, image, parent, order) => t.prepare(
      'INSERT INTO categories (slug, name, name_es, name_en, image_url, parent_id, sort_order, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, 1) ON CONFLICT (slug) DO NOTHING'
    ).run(slug, fr, es, en, image, parent, order);

    for (const [slug, image, fr, es, en] of CATEGORY_COVERS) {
      await t.prepare('UPDATE categories SET image_url = ?, description = ?, description_es = ?, description_en = ? WHERE slug = ?')
        .run(image, fr, es, en, slug);
    }

    const [sportsSlug, sportsFr, sportsEs, sportsEn, sportsImage, sportsSubs] = MAIN_CATEGORIES.find((c) => c[0] === 'sports');
    await add(sportsSlug, sportsFr, sportsEs, sportsEn, sportsImage, null, MAIN_CATEGORIES.findIndex((c) => c[0] === sportsSlug) + 1);
    await t.prepare('UPDATE categories SET description = ?, description_es = ?, description_en = ?, image_url = ? WHERE slug = ?')
      .run(...SPORTS_DESCRIPTION, sportsImage, sportsSlug);
    const sports = await find(sportsSlug);
    for (const [i, [slug, fr, es, en]] of sportsSubs.entries()) await add(slug, fr, es, en, '', sports.id, 10 + i);

    const insert = t.prepare(`
      INSERT INTO products (
        name, name_es, name_en, slug, category_id, subcategory_id,
        price_xof, compare_price_xof, description, description_es, description_en,
        stock, sku, image_url, gallery_json,
        specs_json, specs_es_json, specs_en_json,
        is_featured, is_new, is_offer, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT (slug) DO NOTHING
    `);
    for (const p of CATALOGUE_PRODUCTS) {
      const cat = await find(p.cat);
      const sub = await find(p.sub);
      if (!cat || !sub) continue;
      await insert.run(
        p.name, p.name_es, p.name_en, p.slug, cat.id, sub.id,
        p.price, p.compare, p.desc, p.desc_es, p.desc_en,
        p.stock, p.sku, p.img, JSON.stringify([p.img, p.fallback]),
        JSON.stringify(p.specs), JSON.stringify(p.specs_es), JSON.stringify(p.specs_en),
        p.featured, p.isNew, p.offer
      );
    }

    await t.prepare("INSERT INTO settings (key, value) VALUES ('full_catalogue_v1', '1')").run();
  });
}

// Phase 3: collections and featured categories
async function addCollections() {
  const done = await db.prepare("SELECT to_regclass('public.collections') IS NOT NULL AS ok").get();
  if (done.ok) return;
  await db.tx(async (t) => {
    await t.exec('SELECT pg_advisory_xact_lock(727001)');
    await t.exec(`
      ALTER TABLE categories ADD COLUMN IF NOT EXISTS is_featured INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE IF NOT EXISTS collections (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        slug TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        name_es TEXT DEFAULT '',
        name_en TEXT DEFAULT '',
        product_ids_json TEXT NOT NULL DEFAULT '[]',
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1
      );
      ALTER TABLE collections ENABLE ROW LEVEL SECURITY;
    `);
  });
}

// Phase 4: markets and payment switches. Only Senegal starts active.
async function addMarkets() {
  const done = await db.prepare("SELECT 1 AS ok FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'delivery_zones' AND column_name = 'country_code'").get();
  if (done) return;
  await db.tx(async (t) => {
    await t.exec('SELECT pg_advisory_xact_lock(727001)');
    await t.exec("ALTER TABLE delivery_zones ADD COLUMN IF NOT EXISTS country_code TEXT NOT NULL DEFAULT 'SN'");
    const defaults = {
      countries_json: JSON.stringify([{ code: 'SN', name: 'Sénégal', currency: 'XOF', active: true }]),
      pay_wave_enabled: '1', pay_orange_money_enabled: '1', pay_cod_enabled: '1',
    };
    for (const [key, value] of Object.entries(defaults)) await t.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING').run(key, value);
  });
}

// Phase 5: payment methods per country, editable from the admin panel, and the
// destination country saved with each order. Runs once; afterwards the owner
// manages the list in the admin panel.
async function addPaymentMethods() {
  const flag = "SELECT 1 AS ok FROM settings WHERE key = 'payment_methods_v1'";
  if (await db.prepare(flag).get()) return;
  await db.tx(async (t) => {
    await t.exec('SELECT pg_advisory_xact_lock(727001)');
    if (await t.prepare(flag).get()) return;
    await t.exec(`
      CREATE TABLE IF NOT EXISTS payment_methods (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        code TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        name_es TEXT DEFAULT '',
        name_en TEXT DEFAULT '',
        details_fr TEXT DEFAULT '',
        details_es TEXT DEFAULT '',
        details_en TEXT DEFAULT '',
        countries_json TEXT NOT NULL DEFAULT '[]',
        requires_ref INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (${NOW}),
        updated_at TEXT NOT NULL DEFAULT (${NOW})
      );
      ALTER TABLE payment_methods ENABLE ROW LEVEL SECURITY;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS country_code TEXT NOT NULL DEFAULT 'SN';
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_method_name TEXT DEFAULT '';
    `);
    const existing = (await t.prepare('SELECT COUNT(*) AS cnt FROM payment_methods').get()).cnt;
    if (!existing) {
      // The countries the owner had switched on so far, or Senegal
      const saved = await t.prepare("SELECT value FROM settings WHERE key = 'countries_json'").get();
      let codes = [];
      try {
        codes = JSON.parse(saved?.value || '[]')
          .filter((c) => c && c.active && /^[A-Z]{2}$/.test(c.code || ''))
          .map((c) => c.code);
      } catch {
        codes = [];
      }
      if (!codes.length) codes = ['SN'];
      const enabled = async (code) => {
        const row = await t.prepare('SELECT value FROM settings WHERE key = ?').get(`pay_${code}_enabled`);
        return (row?.value ?? '1') !== '0';
      };
      const seed = [
        ['wave', 'Wave', 'Wave', 'Wave', 1, 1],
        ['orange_money', 'Orange Money', 'Orange Money', 'Orange Money', 1, 2],
        ['cod', 'Paiement à la livraison', 'Pago contra entrega', 'Cash on delivery', 0, 3],
      ];
      for (const [code, fr, es, en, requiresRef, order] of seed) {
        await t
          .prepare(`
            INSERT INTO payment_methods (code, name, name_es, name_en, countries_json, requires_ref, sort_order, is_active)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .run(code, fr, es, en, JSON.stringify(codes), requiresRef, order, (await enabled(code)) ? 1 : 0);
      }
      // Old orders keep a readable label even if the method is later deleted
      await t.prepare(`
        UPDATE orders SET payment_method_name = CASE payment_method
          WHEN 'wave' THEN 'Wave' WHEN 'orange_money' THEN 'Orange Money' WHEN 'cod' THEN 'Paiement à la livraison'
          ELSE payment_method END
        WHERE COALESCE(payment_method_name, '') = ''
      `).run();
    }
    await t.prepare("INSERT INTO settings (key, value) VALUES ('payment_methods_v1', '1') ON CONFLICT (key) DO NOTHING").run();
  });
}

// Product features in Spanish and English (French stays in specs_json)
async function addSpecLanguages() {
  const done = await db.prepare("SELECT 1 AS ok FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'specs_en_json'").get();
  if (done) return;
  await db.tx(async (t) => {
    await t.exec('SELECT pg_advisory_xact_lock(727001)');
    for (const lang of ['es', 'en']) await t.exec(`ALTER TABLE products ADD COLUMN IF NOT EXISTS specs_${lang}_json TEXT DEFAULT '[]'`);
  });
}

// Free delivery from 15 000 FCFA and the shop's Facebook page. Runs once so later
// admin edits are kept.
const FACEBOOK_URL = 'https://www.facebook.com/people/Sidjong-Sn/61598036221664/';
async function applyStoreUpdates() {
  const flagKey = 'store_updates_2026_12';
  if (await db.prepare('SELECT 1 AS ok FROM settings WHERE key = ?').get(flagKey)) return;
  await db.tx(async (t) => {
    await t.exec('SELECT pg_advisory_xact_lock(727001)');
    if (await t.prepare('SELECT 1 AS ok FROM settings WHERE key = ?').get(flagKey)) return;
    await t.prepare('UPDATE delivery_zones SET free_above_xof = 15000 WHERE free_above_xof IS NOT NULL').run();
    const promos = [
      ['promo_bar_fr', '50 000 FCFA', '15 000 FCFA'],
      ['promo_bar_es', '50.000 FCFA', '15.000 FCFA'],
      ['promo_bar_en', '50,000 FCFA', '15,000 FCFA'],
    ];
    for (const [key, from, to] of promos) {
      await t.prepare('UPDATE settings SET value = REPLACE(value, ?, ?) WHERE key = ? AND value LIKE ?').run(from, to, key, `%${from}%`);
    }
    await t.prepare("UPDATE settings SET value = ? WHERE key = 'facebook_url' AND COALESCE(value, '') = ''").run(FACEBOOK_URL);
    await t.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING').run(flagKey, '1');
  });
}

// Customer language saved with each order, so later status emails match it
async function addOrderLanguage() {
  const done = await db.prepare("SELECT 1 AS ok FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'lang'").get();
  if (done) return;
  await db.tx(async (t) => {
    await t.exec('SELECT pg_advisory_xact_lock(727001)');
    await t.exec("ALTER TABLE orders ADD COLUMN IF NOT EXISTS lang TEXT NOT NULL DEFAULT 'fr'");
  });
}

let ready;

// Creates the tables and starting data the first time the store runs
function initDatabase() {
  ready ||= (async () => {
    const exists = async (q) => (await q.prepare("SELECT to_regclass('public.sidjong_meta') IS NOT NULL AS ok").get()).ok;
    const migrated = async (q) => (await q.prepare("SELECT to_regclass('public.rate_limits') IS NOT NULL AS ok").get()).ok;
    if (!((await exists(db)) && (await migrated(db)))) await db.tx(async (t) => {
      await t.exec('SELECT pg_advisory_xact_lock(727001)');
      if (!(await exists(t))) {
        await t.exec(SCHEMA);
        await t.exec(LOCK_DOWN);
        await seedIfEmpty(t);
        await t.exec('INSERT INTO sidjong_meta (version) VALUES (1)');
      }
      if (!(await migrated(t))) await t.exec(MIGRATIONS);
    });
    await addEnglish();
    await addCollections();
    await addMarkets();
    await addSpecLanguages();
    await addOrderLanguage();
    await addPaymentMethods();
    await applyNewCategories();
    await fillCatalogue();
    await replacePlaceholderSettings();
    await applyStoreUpdates();
  })().catch((err) => {
    ready = undefined; // try again on the next request
    throw err;
  });
  return ready;
}

async function seedIfEmpty(db) {
  // Default admin user
  const userCount = (await db.prepare('SELECT COUNT(*) AS cnt FROM users').get()).cnt;
  if (userCount === 0) {
    const defaultPass = process.env.SIDJONG_ADMIN_PASSWORD || '';
    if (defaultPass.length < 8) throw new Error('Set SIDJONG_ADMIN_PASSWORD (8 characters or more) before the first start');
    await db.prepare('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)').run(
      'admin',
      hashPassword(defaultPass),
      'admin'
    );
  }

  // Default settings
  const defaultSettings = {
    store_name: 'SIDJONG',
    tagline_fr: 'Achetez • Gagnez du temps • En toute confiance',
    tagline_es: 'Compra • Ahorra tiempo • Con total confianza',
    whatsapp_number: '221785961479',
    phone_display: '+221 78 596 14 79',
    email: 'contact@sidjong.sn',
    address_fr: 'Dakar, Sénégal — Livraison dans tout le pays',
    address_es: 'Dakar, Senegal — Envíos a todo el país',
    hours_fr: 'Lun - Sam : 09h00 - 20h00 · Dim : 10h00 - 17h00',
    hours_es: 'Lun - Sáb: 09:00 - 20:00 · Dom: 10:00 - 17:00',
    wave_number: '+221 78 596 14 79',
    wave_name: 'SIDJONG BOUTIQUE',
    orange_money_number: '+221 78 596 14 79',
    orange_money_code: '#144*391#',
    hero_badge_fr: 'Livraison express à Dakar & partout au Sénégal',
    hero_badge_es: 'Envío exprés en Dakar y todo Senegal',
    hero_title_fr: 'La tech & le pratique, livrés vite chez vous',
    hero_title_es: 'Tecnología y hogar, directo a tu puerta',
    hero_subtitle_fr: 'Accessoires mobiles, informatique et essentiels maison sélectionnés pour durer. Payez facilement avec Wave, Orange Money ou à la livraison.',
    hero_subtitle_es: 'Accesorios móviles, informática y esenciales del hogar seleccionados para durar. Paga fácil con Wave, Orange Money o contra entrega.',
    hero_cta_fr: 'Découvrir la boutique',
    hero_cta_es: 'Explorar la tienda',
    promo_bar_fr: 'Livraison GRATUITE à Dakar dès 15 000 FCFA · Paiement Wave, Orange Money & à la livraison',
    promo_bar_es: 'Envío GRATIS en Dakar desde 15.000 FCFA · Pago Wave, Orange Money y contra entrega',
    instagram_url: 'https://www.instagram.com/sidjongstore',
    facebook_url: FACEBOOK_URL,
    tiktok_url: 'https://www.tiktok.com/@sidjong.store',
    currency: 'FCFA',
  };

  const upsertSetting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING');
  for (const [key, value] of Object.entries(defaultSettings)) {
    await upsertSetting.run(key, String(value));
  }

  // Seed categories if empty
  const catCount = (await db.prepare('SELECT COUNT(*) AS cnt FROM categories').get()).cnt;
  if (catCount === 0) {
    const catInsert = db.prepare(`
      INSERT INTO categories (name, name_es, slug, description, description_es, image_url, parent_id, sort_order, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
      RETURNING id
    `);
    const insCat = async (...values) => (await catInsert.run(...values)).lastInsertRowid;

    const cMobile = await insCat(
      'Accessoires Mobiles',
      'Accesorios para móviles',
      'accessoires-mobiles',
      'Coques, chargeurs rapides, câbles, écouteurs, supports et protection écran.',
      'Fundas, cargadores rápidos, cables, auriculares, soportes y protectores.',
      '/images/cat-mobile.png',
      null,
      1
    );

    const cInfo = await insCat(
      'Informatique',
      'Ordenadores e informática',
      'informatique',
      'Souris, claviers, clés USB, adaptateurs, hubs USB-C et accessoires PC.',
      'Ratones, teclados, memorias USB, adaptadores, hubs USB-C y accesorios para portátil.',
      '/images/cat-computers.png',
      null,
      2
    );

    const cHome = await insCat(
      'Maison & Cuisine',
      'Hogar y cocina',
      'maison-cuisine',
      'Petits ustensiles malins, accessoires pratiques et essentiels du quotidien.',
      'Pequeños utensilios, accesorios prácticos y artículos para el día a día.',
      '/images/cat-home.png',
      null,
      3
    );

    const cOthers = await insCat(
      'Autres Produits',
      'Otros productos',
      'autres-produits',
      'Enceintes, gadgets tendance et nouvelles trouvailles ajoutées régulièrement.',
      'Altavoces, gadgets y nuevas categorías flexibles para el futuro.',
      '/images/cat-others.png',
      null,
      4
    );

    // Subcategories
    const sCoques = await insCat('Coques & Protection', 'Fundas y protección', 'coques-protection', '', '', '', cMobile, 1);
    const sChargeurs = await insCat('Chargeurs & Câbles', 'Cargadores y cables', 'chargeurs-cables', '', '', '', cMobile, 2);
    const sAudio = await insCat('Audio & Écouteurs', 'Audio y auriculares', 'audio-ecouteurs', '', '', '', cMobile, 3);
    const sBatteries = await insCat('Batteries Externes', 'Baterías externas', 'batteries-externes', '', '', '', cMobile, 4);
    const sClaviers = await insCat('Claviers & Souris', 'Teclados y ratones', 'claviers-souris', '', '', '', cInfo, 1);
    const sHubs = await insCat('Hubs & Adaptateurs', 'Hubs y adaptadores', 'hubs-adaptateurs', '', '', '', cInfo, 2);
    const sStockage = await insCat('Stockage & Clés USB', 'Almacenamiento USB', 'stockage-usb', '', '', '', cInfo, 3);
    const sCuisine = await insCat('Cuisine pratique', 'Cocina práctica', 'cuisine-pratique', '', '', '', cHome, 1);
    const sEnceintes = await insCat('Enceintes & Lifestyle', 'Altavoces y lifestyle', 'enceintes-lifestyle', '', '', '', cOthers, 1);

    // Seed Products with realistic Senegal FCFA (XOF) prices
    const insProd = db.prepare(`
      INSERT INTO products (
        name, name_es, slug, category_id, subcategory_id,
        price_xof, compare_price_xof, description, description_es,
        stock, sku, image_url, gallery_json, specs_json,
        is_featured, is_new, is_offer, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);

    const products = [
      {
        name: 'Chargeur Rapide GaN 65W + Câble USB-C',
        name_es: 'Cargador Rápido GaN 65W + Cable USB-C',
        slug: 'chargeur-rapide-gan-65w-usbc',
        cat: cMobile,
        sub: sChargeurs,
        price: 14500,
        compare: 18500,
        desc: 'Chargeur compact haute puissance technologie GaN 65W. Rechargez rapidement votre smartphone, tablette ou PC portable USB-C sans surchauffe. Livré avec câble tressé USB-C vers USB-C renforcé de 1,5 m.',
        desc_es: 'Cargador compacto de alta potencia tecnología GaN 65W. Carga rápido tu smartphone, tablet o portátil USB-C sin sobrecalentamiento. Incluye cable trenzado USB-C reforzado de 1,5 m.',
        stock: 28,
        sku: 'SDJ-MOB-001',
        img: '/images/prod-charger-gan.png',
        gallery: ['/images/prod-charger-gan.png', '/images/cat-mobile.png'],
        specs: ['Puissance : 65W Power Delivery 3.0', 'Ports : 2× USB-C + 1× USB-A', 'Câble inclus : USB-C tressé 1,5 m', 'Protection surtension & chaleur'],
        featured: 1,
        isNew: 1,
        offer: 1,
      },
      {
        name: 'Coque Magnétique Matte Navy Pro',
        name_es: 'Funda Magnética Matte Navy Pro',
        slug: 'coque-magnetique-matte-navy-pro',
        cat: cMobile,
        sub: sCoques,
        price: 6500,
        compare: 8500,
        desc: 'Coque antichoc ultra-fine finition mate douce au toucher, anneau magnétique intégré compatible charge sans fil et rebord photo surélevé. Disponible pour iPhone 13, 14, 15 et 16.',
        desc_es: 'Funda antigolpes ultrafina con acabado mate suave al tacto, anillo magnético integrado compatible con carga inalámbrica y borde de cámara elevado. Disponible para iPhone 13, 14, 15 y 16.',
        stock: 42,
        sku: 'SDJ-MOB-002',
        img: '/images/prod-case-magsafe.png',
        gallery: ['/images/prod-case-magsafe.png', '/images/cat-mobile.png'],
        specs: ['Compatibilité : Charge magnétique', 'Matériau : Silicone liquide & polycarbonate', 'Protection coins renforcés 360°', 'Coloris : Bleu Marine SIDJONG'],
        featured: 1,
        isNew: 0,
        offer: 1,
      },
      {
        name: 'Câble USB-C Tressé 100W Orange/Navy',
        name_es: 'Cable USB-C Trenzado 100W Naranja/Navy',
        slug: 'cable-usbc-tresse-100w-orange-navy',
        cat: cMobile,
        sub: sChargeurs,
        price: 4900,
        compare: 6900,
        desc: 'Câble ultra-résistant en nylon tressé bicolore compatible charge rapide Power Delivery 100W et transfert de données haute vitesse. Connecteurs aluminium anti-casse, longueur 1,8 m.',
        desc_es: 'Cable ultrarresistente en nylon trenzado bicolor compatible con carga rápida Power Delivery 100W y transferencia de datos de alta velocidad. Conectores de aluminio reforzado, 1,8 m.',
        stock: 46,
        sku: 'SDJ-MOB-003',
        img: '/images/prod-cable-usbc.png',
        gallery: ['/images/prod-cable-usbc.png', '/images/cat-mobile.png'],
        specs: ['Puissance max : 100W PD (5A)', 'Longueur : 1,8 mètre', 'Gaine : Nylon tressé renforcé', 'Testé 20 000 pliures'],
        featured: 1,
        isNew: 1,
        offer: 1,
      },
      {
        name: 'Batterie Externe 20 000 mAh PD 22.5W',
        name_es: 'Batería Externa 20.000 mAh PD 22.5W',
        slug: 'batterie-externe-20000mah-pd',
        cat: cMobile,
        sub: sBatteries,
        price: 16500,
        compare: null,
        desc: 'Ne tombez plus jamais en panne de batterie. Power bank fine haute capacité 20 000 mAh avec écran LED de pourcentage exact et charge rapide 22.5W pour jusqu’à 4 recharges complètes.',
        desc_es: 'No te quedes sin batería. Power bank delgada de alta capacidad 20.000 mAh con pantalla LED de porcentaje exacto y carga rápida 22.5W para hasta 4 cargas completas.',
        stock: 24,
        sku: 'SDJ-MOB-004',
        img: '/images/prod-powerbank.png',
        gallery: ['/images/prod-powerbank.png', '/images/cat-others.png'],
        specs: ['Capacité : 20 000 mAh réels', 'Sorties : 2× USB-A + 1× USB-C PD', 'Affichage : Écran LED numérique', 'Format fin adapté poche & sac'],
        featured: 1,
        isNew: 1,
        offer: 0,
      },
      {
        name: 'Hub USB-C 7-en-1 Aluminium HDMI 4K',
        name_es: 'Hub USB-C 7-en-1 Aluminio HDMI 4K',
        slug: 'hub-usbc-7-en-1-aluminium',
        cat: cInfo,
        sub: sHubs,
        price: 18000,
        compare: 22000,
        desc: 'Transformez votre ordinateur portable en station complète : HDMI 4K, 3 ports USB 3.0 rapides, charge Power Delivery 100W et lecteurs de cartes SD / microSD en boîtier aluminium brossé.',
        desc_es: 'Convierte tu portátil en una estación completa: HDMI 4K, 3 puertos USB 3.0 rápidos, carga Power Delivery 100W y lectores SD / microSD en aluminio cepillado.',
        stock: 15,
        sku: 'SDJ-INF-001',
        img: '/images/prod-hub-usbc.png',
        gallery: ['/images/prod-hub-usbc.png', '/images/cat-computers.png'],
        specs: ['Vidéo : HDMI 4K @ 30Hz', 'Données : 3× USB 3.0 (5 Gbps)', 'Charge pass-through : 100W PD', 'Compatible Mac, Windows & iPad'],
        featured: 1,
        isNew: 0,
        offer: 1,
      },
      {
        name: 'Pack Clavier + Souris Sans Fil Slim',
        name_es: 'Pack Teclado + Ratón Inalámbrico Slim',
        slug: 'pack-clavier-souris-sans-fil-slim',
        cat: cInfo,
        sub: sClaviers,
        price: 22500,
        compare: null,
        desc: 'Ensemble bureau moderne et silencieux : clavier compact azerty/qwerty réactif et souris ergonomique précise. Un seul récepteur USB plug-and-play et mode double Bluetooth.',
        desc_es: 'Set de oficina moderno y silencioso: teclado compacto de perfil bajo y ratón ergonómico preciso. Un solo receptor USB plug-and-play y modo Bluetooth.',
        stock: 12,
        sku: 'SDJ-INF-002',
        img: '/images/prod-keyboard-mouse.png',
        gallery: ['/images/prod-keyboard-mouse.png', '/images/cat-computers.png'],
        specs: ['Connexion : 2.4 GHz + Bluetooth 5.0', 'Frappe : Touches ciseaux silencieuses', 'Souris : 800 / 1200 / 1600 DPI', 'Batterie longue durée rechargeable'],
        featured: 1,
        isNew: 1,
        offer: 0,
      },
      {
        name: 'Clé USB 3.2 Métal Haute Vitesse 128 Go',
        name_es: 'Memoria USB 3.2 Metal Alta Velocidad 128 GB',
        slug: 'cle-usb-metal-128go',
        cat: cInfo,
        sub: sStockage,
        price: 8500,
        compare: 11000,
        desc: 'Clé USB compacte en alliage métallique résistant aux chocs et à la poussière. Double connectique pratique pour transférer vos fichiers entre téléphone, tablette et ordinateur.',
        desc_es: 'Memoria USB compacta en aleación metálica resistente a golpes y polvo. Doble conector práctico para pasar archivos entre móvil, tablet y ordenador.',
        stock: 35,
        sku: 'SDJ-INF-003',
        img: '/images/cat-computers.png',
        gallery: ['/images/cat-computers.png'],
        specs: ['Capacité : 128 Go', 'Vitesse lecture : jusqu’à 150 Mo/s', 'Boîtier métal anti-choc', 'Garantie 12 mois'],
        featured: 0,
        isNew: 0,
        offer: 1,
      },
      {
        name: 'Mini Blender Portable Rechargeable USB-C',
        name_es: 'Mini Batidora Portátil Recargable USB-C',
        slug: 'mini-blender-portable-rechargeable',
        cat: cHome,
        sub: sCuisine,
        price: 13900,
        compare: 17000,
        desc: 'Préparez vos jus frais, smoothies mangue-bissap et shakes en 40 secondes partout : maison, bureau ou salle de sport. 6 lames inox puissantes, bouteille 420 ml sans BPA.',
        desc_es: 'Prepara zumos frescos, smoothies y batidos en 40 segundos en cualquier lugar: casa, oficina o gimnasio. 6 cuchillas de acero inoxidable, botella 420 ml libre de BPA.',
        stock: 21,
        sku: 'SDJ-MAI-001',
        img: '/images/prod-blender.png',
        gallery: ['/images/prod-blender.png', '/images/cat-home.png'],
        specs: ['Capacité : 420 ml sans BPA', 'Lames : 6 lames acier inox 304', 'Recharge : USB-C (12–15 cycles)', 'Nettoyage facile en 10 secondes'],
        featured: 1,
        isNew: 1,
        offer: 1,
      },
      {
        name: 'Balance de Cuisine Digitale Précision 1g',
        name_es: 'Báscula de Cocina Digital Precisión 1g',
        slug: 'balance-cuisine-digitale-precision',
        cat: cHome,
        sub: sCuisine,
        price: 9500,
        compare: null,
        desc: 'Plateau en acier inoxydable brossé facile à nettoyer, précision au gramme jusqu’à 5 kg, fonction tare instantanée et écran LCD rétroéclairé ultra lisible.',
        desc_es: 'Superficie en acero inoxidable cepillado fácil de limpiar, precisión de 1 g hasta 5 kg, función tara instantánea y pantalla LCD retroiluminada muy legible.',
        stock: 17,
        sku: 'SDJ-MAI-002',
        img: '/images/prod-smart-scale.png',
        gallery: ['/images/prod-smart-scale.png', '/images/cat-home.png'],
        specs: ['Capacité max : 5 kg (précision 1 g)', 'Unités : g / ml / oz / lb', 'Plateau : Acier inox anti-traces', 'Arrêt automatique économe'],
        featured: 0,
        isNew: 1,
        offer: 0,
      },
      {
        name: 'Enceinte Bluetooth Étanche Nomad Bass',
        name_es: 'Altavoz Bluetooth Resistente al Agua Nomad Bass',
        slug: 'enceinte-bluetooth-etanche-nomad',
        cat: cOthers,
        sub: sEnceintes,
        price: 17500,
        compare: 21500,
        desc: 'Son puissant 360° dans un format compact idéal pour la maison, les sorties à la plage ou entre amis. Certification IPX6 étanche aux éclaboussures et 14h d’autonomie.',
        desc_es: 'Sonido potente 360° en un formato compacto ideal para casa, salidas a la playa o reuniones. Certificación IPX6 resistente a salpicaduras y 14h de batería.',
        stock: 14,
        sku: 'SDJ-AUT-001',
        img: '/images/prod-speaker.png',
        gallery: ['/images/prod-speaker.png', '/images/cat-others.png'],
        specs: ['Puissance : 16W stéréo basses', 'Autonomie : 14 heures', 'Étanchéité : IPX6', 'Bluetooth 5.3 + entrée AUX & microSD'],
        featured: 1,
        isNew: 1,
        offer: 1,
      },
      {
        name: 'Support Téléphone Bureau Pliable Alu',
        name_es: 'Soporte Plegable Aluminio para Móvil',
        slug: 'support-telephone-bureau-pliable-alu',
        cat: cMobile,
        sub: sCoques,
        price: 5500,
        compare: null,
        desc: 'Support réglable en alliage d’aluminium robuste pour appels vidéo, films ou travail au bureau. Pliable à plat pour l’emporter partout dans votre sac.',
        desc_es: 'Soporte ajustable en aleación de aluminio resistente para videollamadas, vídeos o trabajo. Se pliega plano para llevarlo cómodamente en el bolso.',
        stock: 30,
        sku: 'SDJ-MOB-005',
        img: '/images/prod-stand.png',
        gallery: ['/images/prod-stand.png', '/images/cat-mobile.png'],
        specs: ['Matériau : Aluminium + patins silicone', 'Inclinaison réglable double axe', 'Compatible 4 à 11 pouces', 'Ouverture passage câble de charge'],
        featured: 0,
        isNew: 0,
        offer: 0,
      },
      {
        name: 'Mug Isotherme Nomade Double Paroi',
        name_es: 'Taza Térmica Nómada Doble Pared',
        slug: 'mug-isotherme-nomade-double-paroi',
        cat: cHome,
        sub: sCuisine,
        price: 7900,
        compare: 9900,
        desc: 'Gardez votre café Touba chaud ou votre jus frais pendant des heures. Intérieur acier inoxydable alimentaire, couvercle étanche anti-fuite avec joint orange signature.',
        desc_es: 'Mantén tu café caliente o tu bebida fría durante horas. Interior de acero inoxidable alimentario y tapa hermética antifugas con anillo naranja.',
        stock: 22,
        sku: 'SDJ-MAI-003',
        img: '/images/prod-mug.png',
        gallery: ['/images/prod-mug.png', '/images/cat-home.png'],
        specs: ['Capacité : 380 ml', 'Isolation : 6h chaud / 12h froid', 'Acier inox 304 sans BPA', 'Format porte-gobelet voiture'],
        featured: 0,
        isNew: 1,
        offer: 1,
      },
      {
        name: 'Anneau Lumineux LED Selfie Clip',
        name_es: 'Aro de Luz LED Selfie Clip Portátil',
        slug: 'anneau-lumineux-led-selfie-clip',
        cat: cOthers,
        sub: sEnceintes,
        price: 5900,
        compare: 7900,
        desc: 'Éclairage professionnel compact pour vos vidéos TikTok, stories Instagram, photos produits et appels vidéo. 3 températures de lumière réglables et recharge USB.',
        desc_es: 'Iluminación compacta profesional para tus vídeos, fotos de producto y videollamadas. 3 temperaturas de luz regulables y recarga USB.',
        stock: 26,
        sku: 'SDJ-AUT-002',
        img: '/images/prod-led-ring.png',
        gallery: ['/images/prod-led-ring.png', '/images/cat-others.png'],
        specs: ['3 modes : chaud / neutre / froid', 'Clip universel smartphone & PC', 'Autonomie : jusqu’à 3h en continu', 'Poids plume format poche'],
        featured: 0,
        isNew: 1,
        offer: 1,
      },
    ];

    for (const p of products) {
      await insProd.run(
        p.name,
        p.name_es,
        p.slug,
        p.cat,
        p.sub,
        p.price,
        p.compare,
        p.desc,
        p.desc_es,
        p.stock,
        p.sku,
        p.img,
        JSON.stringify(p.gallery),
        JSON.stringify(p.specs),
        p.featured,
        p.isNew,
        p.offer
      );
    }
  }

  // Delivery zones in Senegal
  const zoneCount = (await db.prepare('SELECT COUNT(*) AS cnt FROM delivery_zones').get()).cnt;
  if (zoneCount === 0) {
    const insZone = db.prepare(`
      INSERT INTO delivery_zones (name, name_es, areas, fee_xof, free_above_xof, estimated_time, estimated_time_es, sort_order, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    await insZone.run(
      'Dakar Centre',
      'Dakar Centro',
      'Plateau, Médina, Fann, Point E, Fass, Colobane, Gueule Tapée',
      1500,
      15000,
      '2h à 4h (même jour)',
      '2h a 4h (mismo día)',
      1
    );
    await insZone.run(
      'Dakar Nord & Almadies',
      'Dakar Norte y Almadies',
      'Almadies, Ngor, Yoff, Ouakam, Mermoz, Sacré-Cœur, Liberté, Parcelles Assainies',
      2000,
      15000,
      'Même jour (3h à 6h)',
      'Mismo día (3h a 6h)',
      2
    );
    await insZone.run(
      'Banlieue & Rufisque',
      'Suburbios y Rufisque',
      'Pikine, Guédiawaye, Thiaroye, Mbao, Keur Massar, Rufisque, Bargny',
      2500,
      15000,
      '24h ouvrées',
      '24h laborables',
      3
    );
    await insZone.run(
      'Thiès, Mbour & Saly',
      'Thiès, Mbour y Saly',
      'Diamniadio, Thiès, Mbour, Saly, Somone, Popenguine, Tivaouane',
      3000,
      15000,
      '24h à 48h',
      '24h a 48h',
      4
    );
    await insZone.run(
      'Autres régions du Sénégal',
      'Otras regiones de Senegal',
      'Saint-Louis, Touba, Kaolack, Ziguinchor, Louga, Diourbel, Tambacounda, Kolda',
      4000,
      15000,
      '48h à 72h',
      '48h a 72h',
      5
    );
  }
}

module.exports = {
  db,
  initDatabase,
  slugify,
  NOW,
};
