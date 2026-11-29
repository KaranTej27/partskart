/** The shapes the API returns. They mirror the website's; `packages/shared` in the plan is where they will live. */

export type Part = {
  id: number; name: string; brand: string; title: string; partNumber: string; oemNumber: string | null; spec: string | null;
  mrp: number; price: number; category: string; categoryName: string;
};

export type Vehicle = { id: number; kind: 'car' | 'bike'; make: string; model: string; yearFrom: number; yearTo: number; fuels: string[] };
export type Category = { id: number; slug: string; name: string };
export type PinInfo = { pincode: string; serviceable: boolean; area?: string; city?: string; zone?: string };
export type SearchResult = Part & { fits: boolean };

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
export type PartnerState = {
  now: string; autopilot: boolean;
  store: {
    id: number; name: string; owner: string; area: string; type: string; mode: string; software: string | null; status: string;
    open: boolean; manual: boolean; answerScore: number; categories: { name: string; brands: string }[];
  };
  pings: Ping[]; recent: Ping[]; orders: ShopOrder[]; toPack: number; notices: Notice[];
};
export type Ledger = {
  commissionPct: number; pending: number; paid: number;
  days: { day: string; n: number; sales: number; commission: number; payout: number; paid: boolean; paid_at: string | null; ref: string | null; rows: { code: string; sale: number; commission: number; payout: number; title: string }[] }[];
};

export type DemoInfo = {
  accounts: { customers: { name: string; phone: string }[]; shops: { name: string; phone: string; area: string; type: string }[] };
  scenarios: { key: string; title: string; what: string; pincode: string; area: string; vehicle: string; link: string; part: Part }[];
};
