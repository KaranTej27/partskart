/**
 * Demo data for the local build. Nothing here is real: the shops, people, phone numbers, part
 * numbers and prices are made up so every screen has something to show. The pilot city is still
 * undecided in the plan; Pune is used here only because the map links need real coordinates.
 */

import { all, get, run } from './db'
import { dayOf, iso, SETTING_DEFAULTS } from './core'
import { chance, shopHasPart } from './sim'

const HOUR = 3600_000
const DAY = 24 * HOUR

type Seg = 'hatch' | 'sedan' | 'suv' | 'commuter' | 'scooter' | 'sport' | 'cruiser'
type Veh = { kind: 'car' | 'bike'; make: string; model: string; from: number; to: number; fuels: string; seg: Seg; code: string }

const VEHICLES: Veh[] = [
  { kind: 'car', make: 'Maruti Suzuki', model: 'Swift', from: 2014, to: 2024, fuels: 'petrol,diesel', seg: 'hatch', code: 'MS' },
  { kind: 'car', make: 'Maruti Suzuki', model: 'Baleno', from: 2015, to: 2024, fuels: 'petrol', seg: 'hatch', code: 'MS' },
  { kind: 'car', make: 'Maruti Suzuki', model: 'WagonR', from: 2013, to: 2024, fuels: 'petrol,cng', seg: 'hatch', code: 'MS' },
  { kind: 'car', make: 'Maruti Suzuki', model: 'Dzire', from: 2014, to: 2024, fuels: 'petrol,diesel,cng', seg: 'sedan', code: 'MS' },
  { kind: 'car', make: 'Maruti Suzuki', model: 'Alto 800', from: 2012, to: 2023, fuels: 'petrol,cng', seg: 'hatch', code: 'MS' },
  { kind: 'car', make: 'Hyundai', model: 'i20', from: 2014, to: 2024, fuels: 'petrol,diesel', seg: 'hatch', code: 'HY' },
  { kind: 'car', make: 'Hyundai', model: 'Creta', from: 2015, to: 2024, fuels: 'petrol,diesel', seg: 'suv', code: 'HY' },
  { kind: 'car', make: 'Hyundai', model: 'Grand i10', from: 2013, to: 2023, fuels: 'petrol,diesel,cng', seg: 'hatch', code: 'HY' },
  { kind: 'car', make: 'Tata', model: 'Nexon', from: 2017, to: 2024, fuels: 'petrol,diesel', seg: 'suv', code: 'TA' },
  { kind: 'car', make: 'Tata', model: 'Tiago', from: 2016, to: 2024, fuels: 'petrol,cng', seg: 'hatch', code: 'TA' },
  { kind: 'car', make: 'Honda', model: 'City', from: 2014, to: 2024, fuels: 'petrol,diesel', seg: 'sedan', code: 'HO' },
  { kind: 'car', make: 'Toyota', model: 'Innova Crysta', from: 2016, to: 2024, fuels: 'petrol,diesel', seg: 'suv', code: 'TO' },
  { kind: 'bike', make: 'Hero', model: 'Splendor Plus', from: 2012, to: 2024, fuels: 'petrol', seg: 'commuter', code: 'HE' },
  { kind: 'bike', make: 'Honda', model: 'Activa', from: 2012, to: 2024, fuels: 'petrol', seg: 'scooter', code: 'HO' },
  { kind: 'bike', make: 'TVS', model: 'Jupiter', from: 2014, to: 2024, fuels: 'petrol', seg: 'scooter', code: 'TV' },
  { kind: 'bike', make: 'Bajaj', model: 'Pulsar 150', from: 2012, to: 2024, fuels: 'petrol', seg: 'sport', code: 'BJ' },
  { kind: 'bike', make: 'Royal Enfield', model: 'Classic 350', from: 2012, to: 2024, fuels: 'petrol', seg: 'cruiser', code: 'RE' },
  { kind: 'bike', make: 'Honda', model: 'Shine', from: 2012, to: 2024, fuels: 'petrol', seg: 'commuter', code: 'HO' },
  { kind: 'bike', make: 'TVS', model: 'Apache RTR 160', from: 2012, to: 2024, fuels: 'petrol', seg: 'sport', code: 'TV' },
  { kind: 'bike', make: 'Suzuki', model: 'Access 125', from: 2014, to: 2024, fuels: 'petrol', seg: 'scooter', code: 'SZ' }
]

const CATEGORIES = [
  { slug: 'filters', name: 'Filters' },
  { slug: 'brake-pads', name: 'Brake pads' },
  { slug: 'oils', name: 'Oils' },
  { slug: 'batteries', name: 'Batteries' },
  { slug: 'spark-plugs', name: 'Spark plugs' }
]

