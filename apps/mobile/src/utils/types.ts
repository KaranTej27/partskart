/** The shapes the API returns. They mirror the website's; `packages/shared` in the plan is where they will live. */

export type Part = {
  id: number; name: string; brand: string; title: string; partNumber: string; oemNumber: string | null; spec: string | null;
  mrp: number; price: number; category: string; categoryName: string;
};

/** The catalog is cars only. */
export type Vehicle = { id: number; kind: 'car'; make: string; model: string; yearFrom: number; yearTo: number; fuels: string[] };
export type Category = { id: number; slug: string; name: string };
export type PinInfo = { pincode: string; serviceable: boolean; area?: string; city?: string; zone?: string };
export type SearchResult = Part & { fits: boolean };
export type LatLng = { lat: number; lng: number };

/** GET /config: the pilot city, its pin codes and whether the server has a Google Maps key. */
export type ServerConfig = {
  local: boolean; maps: { browserKey: string | null; server: boolean }; city: string; center: LatLng;
  pincodes: { pincode: string; area: string; lat: number; lng: number }[]; examplePincode: string;
};

export type Offer = { from: string; hub: boolean; distanceKm: number | null; label: string; price: number; mrp: number; etaMin: number | null; afterNoShop: boolean };
export type RequestState = {
  id: string; now: string; status: string; source: string | null; wave: number; maxWaves: number; waveSize: number;
  waveEndsAt: string | null; waveWindowS: number; holdUntil: string | null; holdMinutes: number; autopilot: boolean;
  part: Part; vehicle: string; vehicleId: number | null; year: number | null; fuel: string | null; pincode: string; area: string;
  shops: { slot: number; wave: number; status: string; distanceKm: number; winner: boolean }[]; offer: Offer | null; orderCode: string | null;
};

export type Order = {
  code: string; now: string; status: string; routing: string | null; part: Part; vehicle: string; price: number;
  delivery: 'door' | 'garage'; payment: { method: string; status: string }; from: string; desk: boolean; address: string;
  garage: { name: string; area: string }; rider: string | null; events: { status: string; note: string | null; at: string }[];
  destination: { lat: number | null; lng: number | null } | null;
  /** Only while the part is out for delivery and the rider's phone has reported in the last few minutes. */
  riderLocation: { lat: number; lng: number; at: string; minutes: number; km: number; source: 'google' | 'estimate' } | null;
  canCancel: boolean; slot: { at: string; bay: string } | null; slots: { at: string; free: boolean }[]; autopilot: boolean;
  targetMin: number; createdAt: string;
};
export type OrderRow = { code: string; status: string; title: string; category: string; price: number; createdAt: string; vehicle: string; delivery: string };

export type Ping = {
  id: number; token: string; kind: 'AVAILABILITY' | 'CONFIRM'; status: string; sentAt: string; expiresAt: string;
  answeredAt: string | null; payout: number; orderCode: string | null; part: Part; vehicle: string;
};
export type ShopOrder = {
  id: number; code: string; status: string; toPack: boolean; part: Part; vehicle: string; payout: number;
  pickupCode: string | null; rider: string | null; hasInvoice: boolean; at: string;
};
export type Notice = { id: number; title: string; body: string; at: string; channel: string };
export type Store = {
  id: number; name: string; owner: string; area: string; pincode: string; addressLine: string | null;
  lat: number | null; lng: number | null; locationExact: boolean; type: string; typeLabel: string; mode: string;
  software: string | null; status: string; open: boolean; manual: boolean; demo: boolean; answerScore: number;
  categories: { slug?: string; name: string; brands: string }[];
};
/** Why pings might not be reaching this shop, worked out by the server. */
export type ShopHealth = { pingsThisHour: number; pingLimit: number; pushDevice: boolean; answeringInPerson: boolean; problems: string[] };
export type PartnerState = {
  now: string; autopilot: boolean; store: Store; health?: ShopHealth;
  pings: Ping[]; recent: Ping[]; orders: ShopOrder[]; toPack: number; notices: Notice[];
};
export type Ledger = {
  commissionPct: number; pending: number; paid: number;
  days: { day: string; n: number; sales: number; commission: number; payout: number; paid: boolean; paid_at: string | null; ref: string | null; rows: { code: string; sale: number; commission: number; payout: number; title: string }[] }[];
};

export type DemoInfo = {
  accounts: {
    customers: { name: string; phone: string }[]; shops: { name: string; phone: string; area: string; type: string }[];
    riders?: { name: string; phone: string }[];
  };
  scenarios: { key: string; title: string; what: string; pincode: string; area: string; vehicle: string; link: string; part: Part }[];
};

// ---------- rider ----------
export type JobStatus = 'ASSIGNED' | 'PICKED_UP' | 'DROPPED' | 'FAILED' | 'CANCELLED';
export type Job = {
  token: string; now: string; code: string; status: JobStatus; orderStatus: string; rider: string; autopilot: boolean;
  part: Part; vehicle: string;
  pickup: {
    name: string; area: string; isHub: boolean; lat: number; lng: number; exact: boolean; mapsUrl: string;
    route: { km: number; minutes: number; source: 'google' | 'estimate' } | null;
  };
  drop: {
    name: string; address: string; toGarage: boolean; lat: number; lng: number; distanceKm: number; minutes: number;
    routeSource: 'google' | 'estimate'; mapsUrl: string;
  };
  /** Rupees to collect in cash at the door, 0 when nothing is to be collected. */
  cash: number; hasPhoto: boolean; assignedAt: string | null; pickedAt: string | null; droppedAt: string | null;
};
export type RiderJobs = { rider: string; onDuty: boolean; active: boolean; jobs: Job[] };

// ---------- profiles ----------
type ProfileBase = { realm: string; role: string; name: string | null; email: string | null; phone: string | null; status: string; memberSince: string };
export type Address = { id: number; label: string; line: string; pincode: string; lat: number | null; lng: number | null; isDefault: boolean; area: string | null; serviceable: boolean };
export type SavedVehicle = { id: number; vehicleId: number; year: number | null; fuel: string | null; label: string };
export type CustomerProfile = ProfileBase & { addresses: Address[]; vehicles: SavedVehicle[]; orders: number };
export type RiderProfile = ProfileBase & {
  rider: { vehicleNumber: string | null; active: boolean; onDuty: boolean; locationShared: boolean; locationAt: string | null; delivered: number };
};
export type PlaceHit = { placeId: string; text: string; main: string; secondary: string };
export type Place = { lat: number; lng: number; formatted: string; pincode: string | null; serviceable: boolean };
