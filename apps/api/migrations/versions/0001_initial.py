"""Initial PostgreSQL schema for Parts Kart.

Moved from the SQLite schema in apps/web/lib/db/schema.ts (SCHEMA_VERSION 8) with these changes:
  - times are timestamptz, calendar days are date, flags are boolean, coordinates double precision;
  - vehicle_models.kind accepts only 'car' (the bike / two-wheeler option was removed);
  - users gain email, password_hash and status (team accounts sign in with email and password);
  - sessions expire; failed team logins are counted for lockout;
  - new: addresses (customer profile), device_tokens (push), rider duty and live location,
    shop address/place, and is_demo flags that mark seeded demo rows.

Revision ID: 0001
"""

from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None

SCHEMA = """
-- People
CREATE TABLE users (
  id BIGSERIAL PRIMARY KEY,
  phone TEXT UNIQUE,
  email TEXT UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('customer', 'mechanic', 'shop', 'rider', 'admin', 'garage')),
  password_hash TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DISABLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (phone IS NOT NULL OR email IS NOT NULL),
  CHECK (email IS NULL OR email = lower(email))
);
CREATE TABLE otp_codes (
  phone TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  realm TEXT NOT NULL CHECK (realm IN ('customer', 'shop', 'rider', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  last_used_at TIMESTAMPTZ
);
CREATE TABLE auth_failures (
  id BIGSERIAL PRIMARY KEY,
  login TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE device_tokens (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  realm TEXT NOT NULL CHECK (realm IN ('customer', 'shop', 'rider')),
  token TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL DEFAULT 'android',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Places
CREATE TABLE cities (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL
);
CREATE TABLE zones (
  id BIGSERIAL PRIMARY KEY,
  city_id BIGINT NOT NULL REFERENCES cities(id),
  name TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  radius_km DOUBLE PRECISION NOT NULL CHECK (radius_km > 0)
);
CREATE TABLE pincodes (
  pincode TEXT PRIMARY KEY CHECK (pincode ~ '^[0-9]{6}$'),
  zone_id BIGINT NOT NULL REFERENCES zones(id),
  area TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL
);

-- Catalog
CREATE TABLE vehicle_models (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'car' CHECK (kind IN ('car')),
  make TEXT NOT NULL,
  model TEXT NOT NULL,
  year_from INTEGER NOT NULL,
  year_to INTEGER NOT NULL,
  fuels TEXT NOT NULL, -- comma separated: petrol,diesel,cng
  CHECK (year_from <= year_to)
);
CREATE TABLE user_vehicles (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vehicle_model_id BIGINT NOT NULL REFERENCES vehicle_models(id),
  year INTEGER,
  fuel TEXT,
  UNIQUE NULLS NOT DISTINCT (user_id, vehicle_model_id, year, fuel)
);
CREATE TABLE addresses (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT 'Home',
  line TEXT NOT NULL,
  pincode TEXT NOT NULL CHECK (pincode ~ '^[0-9]{6}$'),
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  place_id TEXT,
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((lat IS NULL) = (lng IS NULL))
);
CREATE TABLE categories (
  id BIGSERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL
);
CREATE TABLE parts (
  id BIGSERIAL PRIMARY KEY,
  category_id BIGINT NOT NULL REFERENCES categories(id),
  name TEXT NOT NULL,
  brand TEXT NOT NULL,
  part_number TEXT NOT NULL UNIQUE,
  oem_number TEXT,
  spec TEXT,
  mrp INTEGER NOT NULL CHECK (mrp > 0),       -- rupees
  price INTEGER NOT NULL CHECK (price > 0),   -- our catalog price, at or below MRP
  active BOOLEAN NOT NULL DEFAULT true,
  sim_scarce BOOLEAN NOT NULL DEFAULT false,  -- local demo: no shop stocks it, so a request reaches the hub
  CHECK (price <= mrp)
);
CREATE TABLE part_fitment (
  part_id BIGINT NOT NULL REFERENCES parts(id) ON DELETE CASCADE,
  vehicle_model_id BIGINT NOT NULL REFERENCES vehicle_models(id),
  fuel TEXT NOT NULL DEFAULT 'any',
  PRIMARY KEY (part_id, vehicle_model_id, fuel)
);
CREATE TABLE part_aliases (
  id BIGSERIAL PRIMARY KEY,
  category_id BIGINT REFERENCES categories(id),
  part_id BIGINT REFERENCES parts(id) ON DELETE CASCADE,
  alias TEXT NOT NULL
);

-- Shops
CREATE TABLE stores (
  id BIGSERIAL PRIMARY KEY,
  city_id BIGINT NOT NULL REFERENCES cities(id),
  zone_id BIGINT NOT NULL REFERENCES zones(id),
  owner_user_id BIGINT REFERENCES users(id),
  name TEXT NOT NULL,
  owner TEXT NOT NULL,
  area TEXT NOT NULL,
  pincode TEXT,
  address_line TEXT,                  -- entered by the shop in its profile; never invented by the seed
  place_id TEXT,                      -- Google place id, when the shop picked its location on the map
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  location_exact BOOLEAN NOT NULL DEFAULT false, -- false: placed at locality level only
  inventory_mode TEXT NOT NULL CHECK (inventory_mode IN ('SYNCED', 'PING', 'HUB')),
  billing_software TEXT,
  can_export BOOLEAN NOT NULL DEFAULT false,
  gstin TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('PENDING', 'ACTIVE', 'REJECTED')),
  is_open BOOLEAN NOT NULL DEFAULT true,
  manual BOOLEAN NOT NULL DEFAULT false,       -- a person answers this shop's pings (set when the shop signs in)
  last_seen_at TIMESTAMPTZ,                    -- when the shop's Partner app last asked for its pings
  answer_score DOUBLE PRECISION NOT NULL DEFAULT 0.8 CHECK (answer_score BETWEEN 0 AND 1),
  is_demo BOOLEAN NOT NULL DEFAULT false,      -- seeded demo listing: a real shop name, not a signed partner
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE store_categories (
  store_id BIGINT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  category_id BIGINT NOT NULL REFERENCES categories(id),
  brands TEXT NOT NULL, -- comma separated brands the shop deals in
  PRIMARY KEY (store_id, category_id)
);
CREATE TABLE store_inventory (
  store_id BIGINT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  part_id BIGINT NOT NULL REFERENCES parts(id) ON DELETE CASCADE,
  quantity INTEGER CHECK (quantity IS NULL OR quantity >= 0), -- NULL when learned from a Yes
  source TEXT NOT NULL CHECK (source IN ('upload', 'sync', 'answer', 'hub')),
  is_demo BOOLEAN NOT NULL DEFAULT false,     -- seeded demo stock: invented, not the shop's real shelf
  last_synced_at TIMESTAMPTZ,
  last_confirmed_at TIMESTAMPTZ,
  PRIMARY KEY (store_id, part_id)
);
CREATE TABLE inventory_imports (
  id BIGSERIAL PRIMARY KEY,
  store_id BIGINT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  rows_total INTEGER NOT NULL,
  rows_matched INTEGER NOT NULL,
  rows_review INTEGER NOT NULL DEFAULT 0,
  rows_unmatched INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE import_rows (
  id BIGSERIAL PRIMARY KEY,
  import_id BIGINT NOT NULL REFERENCES inventory_imports(id) ON DELETE CASCADE,
  store_id BIGINT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  raw_name TEXT NOT NULL,
  raw_number TEXT,
  quantity INTEGER NOT NULL DEFAULT 0,
  part_id BIGINT REFERENCES parts(id),   -- the match, or the suggestion while in review
  score DOUBLE PRECISION NOT NULL DEFAULT 0,
  how TEXT,                              -- saved | number | name
  status TEXT NOT NULL CHECK (status IN ('MATCHED', 'REVIEW', 'UNMATCHED', 'APPROVED', 'REJECTED'))
);
CREATE TABLE store_item_matches (
  store_id BIGINT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  raw_name TEXT NOT NULL,
  part_id BIGINT NOT NULL REFERENCES parts(id) ON DELETE CASCADE,
  PRIMARY KEY (store_id, raw_name)
);

-- Riders
CREATE TABLE riders (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL UNIQUE REFERENCES users(id),
  city_id BIGINT NOT NULL REFERENCES cities(id),
  name TEXT NOT NULL,
  vehicle_number TEXT,
  lat DOUBLE PRECISION NOT NULL,           -- last known position (base position until the rider shares it)
  lng DOUBLE PRECISION NOT NULL,
  location_at TIMESTAMPTZ,                 -- when the rider's phone last reported it; NULL = never shared
  is_active BOOLEAN NOT NULL DEFAULT true, -- set by operations
  on_duty BOOLEAN NOT NULL DEFAULT true    -- set by the rider
);

-- Files (photos and invoices)
CREATE TABLE files (
  id BIGSERIAL PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  name TEXT,
  data BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Pings
CREATE TABLE part_requests (
  id BIGSERIAL PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  user_id BIGINT REFERENCES users(id),
  part_id BIGINT NOT NULL REFERENCES parts(id),
  vehicle_model_id BIGINT REFERENCES vehicle_models(id),
  year INTEGER,
  fuel TEXT,
  pincode TEXT NOT NULL,
  zone_id BIGINT NOT NULL REFERENCES zones(id),
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PINGING', 'OFFERED', 'ORDERED', 'RELEASED')),
  source TEXT CHECK (source IN ('TYPE_A', 'TYPE_B', 'HUB_STOCK', 'HUB_DESK')),
  stock_label TEXT CHECK (stock_label IN ('IN_STOCK', 'LIKELY', 'HELD', 'DESK')),
  wave INTEGER NOT NULL DEFAULT 0,
  wave_ends_at TIMESTAMPTZ,
  auto_answer BOOLEAN NOT NULL DEFAULT true, -- local demo: shops answer by themselves
  winner_store_id BIGINT REFERENCES stores(id),
  distance_km DOUBLE PRECISION,
  hold_until TIMESTAMPTZ,
  no_shop_at TIMESTAMPTZ,
  offered_at TIMESTAMPTZ,
  order_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Orders
CREATE TABLE orders (
  id BIGSERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  request_id BIGINT REFERENCES part_requests(id),
  user_id BIGINT NOT NULL REFERENCES users(id),
  part_id BIGINT NOT NULL REFERENCES parts(id),
  store_id BIGINT NOT NULL REFERENCES stores(id),
  source TEXT NOT NULL CHECK (source IN ('TYPE_A', 'TYPE_B', 'HUB_STOCK', 'HUB_DESK')),
  vehicle_model_id BIGINT REFERENCES vehicle_models(id),
  year INTEGER,
  fuel TEXT,
  pincode TEXT NOT NULL,
  zone_id BIGINT NOT NULL REFERENCES zones(id),
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  customer_name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  delivery TEXT NOT NULL CHECK (delivery IN ('door', 'garage')),
  payment TEXT NOT NULL CHECK (payment IN ('upi', 'card', 'netbanking', 'cod')),
  price INTEGER NOT NULL,
  commission INTEGER NOT NULL,
  status TEXT NOT NULL,
  otp TEXT NOT NULL,             -- the shop reads it to the rider at pickup
  route_state TEXT CHECK (route_state IN ('CONFIRM', 'WAVE')),
  route_wave INTEGER NOT NULL DEFAULT 0,
  route_ends_at TIMESTAMPTZ,
  auto_advance BOOLEAN NOT NULL DEFAULT true, -- local demo autopilot
  next_auto_at TIMESTAMPTZ,
  invoice_file_id BIGINT REFERENCES files(id),
  cancel_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE part_requests ADD CONSTRAINT part_requests_order_fk FOREIGN KEY (order_id) REFERENCES orders(id);

CREATE TABLE pings (
  id BIGSERIAL PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,    -- opens the same Yes or No card from the backup SMS
  request_id BIGINT REFERENCES part_requests(id),
  order_id BIGINT REFERENCES orders(id),
  store_id BIGINT NOT NULL REFERENCES stores(id),
  part_id BIGINT NOT NULL REFERENCES parts(id),
  kind TEXT NOT NULL CHECK (kind IN ('AVAILABILITY', 'CONFIRM')),
  wave INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'YES', 'NO', 'EXPIRED')),
  payout INTEGER NOT NULL,       -- what the shop is paid, shown before it answers
  sent_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  delivered_at TIMESTAMPTZ,      -- the Partner app has shown it (app open, or opened from the push)
  push_sent_at TIMESTAMPTZ,      -- handed to the push service (only when the shop has a registered phone)
  reminder_sent_at TIMESTAMPTZ,  -- second push while still unanswered
  sms_sent_at TIMESTAMPTZ,
  answered_at TIMESTAMPTZ,
  answer_ms INTEGER,
  wrong_yes BOOLEAN NOT NULL DEFAULT false,
  sim_answer TEXT CHECK (sim_answer IN ('YES', 'NO')), -- local demo: what this shop will answer by itself, and when
  sim_at TIMESTAMPTZ
);
CREATE TABLE order_events (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  note TEXT,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE deliveries (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES orders(id),
  rider_id BIGINT NOT NULL REFERENCES riders(id),
  store_id BIGINT NOT NULL REFERENCES stores(id),
  token TEXT NOT NULL UNIQUE,    -- the link in the rider's SMS
  status TEXT NOT NULL CHECK (status IN ('ASSIGNED', 'PICKED_UP', 'DROPPED', 'FAILED', 'CANCELLED')),
  photo_file_id BIGINT REFERENCES files(id),
  cash_collected BOOLEAN NOT NULL DEFAULT false,
  fail_reason TEXT,
  assigned_at TIMESTAMPTZ NOT NULL,
  picked_at TIMESTAMPTZ,
  dropped_at TIMESTAMPTZ
);

-- Money
CREATE TABLE payments (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT REFERENCES orders(id),
  request_id BIGINT REFERENCES part_requests(id),
  user_id BIGINT REFERENCES users(id),
  method TEXT NOT NULL,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('CREATED', 'PAID', 'FAILED', 'COD_PENDING', 'COD_COLLECTED', 'REFUNDED')),
  gateway_ref TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at TIMESTAMPTZ
);
CREATE TABLE settlements (
  id BIGSERIAL PRIMARY KEY,
  store_id BIGINT NOT NULL REFERENCES stores(id),
  day DATE NOT NULL,
  orders_count INTEGER NOT NULL,
  sales INTEGER NOT NULL,
  commission INTEGER NOT NULL,
  payout INTEGER NOT NULL,
  ref TEXT NOT NULL,
  paid_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE payout_ledger (
  id BIGSERIAL PRIMARY KEY,
  store_id BIGINT NOT NULL REFERENCES stores(id),
  order_id BIGINT NOT NULL UNIQUE REFERENCES orders(id),
  sale INTEGER NOT NULL,
  commission INTEGER NOT NULL,
  payout INTEGER NOT NULL,
  day DATE NOT NULL,
  settlement_id BIGINT REFERENCES settlements(id)
);

-- Garage
CREATE TABLE garage_bays (
  id BIGSERIAL PRIMARY KEY,
  city_id BIGINT NOT NULL REFERENCES cities(id),
  name TEXT NOT NULL
);
CREATE TABLE service_bookings (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL UNIQUE REFERENCES orders(id),
  bay_id BIGINT NOT NULL REFERENCES garage_bays(id),
  slot_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'BOOKED' CHECK (status IN ('BOOKED', 'DONE'))
);

-- "Request a part": parts that are not in the catalog yet
CREATE TABLE catalog_requests (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES users(id),
  name TEXT,
  phone TEXT,
  description TEXT NOT NULL,
  vehicle TEXT,
  pincode TEXT,
  photo_file_id BIGINT REFERENCES files(id),
  status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW', 'SOURCING', 'ANSWERED', 'CLOSED')),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Every push and SMS the system sends (and, locally, would send)
CREATE TABLE notifications (
  id BIGSERIAL PRIMARY KEY,
  channel TEXT NOT NULL CHECK (channel IN ('push', 'sms')),
  audience TEXT NOT NULL CHECK (audience IN ('shop', 'rider', 'customer', 'admin')),
  ref_id BIGINT,
  to_label TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link TEXT,
  delivery TEXT NOT NULL DEFAULT 'outbox', -- outbox | push_sent | push_failed | no_device
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_auth_failures_login ON auth_failures(login, at);
CREATE INDEX idx_device_tokens_user ON device_tokens(user_id, realm);
CREATE INDEX idx_addresses_user ON addresses(user_id);
CREATE INDEX idx_inventory_part ON store_inventory(part_id);
CREATE INDEX idx_pings_store ON pings(store_id, status);
CREATE INDEX idx_pings_store_sent ON pings(store_id, sent_at);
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
CREATE INDEX idx_deliveries_rider ON deliveries(rider_id, status);
CREATE INDEX idx_notifications_ref ON notifications(audience, ref_id);
CREATE INDEX idx_import_rows_status ON import_rows(status);
"""

TABLES = [
    "notifications", "settings", "catalog_requests", "service_bookings", "garage_bays", "payout_ledger", "settlements",
    "payments", "deliveries", "order_events", "pings", "orders", "part_requests", "files", "riders", "store_item_matches",
    "import_rows", "inventory_imports", "store_inventory", "store_categories", "stores", "part_aliases", "part_fitment",
    "parts", "categories", "addresses", "user_vehicles", "vehicle_models", "pincodes", "zones", "cities",
    "device_tokens", "auth_failures", "sessions", "otp_codes", "users",
]


def upgrade() -> None:
    op.execute(SCHEMA)


def downgrade() -> None:
    for t in TABLES:
        op.execute(f"DROP TABLE IF EXISTS {t} CASCADE")