const BRAND_CODE: Record<string, string> = {
  Bosch: 'BOS', Purolator: 'PUR', Brembo: 'BRE', ASK: 'ASK', Castrol: 'CAS', Shell: 'SHL', Motul: 'MOT', Exide: 'EXD', Amaron: 'AMR', NGK: 'NGK'
}
const BRAND_PRICE: Record<string, number> = { Bosch: 1, Purolator: 0.88, Brembo: 1.25, ASK: 0.85 }

// Parts made for one vehicle. Price is the Bosch MRP for each segment that gets the part.
type Specific = { cat: string; name: string; type: string; brands: string[]; fuel?: string; spec: string; mrp: Partial<Record<Seg, number>>; oem: number }
const SPECIFIC: Specific[] = [
  { cat: 'filters', name: 'Oil Filter', type: 'OF', brands: ['Bosch', 'Purolator'], spec: 'Spin-on', oem: 16510, mrp: { hatch: 240, sedan: 290, suv: 420 } },
  { cat: 'filters', name: 'Oil Filter', type: 'OF', brands: ['Purolator'], spec: 'Cartridge', oem: 16510, mrp: { sport: 140, cruiser: 190 } },
  { cat: 'filters', name: 'Air Filter', type: 'AF', brands: ['Bosch', 'Purolator'], spec: 'Panel type', oem: 13780, mrp: { hatch: 340, sedan: 420, suv: 620 } },
  { cat: 'filters', name: 'Air Filter', type: 'AF', brands: ['Bosch'], spec: 'Element', oem: 13780, mrp: { commuter: 160, scooter: 180, sport: 260, cruiser: 380 } },
  { cat: 'filters', name: 'Fuel Filter', type: 'FF', brands: ['Bosch'], fuel: 'diesel', spec: 'Diesel, with water separator', oem: 15410, mrp: { hatch: 720, sedan: 860, suv: 1350 } },
  { cat: 'brake-pads', name: 'Front Brake Pads', type: 'BP', brands: ['Brembo', 'Bosch'], spec: 'Set of 4, front axle', oem: 55810, mrp: { hatch: 1450, sedan: 1850, suv: 2650 } },
  { cat: 'brake-pads', name: 'Front Brake Pads', type: 'BP', brands: ['Brembo', 'ASK'], spec: 'Pair, front disc', oem: 55810, mrp: { sport: 420, cruiser: 520 } },
  { cat: 'brake-pads', name: 'Brake Shoes', type: 'BS', brands: ['ASK'], spec: 'Pair, rear drum', oem: 53200, mrp: { commuter: 260, scooter: 280 } }
]

