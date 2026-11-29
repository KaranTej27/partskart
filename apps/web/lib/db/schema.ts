/**
 * The Parts Kart local database, in SQLite. Table names and shapes follow the launch plan
 * (docs/PROJECT_PLAN.md §10) so the move to PostgreSQL + Prisma is a translation, not a redesign.
 * Every row is demo data, created by lib/server/seed.ts.
 *
 * Bump SCHEMA_VERSION whenever a table changes: the local database file is rebuilt and reseeded.
 */

export const SCHEMA_VERSION = 8

export const SCHEMA = /* sql */ `
PRAGMA foreign_keys = ON;

-- People
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  phone TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('customer', 'mechanic', 'shop', 'rider', 'admin', 'garage')),
  created_at TEXT NOT NULL
);
CREATE TABLE otp_codes (
  phone TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  realm TEXT NOT NULL CHECK (realm IN ('customer', 'shop', 'rider', 'admin')),
  created_at TEXT NOT NULL
);
CREATE TABLE user_vehicles (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  vehicle_model_id INTEGER NOT NULL REFERENCES vehicle_models(id),
  year INTEGER,
  fuel TEXT,
  UNIQUE (user_id, vehicle_model_id, year, fuel)
);

-- Places
CREATE TABLE cities (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL
);
CREATE TABLE zones (
  id INTEGER PRIMARY KEY,
  city_id INTEGER NOT NULL REFERENCES cities(id),
  name TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  radius_km REAL NOT NULL
);
CREATE TABLE pincodes (
  pincode TEXT PRIMARY KEY,
  zone_id INTEGER NOT NULL REFERENCES zones(id),
  area TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL
);

-- Catalog
CREATE TABLE vehicle_models (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('car', 'bike')),
  make TEXT NOT NULL,
  model TEXT NOT NULL,
  year_from INTEGER NOT NULL,
  year_to INTEGER NOT NULL,
  fuels TEXT NOT NULL -- comma separated: petrol,diesel,cng
);
CREATE TABLE categories (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL
);
CREATE TABLE parts (
  id INTEGER PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  name TEXT NOT NULL,
  brand TEXT NOT NULL,
  part_number TEXT NOT NULL UNIQUE,
  oem_number TEXT,
  spec TEXT,
  mrp INTEGER NOT NULL,          -- rupees
  price INTEGER NOT NULL,        -- our catalog price, at or below MRP
  active INTEGER NOT NULL DEFAULT 1,
  sim_scarce INTEGER NOT NULL DEFAULT 0, -- local demo: no shop stocks it, so a request reaches the hub
  CHECK (price <= mrp)
);
CREATE TABLE part_fitment (
  part_id INTEGER NOT NULL REFERENCES parts(id),
  vehicle_model_id INTEGER NOT NULL REFERENCES vehicle_models(id),
  fuel TEXT NOT NULL DEFAULT 'any',
  PRIMARY KEY (part_id, vehicle_model_id, fuel)
);
CREATE TABLE part_aliases (
  id INTEGER PRIMARY KEY,
  category_id INTEGER REFERENCES categories(id),
  part_id INTEGER REFERENCES parts(id),
  alias TEXT NOT NULL
);

-- Shops
CREATE TABLE stores (
  id INTEGER PRIMARY KEY,
  city_id INTEGER NOT NULL REFERENCES cities(id),
  zone_id INTEGER NOT NULL REFERENCES zones(id),
  owner_user_id INTEGER REFERENCES users(id),
  name TEXT NOT NULL,
  owner TEXT NOT NULL,
  area TEXT NOT NULL,
  pincode TEXT,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  inventory_mode TEXT NOT NULL CHECK (inventory_mode IN ('SYNCED', 'PING', 'HUB')),
  billing_software TEXT,
  can_export INTEGER NOT NULL DEFAULT 0,
  gstin TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('PENDING', 'ACTIVE', 'REJECTED')),
  is_open INTEGER NOT NULL DEFAULT 1,
  manual INTEGER NOT NULL DEFAULT 0,      -- local demo: 1 = a person answers this shop's pings
  last_seen_at TEXT,                      -- when the shop's Partner app last asked for its pings
  answer_score REAL NOT NULL DEFAULT 0.8, -- share of pings answered, 0..1
  joined_at TEXT NOT NULL
);
CREATE TABLE store_categories (
  store_id INTEGER NOT NULL REFERENCES stores(id),
  category_id INTEGER NOT NULL REFERENCES categories(id),
  brands TEXT NOT NULL, -- comma separated brands the shop deals in
  PRIMARY KEY (store_id, category_id)
);
CREATE TABLE store_inventory (
  store_id INTEGER NOT NULL REFERENCES stores(id),
  part_id INTEGER NOT NULL REFERENCES parts(id),
  quantity INTEGER,              -- from a stock list; NULL when learned from a Yes
  source TEXT NOT NULL CHECK (source IN ('upload', 'sync', 'answer', 'hub')),
  last_synced_at TEXT,
  last_confirmed_at TEXT,
  PRIMARY KEY (store_id, part_id)
);
CREATE TABLE inventory_imports (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  filename TEXT NOT NULL,
  rows_total INTEGER NOT NULL,
  rows_matched INTEGER NOT NULL,
  rows_review INTEGER NOT NULL DEFAULT 0,
  rows_unmatched INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE import_rows (
  id INTEGER PRIMARY KEY,
  import_id INTEGER NOT NULL REFERENCES inventory_imports(id),
  store_id INTEGER NOT NULL REFERENCES stores(id),
  raw_name TEXT NOT NULL,
  raw_number TEXT,
  quantity INTEGER NOT NULL DEFAULT 0,
  part_id INTEGER REFERENCES parts(id),   -- the match, or the suggestion while in review
  score REAL NOT NULL DEFAULT 0,
  how TEXT,                               -- saved | number | name
  status TEXT NOT NULL CHECK (status IN ('MATCHED', 'REVIEW', 'UNMATCHED', 'APPROVED', 'REJECTED'))
);
CREATE TABLE store_item_matches (
  store_id INTEGER NOT NULL REFERENCES stores(id),
  raw_name TEXT NOT NULL,
  part_id INTEGER NOT NULL REFERENCES parts(id),
  PRIMARY KEY (store_id, raw_name)
);

-- Riders
CREATE TABLE riders (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  city_id INTEGER NOT NULL REFERENCES cities(id),
  name TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1
);

-- Pings
CREATE TABLE part_requests (
  id INTEGER PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  user_id INTEGER REFERENCES users(id),
  part_id INTEGER NOT NULL REFERENCES parts(id),
  vehicle_model_id INTEGER REFERENCES vehicle_models(id),
  year INTEGER,
  fuel TEXT,
  pincode TEXT NOT NULL,
  zone_id INTEGER NOT NULL REFERENCES zones(id),
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  status TEXT NOT NULL,          -- PINGING | OFFERED | ORDERED | RELEASED
  source TEXT,                   -- TYPE_A | TYPE_B | HUB_STOCK | HUB_DESK
  stock_label TEXT,              -- IN_STOCK | LIKELY | HELD | DESK
  wave INTEGER NOT NULL DEFAULT 0,
  wave_ends_at TEXT,
  auto_answer INTEGER NOT NULL DEFAULT 1, -- local demo: shops answer by themselves
  winner_store_id INTEGER REFERENCES stores(id),
  distance_km REAL,
  hold_until TEXT,
  no_shop_at TEXT,
  offered_at TEXT,
  order_id INTEGER,
  created_at TEXT NOT NULL
);
CREATE TABLE pings (
  id INTEGER PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,    -- opens the same Yes or No card from the backup SMS
  request_id INTEGER REFERENCES part_requests(id),
  order_id INTEGER REFERENCES orders(id),
  store_id INTEGER NOT NULL REFERENCES stores(id),
  part_id INTEGER NOT NULL REFERENCES parts(id),
  kind TEXT NOT NULL CHECK (kind IN ('AVAILABILITY', 'CONFIRM')),
  wave INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL,          -- PENDING | YES | NO | EXPIRED
  payout INTEGER NOT NULL,       -- what the shop is paid, shown before it answers
  sent_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  delivered_at TEXT,             -- the push reached the Partner app
  sms_sent_at TEXT,
  answered_at TEXT,
  answer_ms INTEGER,
  wrong_yes INTEGER NOT NULL DEFAULT 0,
  sim_answer TEXT,               -- local demo: what this shop will answer by itself, and when
  sim_at TEXT
);

-- Orders
CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  request_id INTEGER REFERENCES part_requests(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  part_id INTEGER NOT NULL REFERENCES parts(id),
  store_id INTEGER NOT NULL REFERENCES stores(id),
  source TEXT NOT NULL,          -- TYPE_A | TYPE_B | HUB_STOCK | HUB_DESK
  vehicle_model_id INTEGER REFERENCES vehicle_models(id),
  year INTEGER,
  fuel TEXT,
  pincode TEXT NOT NULL,
  zone_id INTEGER NOT NULL REFERENCES zones(id),
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  customer_name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  delivery TEXT NOT NULL CHECK (delivery IN ('door', 'garage')),
  payment TEXT NOT NULL CHECK (payment IN ('upi', 'card', 'netbanking', 'cod')),
  price INTEGER NOT NULL,
  commission INTEGER NOT NULL,
  status TEXT NOT NULL,
  otp TEXT NOT NULL,             -- the shop reads it to the rider at pickup
  route_state TEXT,              -- CONFIRM | WAVE while the order looks for a shop
  route_wave INTEGER NOT NULL DEFAULT 0,
  route_ends_at TEXT,
  auto_advance INTEGER NOT NULL DEFAULT 1, -- local demo autopilot
  next_auto_at TEXT,
  invoice_file_id INTEGER REFERENCES files(id),
  cancel_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE order_events (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  status TEXT NOT NULL,
  note TEXT,
  at TEXT NOT NULL
);
CREATE TABLE deliveries (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  rider_id INTEGER NOT NULL REFERENCES riders(id),
  store_id INTEGER NOT NULL REFERENCES stores(id),
  token TEXT NOT NULL UNIQUE,    -- the link in the rider's SMS
  status TEXT NOT NULL,          -- ASSIGNED | PICKED_UP | DROPPED | FAILED | CANCELLED
  photo_file_id INTEGER REFERENCES files(id),
  cash_collected INTEGER NOT NULL DEFAULT 0,
  fail_reason TEXT,
  assigned_at TEXT NOT NULL,
  picked_at TEXT,
  dropped_at TEXT
);

-- Money
CREATE TABLE payments (
  id INTEGER PRIMARY KEY,
  order_id INTEGER REFERENCES orders(id),
  request_id INTEGER REFERENCES part_requests(id),
  user_id INTEGER REFERENCES users(id),
  method TEXT NOT NULL,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL,          -- CREATED | PAID | FAILED | COD_PENDING | COD_COLLECTED | REFUNDED
  gateway_ref TEXT,
  created_at TEXT NOT NULL,
  paid_at TEXT
);
CREATE TABLE settlements (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  day TEXT NOT NULL,
  orders_count INTEGER NOT NULL,
  sales INTEGER NOT NULL,
  commission INTEGER NOT NULL,
  payout INTEGER NOT NULL,
  ref TEXT NOT NULL,
  paid_at TEXT NOT NULL
);
CREATE TABLE payout_ledger (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  order_id INTEGER NOT NULL REFERENCES orders(id),
  sale INTEGER NOT NULL,
  commission INTEGER NOT NULL,
  payout INTEGER NOT NULL,
  day TEXT NOT NULL,      -- YYYY-MM-DD
  settlement_id INTEGER REFERENCES settlements(id)
);

-- Garage
CREATE TABLE garage_bays (
  id INTEGER PRIMARY KEY,
  city_id INTEGER NOT NULL REFERENCES cities(id),
  name TEXT NOT NULL
);
CREATE TABLE service_bookings (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id),
  bay_id INTEGER NOT NULL REFERENCES garage_bays(id),
  slot_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'BOOKED' -- BOOKED | DONE
);

-- "Request a part": parts that are not in the catalog yet
CREATE TABLE catalog_requests (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  name TEXT,
  phone TEXT,
  description TEXT NOT NULL,
  vehicle TEXT,
  pincode TEXT,
  photo_file_id INTEGER REFERENCES files(id),
  status TEXT NOT NULL DEFAULT 'NEW', -- NEW | SOURCING | ANSWERED | CLOSED
  note TEXT,
  created_at TEXT NOT NULL
);

-- Local stand-ins for outside services
CREATE TABLE notifications (   -- every push and SMS the system would send
  id INTEGER PRIMARY KEY,
  channel TEXT NOT NULL CHECK (channel IN ('push', 'sms')),
  audience TEXT NOT NULL,      -- shop | rider | customer | admin
  ref_id INTEGER,
  to_label TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE files (           -- photos and invoices
  id INTEGER PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  name TEXT,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX idx_inventory_part ON store_inventory(part_id);
CREATE INDEX idx_pings_store ON pings(store_id, status);
CREATE INDEX idx_pings_request ON pings(request_id);
CREATE INDEX idx_pings_order ON pings(order_id);
CREATE INDEX idx_pings_status ON pings(status);
CREATE INDEX idx_requests_status ON part_requests(status);
CREATE INDEX idx_orders_store ON orders(store_id, status);
CREATE INDEX idx_orders_user ON orders(user_id);
CREATE INDEX idx_orders_status ON orders(status);
CREATE INDEX idx_events_order ON order_events(order_id);
CREATE INDEX idx_fitment_vehicle ON part_fitment(vehicle_model_id);
CREATE INDEX idx_ledger_store ON payout_ledger(store_id, day);
CREATE INDEX idx_deliveries_order ON deliveries(order_id);
CREATE INDEX idx_notifications_ref ON notifications(audience, ref_id);
`