// Parts shared across many vehicles.
type Shared = { cat: string; name: string; type: string; brand: string; spec: string; mrp: number; segs: Seg[]; fuels?: string[] }
const CARS: Seg[] = ['hatch', 'sedan', 'suv']
const SHARED: Shared[] = [
  { cat: 'oils', name: 'Magnatec 5W-30 Engine Oil', type: 'EO', brand: 'Castrol', spec: '3.5 L, fully synthetic, petrol', mrp: 2450, segs: CARS, fuels: ['petrol', 'cng'] },
  { cat: 'oils', name: 'Helix HX7 10W-40 Engine Oil', type: 'EO', brand: 'Shell', spec: '3.5 L, semi synthetic, petrol', mrp: 1890, segs: CARS, fuels: ['petrol', 'cng'] },
  { cat: 'oils', name: 'Magnatec Diesel 5W-40 Engine Oil', type: 'EO', brand: 'Castrol', spec: '3.5 L, fully synthetic, diesel', mrp: 2650, segs: CARS, fuels: ['diesel'] },
  { cat: 'oils', name: 'Helix HX7 Diesel 10W-40 Engine Oil', type: 'EO', brand: 'Shell', spec: '4 L, semi synthetic, diesel', mrp: 2180, segs: CARS, fuels: ['diesel'] },
  { cat: 'oils', name: '8100 X-cess 5W-40 Engine Oil', type: 'EO', brand: 'Motul', spec: '4 L, fully synthetic', mrp: 3650, segs: ['suv', 'sedan'] },
  { cat: 'oils', name: 'Activ 4T 20W-40 Engine Oil', type: 'EO', brand: 'Castrol', spec: '1 L, for motorcycles', mrp: 435, segs: ['commuter', 'sport'] },
  { cat: 'oils', name: '3100 4T Gold 20W-50 Engine Oil', type: 'EO', brand: 'Motul', spec: '1 L, for motorcycles', mrp: 520, segs: ['commuter', 'sport', 'cruiser'] },
  { cat: 'oils', name: 'Activ Scooter 10W-30 Engine Oil', type: 'EO', brand: 'Castrol', spec: '0.8 L, for scooters', mrp: 365, segs: ['scooter'] },
  { cat: 'oils', name: 'Advance AX5 Scooter 10W-30 Engine Oil', type: 'EO', brand: 'Shell', spec: '0.8 L, for scooters', mrp: 340, segs: ['scooter'] },
  { cat: 'batteries', name: 'Mileage 35 Ah Battery', type: 'BT', brand: 'Exide', spec: '12 V, 35 Ah', mrp: 4650, segs: ['hatch'], fuels: ['petrol', 'cng'] },
  { cat: 'batteries', name: 'Go 35 Ah Battery', type: 'BT', brand: 'Amaron', spec: '12 V, 35 Ah', mrp: 4400, segs: ['hatch'], fuels: ['petrol', 'cng'] },
  { cat: 'batteries', name: 'Mileage 45 Ah Battery', type: 'BT', brand: 'Exide', spec: '12 V, 45 Ah', mrp: 5950, segs: ['sedan'] },
  { cat: 'batteries', name: 'Flo 45 Ah Battery', type: 'BT', brand: 'Amaron', spec: '12 V, 45 Ah', mrp: 5700, segs: ['sedan'] },
  { cat: 'batteries', name: 'Mileage 45 Ah Diesel Battery', type: 'BT', brand: 'Exide', spec: '12 V, 45 Ah, for diesel hatchbacks', mrp: 6100, segs: ['hatch'], fuels: ['diesel'] },
  { cat: 'batteries', name: 'Matrix 65 Ah Battery', type: 'BT', brand: 'Exide', spec: '12 V, 65 Ah', mrp: 8450, segs: ['suv'] },
  { cat: 'batteries', name: 'Pro 65 Ah Battery', type: 'BT', brand: 'Amaron', spec: '12 V, 65 Ah', mrp: 8200, segs: ['suv'] },
  { cat: 'batteries', name: 'Xplore 4 Ah Battery', type: 'BT', brand: 'Exide', spec: '12 V, 4 Ah, two wheeler', mrp: 1250, segs: ['commuter', 'scooter'] },
  { cat: 'batteries', name: 'Pro Bike Rider 4 Ah Battery', type: 'BT', brand: 'Amaron', spec: '12 V, 4 Ah, two wheeler', mrp: 1180, segs: ['commuter', 'scooter'] },
  { cat: 'batteries', name: 'Xplore 9 Ah Battery', type: 'BT', brand: 'Exide', spec: '12 V, 9 Ah, two wheeler', mrp: 2250, segs: ['sport', 'cruiser'] },
  { cat: 'batteries', name: 'Pro Bike Rider 9 Ah Battery', type: 'BT', brand: 'Amaron', spec: '12 V, 9 Ah, two wheeler', mrp: 2150, segs: ['sport', 'cruiser'] },
  { cat: 'spark-plugs', name: 'Standard Spark Plug', type: 'SP', brand: 'NGK', spec: 'Nickel, single piece', mrp: 165, segs: ['hatch', 'sedan'], fuels: ['petrol', 'cng'] },
  { cat: 'spark-plugs', name: 'Super Plus Spark Plug', type: 'SP', brand: 'Bosch', spec: 'Nickel yttrium, single piece', mrp: 150, segs: ['hatch', 'sedan'], fuels: ['petrol', 'cng'] },
  { cat: 'spark-plugs', name: 'Iridium IX Spark Plug', type: 'SP', brand: 'NGK', spec: 'Iridium, single piece', mrp: 640, segs: CARS, fuels: ['petrol', 'cng'] },
  { cat: 'spark-plugs', name: 'Two Wheeler Spark Plug', type: 'SP', brand: 'NGK', spec: 'Nickel, for commuters and scooters', mrp: 120, segs: ['commuter', 'scooter'] },
  { cat: 'spark-plugs', name: 'Two Wheeler Super Spark Plug', type: 'SP', brand: 'Bosch', spec: 'Nickel, two wheeler', mrp: 110, segs: ['commuter', 'scooter', 'sport'] },
  { cat: 'spark-plugs', name: 'Two Wheeler Iridium Spark Plug', type: 'SP', brand: 'NGK', spec: 'Iridium, two wheeler', mrp: 560, segs: ['sport', 'cruiser'] }
]

const ALIASES: Record<string, string[]> = {
  OF: ['oil filtar', 'oil filtr', 'engine oil filter'],
  AF: ['air cleaner', 'hawa filter', 'air filtar'],
  FF: ['diesel filter', 'fuel filtar'],
  BP: ['disc pad', 'brake pad', 'brk pad', 'disc brake pad'],
  BS: ['brake liner', 'brake shoe', 'drum shoe', 'liner'],
  EO: ['mobil', 'mobil oil', 'engine oil', 'lubricant', 'oil'],
  BT: ['batri', 'battery', 'bty'],
  SP: ['plug', 'spark plug', 'sparkplug']
}

const ALL = { filters: 'Bosch,Purolator', 'brake-pads': 'Brembo,Bosch,ASK', oils: 'Castrol,Shell,Motul', batteries: 'Exide,Amaron', 'spark-plugs': 'NGK,Bosch' }
type Shop = {
  name: string; owner: string; area: string; pin: string; lat: number; lng: number
  mode: 'SYNCED' | 'PING' | 'HUB'; software?: string; score?: number; syncedDaysAgo?: number
  cats: Record<string, string>
}
const SHOPS: Shop[] = [
  { name: 'Shree Auto Spares', owner: 'Mahesh Jadhav', area: 'Nana Peth', pin: '411002', lat: 18.5139, lng: 73.8672, mode: 'SYNCED', software: 'Tally', cats: ALL },
  { name: 'Deccan Motor Stores', owner: 'Anil Deshpande', area: 'Deccan Gymkhana', pin: '411004', lat: 18.5172, lng: 73.842, mode: 'SYNCED', software: 'Busy', cats: { filters: 'Bosch', 'brake-pads': 'Bosch,Brembo', oils: 'Castrol,Shell', 'spark-plugs': 'NGK,Bosch' } },
  { name: 'Kothrud Car Care Parts', owner: 'Sachin More', area: 'Kothrud', pin: '411038', lat: 18.508, lng: 73.809, mode: 'SYNCED', software: 'Vyapar', cats: { filters: 'Bosch,Purolator', 'brake-pads': 'Bosch', oils: 'Castrol,Motul', batteries: 'Amaron' } },
  { name: 'Sai Two Wheeler Spares', owner: 'Ravi Shinde', area: 'Sadashiv Peth', pin: '411030', lat: 18.5095, lng: 73.849, mode: 'SYNCED', software: 'Excel sheet', cats: { filters: 'Bosch,Purolator', 'brake-pads': 'ASK', oils: 'Castrol,Motul,Shell', batteries: 'Exide', 'spark-plugs': 'NGK,Bosch' } },
  { name: 'Aundh Auto Centre', owner: 'Prakash Nair', area: 'Aundh', pin: '411007', lat: 18.5585, lng: 73.8085, mode: 'SYNCED', software: 'Marg', syncedDaysAgo: 6, cats: ALL },
  { name: 'Camp Battery House', owner: 'Imran Shaikh', area: 'Camp', pin: '411001', lat: 18.516, lng: 73.8765, mode: 'SYNCED', software: 'Tally', cats: { batteries: 'Exide,Amaron', oils: 'Castrol,Shell' } },
  { name: 'Mahalaxmi Auto Parts', owner: 'Vijay Pawar', area: 'Nana Peth', pin: '411002', lat: 18.5146, lng: 73.869, mode: 'PING', score: 0.92, cats: ALL },
  { name: 'Ganesh Motors', owner: 'Sunil Kulkarni', area: 'Budhwar Peth', pin: '411002', lat: 18.5165, lng: 73.856, mode: 'PING', score: 0.85, cats: { filters: 'Bosch,Purolator', 'brake-pads': 'Brembo,Bosch', 'spark-plugs': 'NGK' } },
  { name: 'New Bharat Auto Stores', owner: 'Rajesh Gupta', area: 'Shivajinagar', pin: '411005', lat: 18.53, lng: 73.848, mode: 'PING', score: 0.7, cats: ALL },
  { name: 'Om Sai Spares', owner: 'Deepak Kamble', area: 'Parvati', pin: '411009', lat: 18.4968, lng: 73.8525, mode: 'PING', score: 0.8, cats: { filters: 'Purolator', 'brake-pads': 'ASK,Bosch', oils: 'Castrol', batteries: 'Exide', 'spark-plugs': 'NGK,Bosch' } },
  { name: 'Patil Auto Agencies', owner: 'Santosh Patil', area: 'Karve Nagar', pin: '411052', lat: 18.4902, lng: 73.8175, mode: 'PING', score: 0.88, cats: ALL },
  { name: 'Royal Bike Point', owner: 'Farhan Khan', area: 'Deccan Gymkhana', pin: '411004', lat: 18.518, lng: 73.8405, mode: 'PING', score: 0.75, cats: { filters: 'Bosch,Purolator', 'brake-pads': 'ASK,Brembo', oils: 'Motul,Castrol', batteries: 'Exide,Amaron', 'spark-plugs': 'NGK' } },
  { name: 'Siddhi Car Spares', owner: 'Nilesh Joshi', area: 'Model Colony', pin: '411016', lat: 18.5296, lng: 73.8375, mode: 'PING', score: 0.9, cats: { filters: 'Bosch,Purolator', 'brake-pads': 'Brembo,Bosch', oils: 'Shell,Motul', batteries: 'Amaron' } },
  { name: 'Balaji Auto Traders', owner: 'Kiran Bhosale', area: 'Kothrud', pin: '411038', lat: 18.5068, lng: 73.8065, mode: 'PING', score: 0.82, cats: ALL },
  { name: 'Trimurti Automobiles', owner: 'Amol Gaikwad', area: 'Baner', pin: '411045', lat: 18.5595, lng: 73.7875, mode: 'PING', score: 0.78, cats: ALL },
  { name: 'Shivneri Spare Parts', owner: 'Yogesh Thorat', area: 'Pashan', pin: '411021', lat: 18.5366, lng: 73.793, mode: 'PING', score: 0.6, cats: { filters: 'Bosch', oils: 'Castrol,Shell', 'spark-plugs': 'NGK,Bosch' } },
  { name: 'Jay Malhar Auto', owner: 'Ganesh Kale', area: 'Bibwewadi', pin: '411037', lat: 18.4695, lng: 73.8615, mode: 'PING', score: 0.86, cats: ALL },
  { name: 'Samarth Motors', owner: 'Vikas Chavan', area: 'Sinhagad Road', pin: '411041', lat: 18.4645, lng: 73.8185, mode: 'PING', score: 0.8, cats: ALL },
  { name: 'Swargate Auto Mart', owner: 'Rohit Salunke', area: 'Swargate', pin: '411042', lat: 18.502, lng: 73.863, mode: 'PING', score: 0.9, cats: { filters: 'Bosch,Purolator', 'brake-pads': 'Brembo,ASK', oils: 'Castrol,Shell,Motul', batteries: 'Exide', 'spark-plugs': 'Bosch' } },
  { name: 'Parts Kart Flagship Garage', owner: 'Parts Kart', area: 'Shivajinagar', pin: '411005', lat: 18.526, lng: 73.844, mode: 'HUB', cats: ALL }
]

const ZONES = [
  { name: 'Central Pune', lat: 18.5158, lng: 73.8567, radius: 5 },
  { name: 'West Pune', lat: 18.53, lng: 73.805, radius: 5 }
]
const PINCODES: [string, number, string, number, number][] = [
  ['411001', 0, 'Camp', 18.5167, 73.877],
  ['411002', 0, 'Budhwar Peth', 18.5158, 73.8567],
  ['411004', 0, 'Deccan Gymkhana', 18.5167, 73.8414],
  ['411005', 0, 'Shivajinagar', 18.5308, 73.8475],
  ['411009', 0, 'Parvati', 18.496, 73.853],
  ['411011', 0, 'Kasba Peth', 18.522, 73.859],
  ['411016', 0, 'Model Colony', 18.53, 73.837],
  ['411030', 0, 'Sadashiv Peth', 18.5089, 73.8478],
  ['411037', 0, 'Bibwewadi', 18.469, 73.862],
  ['411042', 0, 'Swargate', 18.5018, 73.8636],
  ['411007', 1, 'Aundh', 18.559, 73.8078],
  ['411021', 1, 'Pashan', 18.5362, 73.7925],
  ['411038', 1, 'Kothrud', 18.5074, 73.8077],
  ['411041', 1, 'Sinhagad Road', 18.464, 73.818],
  ['411045', 1, 'Baner', 18.559, 73.7868],
  ['411052', 1, 'Karve Nagar', 18.4897, 73.817],
  ['411058', 1, 'Warje', 18.482, 73.799]
]

const RIDERS: [string, number, number][] = [
  ['Akash Jagtap', 18.515, 73.856],
  ['Sagar Mane', 18.51, 73.83],
  ['Imtiaz Sayyed', 18.53, 73.845],
  ['Pravin Londhe', 18.508, 73.809],
  ['Tushar Shelke', 18.555, 73.805]
]

const round5 = (n: number) => Math.round(n / 5) * 5
const pad = (n: number, w: number) => String(n).padStart(w, '0')

function insert(table: string, row: Record<string, unknown>): number {
  const keys = Object.keys(row)
  return run(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, ...keys.map(k => row[k]))
}

export function seed() {
  const now = Date.now()
  const t = (offsetMs: number) => iso(now + offsetMs)

  for (const [key, value] of Object.entries(SETTING_DEFAULTS)) insert('settings', { key, value: String(value) })

  // ---- places ----
  const cityId = insert('cities', { name: 'Pune' })
  const zoneIds = ZONES.map(z => insert('zones', { city_id: cityId, name: z.name, lat: z.lat, lng: z.lng, radius_km: z.radius }))
  for (const [pincode, zi, area, lat, lng] of PINCODES) insert('pincodes', { pincode, zone_id: zoneIds[zi], area, lat, lng })

  // ---- catalog ----
  const catIds: Record<string, number> = {}
  for (const c of CATEGORIES) catIds[c.slug] = insert('categories', c)

  const vehIds = VEHICLES.map(v =>
    insert('vehicle_models', { kind: v.kind, make: v.make, model: v.model, year_from: v.from, year_to: v.to, fuels: v.fuels })
  )

  let serial = 100
  const addPart = (p: { cat: string; name: string; type: string; brand: string; spec: string; mrp: number; oem?: string; scarce?: boolean }) => {
    serial += 1
    const mrp = round5(p.mrp)
    const price = Math.min(mrp, round5(mrp * 0.92))
    const id = insert('parts', {
      category_id: catIds[p.cat],
      name: p.name,
      brand: p.brand,
      part_number: `${BRAND_CODE[p.brand]}-${p.type}-${pad(serial, 4)}`,
      oem_number: p.oem ?? null,
      spec: p.spec,
      mrp,
      price,
      sim_scarce: p.scarce ? 1 : 0
    })
    for (const alias of ALIASES[p.type] ?? []) insert('part_aliases', { category_id: catIds[p.cat], part_id: id, alias })
    return id
  }

  VEHICLES.forEach((v, vi) => {
    const fuels = v.fuels.split(',')
    for (const s of SPECIFIC) {
      const base = s.mrp[v.seg]
      if (!base) continue
      if (s.fuel && !fuels.includes(s.fuel)) continue
      for (const brand of s.brands) {
        // Two parts no shop in the demo stocks, so a request for them reaches the hub's desk.
        const scarce =
          (v.model === 'Innova Crysta' && s.type === 'FF') || (v.model === 'Classic 350' && s.type === 'BP' && brand === 'Brembo')
        const id = addPart({
          cat: s.cat,
          name: s.name,
          type: s.type,
          brand,
          spec: `${s.spec}. For ${v.make} ${v.model}`,
          mrp: base * (BRAND_PRICE[brand] ?? 1),
          oem: `${v.code}-${s.oem + vi + 1}`,
          scarce
        })
        insert('part_fitment', { part_id: id, vehicle_model_id: vehIds[vi], fuel: s.fuel ?? 'any' })
      }
    }
  })

  for (const s of SHARED) {
    const id = addPart(s)
    VEHICLES.forEach((v, vi) => {
      if (!s.segs.includes(v.seg)) return
      if (!s.fuels) return void insert('part_fitment', { part_id: id, vehicle_model_id: vehIds[vi], fuel: 'any' })
      for (const f of v.fuels.split(',')) if (s.fuels.includes(f)) insert('part_fitment', { part_id: id, vehicle_model_id: vehIds[vi], fuel: f })
    })
  }

  const parts = all<{ id: number; category_id: number; brand: string; sim_scarce: number; price: number }>(
    'SELECT id, category_id, brand, sim_scarce, price FROM parts'
  )

  // ---- people ----
  const user = (phone: string, name: string, role: string) => insert('users', { phone, name, role, created_at: t(-30 * DAY) })
  user('9000000001', 'Ops Admin', 'admin')
  user('9000000002', 'Garage Desk', 'garage')
  const customers = [
    user('9333333001', 'Demo Customer', 'customer'),
    user('9333333002', 'Demo Mechanic', 'mechanic'),
    user('9333333003', 'Neha Bapat', 'customer'),
    user('9333333004', 'Arjun Rao', 'customer')
  ]

  // ---- shops ----
  const storeIds: number[] = []
  SHOPS.forEach((s, i) => {
    const ownerId = s.mode === 'HUB' ? null : user(`91111100${pad(i + 1, 2)}`, s.owner, 'shop')
    const zi = PINCODES.find(p => p[0] === s.pin)![1]
    const id = insert('stores', {
      city_id: cityId,
      zone_id: zoneIds[zi],
      owner_user_id: ownerId,
      name: s.name,
      owner: s.owner,
      area: s.area,
      pincode: s.pin,
      lat: s.lat,
      lng: s.lng,
      inventory_mode: s.mode,
      billing_software: s.software ?? null,
      can_export: s.mode === 'SYNCED' ? 1 : 0,
      gstin: s.mode === 'HUB' ? null : `27DEMO${pad(i + 1, 4)}A1Z${i % 10}`,
      status: 'ACTIVE',
      is_open: 1,
      answer_score: s.score ?? 0.9,
      joined_at: t(-(20 + i) * DAY)
    })
    storeIds.push(id)
    for (const [slug, brands] of Object.entries(s.cats)) insert('store_categories', { store_id: id, category_id: catIds[slug], brands })
  })
  const hubId = storeIds[storeIds.length - 1]

  // Type A stock lists, as if each shop had uploaded its export.
  SHOPS.forEach((s, i) => {
    if (s.mode !== 'SYNCED') return
    const storeId = storeIds[i]
    const syncedAt = t(-(s.syncedDaysAgo ?? 0) * DAY - (2 + i) * HOUR)
    let matched = 0
    for (const p of parts) {
      const has = shopHasPart(storeId, p)
      // A few rows are wrong on purpose: the list says in stock, the shelf is empty. The confirm ping catches it.
      const phantom = !has && !p.sim_scarce && chance(storeId, p.id) < 0.04
      if (!has && !phantom) continue
      matched += 1
      insert('store_inventory', {
        store_id: storeId,
        part_id: p.id,
        quantity: 1 + Math.floor(chance(p.id, storeId) * 7),
        source: 'upload',
        last_synced_at: syncedAt
      })
    }
    insert('inventory_imports', {
      store_id: storeId,
      filename: `${s.name.toLowerCase().replace(/[^a-z]+/g, '-')}-stock.csv`,
      rows_total: matched + 6,
      rows_matched: matched,
      rows_review: 0,
      rows_unmatched: 6,
      created_at: syncedAt
    })
  })

  // Hub buffer stock: fast movers only.
  const fast = all<{ id: number }>(
    `SELECT p.id FROM parts p JOIN categories c ON c.id = p.category_id
     WHERE c.slug = 'oils' OR (c.slug = 'spark-plugs' AND p.brand = 'NGK') OR (c.slug = 'batteries' AND p.name LIKE '%4 Ah%')`
  )
  for (const p of fast) {
    insert('store_inventory', { store_id: hubId, part_id: p.id, quantity: 4 + (p.id % 6), source: 'hub', last_synced_at: t(0), last_confirmed_at: t(0) })
  }

  // ---- riders and bays ----
  RIDERS.forEach(([name, lat, lng], i) => {
    const uid = user(`92222200${pad(i + 1, 2)}`, name, 'rider')
    insert('riders', { user_id: uid, city_id: cityId, name, lat, lng })
  })
  insert('garage_bays', { city_id: cityId, name: 'Bay 1' })
  insert('garage_bays', { city_id: cityId, name: 'Bay 2' })

  // ---- a few days of history, so payouts, scores and reports are not empty ----
  const pingShops = SHOPS.map((s, i) => ({ s, id: storeIds[i] })).filter(x => x.s.mode !== 'HUB')
  const commissionPct = SETTING_DEFAULTS.commission_pct
  let codeN = 4100
  for (let n = 0; n < 16; n++) {
    const daysAgo = 3 - (n % 4 === 3 ? 0 : n % 3) // spread across the last three days and today
    const shop = pingShops[(n * 5 + 3) % pingShops.length]
    const part = parts.find(p => shopHasPart(shop.id, p) && (p.id + n) % 7 === 0) ?? parts.find(p => shopHasPart(shop.id, p))
    if (!part) continue
    const started = now - daysAgo * DAY - (n % 5) * HOUR - 40 * 60_000
    if (started > now - 50 * 60_000 && daysAgo === 0) continue
    const pin = PINCODES[(n * 3) % PINCODES.length]
    const fit = get<{ vehicle_model_id: number; fuel: string }>('SELECT vehicle_model_id, fuel FROM part_fitment WHERE part_id = ? LIMIT 1', part.id)
    const typeB = shop.s.mode === 'PING'
    const commission = Math.round((part.price * commissionPct) / 100)
    const reqId = insert('part_requests', {
      public_id: `seed${pad(n, 4)}`,
      user_id: customers[n % customers.length],
      part_id: part.id,
      vehicle_model_id: fit?.vehicle_model_id ?? null,
      fuel: fit?.fuel === 'any' ? 'petrol' : (fit?.fuel ?? 'petrol'),
      year: 2019,
      pincode: pin[0],
      zone_id: zoneIds[pin[1]],
      lat: pin[3],
      lng: pin[4],
      status: 'ORDERED',
      source: typeB ? 'TYPE_B' : 'TYPE_A',
      stock_label: typeB ? 'HELD' : 'IN_STOCK',
      wave: typeB ? 1 : 0,
      winner_store_id: shop.id,
      distance_km: 1.4 + (n % 4) * 0.6,
      offered_at: iso(started + 18_000),
      created_at: iso(started)
    })
    const orderId = insert('orders', {
      code: `PK-${(codeN += 7)}`,
      request_id: reqId,
      user_id: customers[n % customers.length],
      part_id: part.id,
      store_id: shop.id,
      source: typeB ? 'TYPE_B' : 'TYPE_A',
      vehicle_model_id: fit?.vehicle_model_id ?? null,
      year: 2019,
      fuel: fit?.fuel === 'any' ? 'petrol' : (fit?.fuel ?? 'petrol'),
      pincode: pin[0],
      zone_id: zoneIds[pin[1]],
      lat: pin[3],
      lng: pin[4],
      customer_name: ['Demo Customer', 'Demo Mechanic', 'Neha Bapat', 'Arjun Rao'][n % 4],
      address: `${12 + n}, ${pin[2]}`,
      delivery: 'door',
      payment: n % 3 === 0 ? 'cod' : 'upi',
      price: part.price,
      commission,
      status: 'DELIVERED',
      otp: pad(1000 + n * 37, 4),
      auto_advance: 0,
      created_at: iso(started + 110_000),
      updated_at: iso(started + 47 * 60_000)
    })
    run('UPDATE part_requests SET order_id = ? WHERE id = ?', orderId, reqId)
    const steps: [string, number, string | null][] = [
      ['REQUESTED', 0, null],
      ['OFFERED', 18_000, typeB ? 'First Yes from a shop nearby' : 'In stock on a synced stock list'],
      ['PLACED', 110_000, null],
      ['SHOP_CONFIRMED', 124_000, null],
      ['RIDER_ASSIGNED', 6 * 60_000, null],
      ['PICKED_UP', 21 * 60_000, 'Part number checked by photo and OTP'],
      ['DELIVERED', (41 + (n % 4) * 3) * 60_000, null]
    ]
    for (const [status, off, note] of steps) insert('order_events', { order_id: orderId, status, note, at: iso(started + off) })
    insert('payments', {
      order_id: orderId,
      request_id: reqId,
      user_id: customers[n % customers.length],
      method: n % 3 === 0 ? 'cod' : 'upi',
      amount: part.price,
      status: n % 3 === 0 ? 'COD_COLLECTED' : 'PAID',
      gateway_ref: n % 3 === 0 ? null : `pay_LOCAL${pad(n, 6)}`,
      created_at: iso(started + 100_000),
      paid_at: iso(started + 110_000)
    })
    insert('deliveries', {
      order_id: orderId,
      rider_id: 1 + (n % RIDERS.length),
      store_id: shop.id,
      token: `seedjob${pad(n, 4)}`,
      status: 'DROPPED',
      cash_collected: n % 3 === 0 ? 1 : 0,
      assigned_at: iso(started + 6 * 60_000),
      picked_at: iso(started + 21 * 60_000),
      dropped_at: iso(started + 44 * 60_000)
    })
    insert('payout_ledger', {
      store_id: shop.id,
      order_id: orderId,
      sale: part.price,
      commission,
      payout: part.price - commission,
      day: dayOf(started + 44 * 60_000)
    })
    if (typeB) {
      // The ping round behind this order: the winner said Yes, two others said No or stayed silent.
      const others = pingShops.filter(x => x.s.mode === 'PING' && x.id !== shop.id).slice(n % 5, (n % 5) + 2)
      const round: [number, string, number | null][] = [[shop.id, 'YES', 9000 + n * 400], ...others.map((o, k): [number, string, number | null] => [o.id, k === 0 ? 'NO' : 'EXPIRED', k === 0 ? 14_000 : null])]
      for (const [sid, status, msTaken] of round) {
        insert('pings', {
          token: `seedping${pad(n, 3)}${sid}`,
          request_id: reqId,
          store_id: sid,
          part_id: part.id,
          kind: 'AVAILABILITY',
          wave: 1,
          status,
          payout: part.price - commission,
          sent_at: iso(started + 1000),
          expires_at: iso(started + 121_000),
          delivered_at: iso(started + 1500),
          answered_at: msTaken ? iso(started + 1000 + msTaken) : null,
          answer_ms: msTaken
        })
      }
      run(
        `INSERT INTO store_inventory (store_id, part_id, quantity, source, last_confirmed_at) VALUES (?, ?, NULL, 'answer', ?)
         ON CONFLICT(store_id, part_id) DO UPDATE SET last_confirmed_at = excluded.last_confirmed_at`,
        shop.id,
        part.id,
        iso(started + 10_000)
      )
    }
  }

  // Pay out every finished day except yesterday and today, so the settlement screen has both kinds.
  const cutoff = dayOf(now - DAY)
  const groups = all<{ store_id: number; day: string; n: number; sales: number; commission: number; payout: number }>(
    `SELECT store_id, day, COUNT(*) n, SUM(sale) sales, SUM(commission) commission, SUM(payout) payout
     FROM payout_ledger WHERE day < ? GROUP BY store_id, day`,
    cutoff
  )
  for (const gr of groups) {
    const sid = insert('settlements', {
      store_id: gr.store_id,
      day: gr.day,
      orders_count: gr.n,
      sales: gr.sales,
      commission: gr.commission,
      payout: gr.payout,
      ref: `pout_LOCAL${gr.store_id}${gr.day.replace(/-/g, '')}`,
      paid_at: iso(Date.parse(`${gr.day}T18:00:00Z`) + DAY)
    })
    run('UPDATE payout_ledger SET settlement_id = ? WHERE store_id = ? AND day = ?', sid, gr.store_id, gr.day)
  }

  // "Request a part" desk
  insert('catalog_requests', {
    user_id: customers[2], name: 'Neha Bapat', phone: '9333333003', description: 'Clutch plate set, pressure plate included',
    vehicle: 'Maruti Suzuki Swift 2017 diesel', pincode: '411038', status: 'NEW', created_at: t(-5 * HOUR)
  })
  insert('catalog_requests', {
    user_id: customers[3], name: 'Arjun Rao', phone: '9333333004', description: 'Left side rear view mirror',
    vehicle: 'Honda Activa 2020 petrol', pincode: '411004', status: 'SOURCING', note: 'Two shops in Nana Peth checked. Calling the distributor.', created_at: t(-26 * HOUR)
  })
}
