/**
 * Customer, step one: pick the vehicle and the pin code, then find one exact part by name or by
 * OEM number. The catalog gives the price.
 */

import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { useApp } from '@/components/app-provider';
import { PartIcon } from '@/components/part-line';
import { B, Btn, Chip, Empty, ErrorNote, H1, H2, Input, Loading, LocalNote, Mono, Panel, Pick, Row, Rule, Screen, Small, Soft, Stack2, T } from '@/components/ui';
import { useAction } from '@/hooks/use-api';
import { colors, space } from '@/theme';
import { api, parseQuery, rupees, toQuery } from '@/utils/api';
import { storage } from '@/utils/storage';
import type { Category, PinInfo, SearchResult, Vehicle } from '@/utils/types';

const cap = (s: string) => (s === 'cng' ? 'CNG' : s[0].toUpperCase() + s.slice(1));
const SAVED = 'pk.vehicle.v1';
type Saved = { v: number; y: number; f: string; pin: string };

function loadSaved(): Saved | null {
  try {
    return JSON.parse(storage.get(SAVED) ?? 'null');
  } catch {
    return null;
  }
}

export function Search() {
  const { demo } = useApp();
  const [catalog, setCatalog] = useState<{ vehicles: Vehicle[]; categories: Category[] } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saved] = useState(loadSaved);
  const [kind, setKind] = useState<'car' | 'bike'>('car');
  const [make, setMake] = useState('');
  const [vehicleId, setVehicleId] = useState(saved?.v ?? 0);
  const [year, setYear] = useState(saved?.y ?? 0);
  const [fuel, setFuel] = useState(saved?.f ?? '');
  const [pincode, setPincode] = useState(saved?.pin ?? '');
  const [pinInfo, setPinInfo] = useState<PinInfo | null>(null);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [found, setFound] = useState<{ key: string; parts: SearchResult[]; byNumber: boolean } | null>(null);
  const { busy, error, run } = useAction();

  useEffect(() => {
    let live = true;
    api<{ vehicles: Vehicle[]; categories: Category[] }>('/catalog/vehicles')
      .then((out) => live && setCatalog(out))
      .catch((e: Error) => live && setLoadError(e.message));
    return () => {
      live = false;
    };
  }, []);

  const vehicles = catalog?.vehicles ?? [];
  const vehicle = vehicles.find((v) => v.id === vehicleId);
  // Until a make is tapped, the remembered vehicle decides which make and type are shown.
  const shownKind = make ? kind : (vehicle?.kind ?? kind);
  const shownMake = make || vehicle?.make || '';
  const makes = [...new Set(vehicles.filter((v) => v.kind === shownKind).map((v) => v.make))];
  const models = vehicles.filter((v) => v.kind === shownKind && v.make === shownMake);
  const years = vehicle ? Array.from({ length: vehicle.yearTo - vehicle.yearFrom + 1 }, (_, i) => vehicle.yearTo - i) : [];

  useEffect(() => {
    if (!/^\d{6}$/.test(pincode)) return;
    let live = true;
    api<PinInfo>(`/pincode/${pincode}`).then((p) => live && setPinInfo(p)).catch(() => {});
    return () => {
      live = false;
    };
  }, [pincode]);

  const pin = pinInfo?.pincode === pincode ? pinInfo : null;
  const ready = Boolean(vehicle && year && fuel && pin?.serviceable);
  const searchKey = ready && vehicle ? `${vehicle.id}|${fuel}|${q}|${category}` : '';
  const results = found && found.key === searchKey ? found : null;

  useEffect(() => {
    if (vehicle && year && fuel) storage.set(SAVED, JSON.stringify({ v: vehicle.id, y: year, f: fuel, pin: pincode }));
  }, [vehicle, year, fuel, pincode]);

  useEffect(() => {
    if (!searchKey || !vehicle) return;
    let live = true;
    const t = setTimeout(() => {
      api<{ parts: SearchResult[]; byNumber: boolean }>(`/catalog/search?${toQuery({ vehicleId: String(vehicle.id), fuel, q, category })}`)
        .then((out) => live && setFound({ key: searchKey, ...out }))
        .catch(() => live && setFound({ key: searchKey, parts: [], byNumber: false }));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [searchKey, vehicle, fuel, q, category]);

  const pickKind = (k: 'car' | 'bike') => {
    setKind(k);
    setMake(vehicles.find((v) => v.kind === k)?.make ?? '');
    setVehicleId(0);
  };
  const pickMake = (m: string) => {
    setKind(shownKind);
    setMake(m);
    setVehicleId(0);
  };
  const pickModel = (v: Vehicle) => {
    setVehicleId(v.id);
    setYear((y) => (y >= v.yearFrom && y <= v.yearTo ? y : v.yearTo));
    setFuel((f) => (v.fuels.includes(f) ? f : v.fuels[0]));
  };

  /** Fill everything in from a ready-made request. */
  const fillFrom = (link: string) => {
    const p = parseQuery(link);
    const v = vehicles.find((x) => x.id === Number(p.v));
    if (!v) return;
    setKind(v.kind);
    setMake(v.make);
    setVehicleId(v.id);
    setYear(Number(p.y) || v.yearTo);
    setFuel(p.f || v.fuels[0]);
    setPincode(p.pin ?? '');
    setQ(p.q ?? '');
    setCategory('');
  };

  const check = (part: SearchResult) =>
    run(`check-${part.id}`, async () => {
      const out = await api<{ id: string }>('/requests', { partId: part.id, vehicleId, year, fuel, pincode });
      router.push(`/check/${out.id}`);
    });

  if (loadError) return <Screen><ErrorNote>{loadError}</ErrorNote><Btn tone="line" title="Change the server address" onPress={() => router.push('/server')} /></Screen>;
  if (!catalog) return <Screen><Loading label="Loading the catalog" /></Screen>;

  return (
    <Screen>
      <Stack2 gap={space.sm}>
        <H1>Find a part</H1>
        <Soft>Tell us the vehicle and where you are. We check the shops near you and bring it over.</Soft>
      </Stack2>

      <Panel>
        <Row between>
          <H2>Your vehicle</H2>
          <Row gap={space.sm}>
            <Pick label="Car" selected={shownKind === 'car'} onPress={() => pickKind('car')} />
            <Pick label="Bike" selected={shownKind === 'bike'} onPress={() => pickKind('bike')} />
          </Row>
        </Row>
        <Small>Make</Small>
        <Row wrap gap={space.sm}>
          {makes.map((m) => <Pick key={m} label={m} selected={shownMake === m} onPress={() => pickMake(m)} />)}
        </Row>
        {shownMake ? (
          <>
            <Small>Model</Small>
            <Row wrap gap={space.sm}>
              {models.map((m) => <Pick key={m.id} label={m.model} selected={vehicleId === m.id} onPress={() => pickModel(m)} />)}
            </Row>
          </>
        ) : null}
        {vehicle ? (
          <>
            <Small>Year</Small>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
              {years.map((y) => <Pick key={y} label={String(y)} selected={year === y} onPress={() => setYear(y)} />)}
            </ScrollView>
            {vehicle.fuels.length > 1 ? (
              <>
                <Small>Fuel</Small>
                <Row wrap gap={space.sm}>
                  {vehicle.fuels.map((f) => <Pick key={f} label={cap(f)} selected={fuel === f} onPress={() => setFuel(f)} />)}
                </Row>
              </>
            ) : null}
          </>
        ) : null}
        <Rule />
        <Input
          label="Delivery pin code" keyboardType="number-pad" inputMode="numeric" maxLength={6} placeholder="6 digits"
          value={pincode} onChangeText={(v) => setPincode(v.replace(/\D/g, ''))}
          hint={pin?.serviceable ? `${pin.area}, ${pin.city}. We deliver here.` : pin ? 'We are not in this pin code yet.' : 'We use it to find shops inside your delivery radius.'}
        />
      </Panel>

      {demo?.scenarios.length ? (
        <LocalNote>
          <Small><B>Local build.</B> Ready-made requests, one for each path. Tap one to fill everything in.</Small>
          <Row wrap gap={space.sm}>
            {demo.scenarios.map((s) => <Pick key={s.key} label={s.title} selected={false} onPress={() => fillFrom(s.link)} />)}
          </Row>
        </LocalNote>
      ) : null}

      {ready && vehicle ? (
        <>
          <Input label="Which part?" placeholder="Part name or OEM number" autoCapitalize="none" autoCorrect={false} returnKeyType="search" value={q} onChangeText={setQ} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
            <Pick label="All" selected={category === ''} onPress={() => setCategory('')} />
            {catalog.categories.map((c) => <Pick key={c.slug} label={c.name} selected={category === c.slug} onPress={() => setCategory(c.slug)} />)}
          </ScrollView>
          <ErrorNote>{error}</ErrorNote>
          {!results ? (
            <Loading label="Searching" />
          ) : results.parts.length ? (
            <Panel>
              <Mono style={{ color: colors.soft }}>
                {results.parts.length} {results.parts.length === 1 ? 'part' : 'parts'} for {vehicle.make} {vehicle.model} {year} {cap(fuel)}
                {results.byNumber ? ', matched by number' : ''}
              </Mono>
              {results.parts.map((p, i) => (
                <View key={p.id} style={[styles.result, i > 0 && styles.resultRule]}>
                  <PartIcon category={p.category} />
                  <View style={styles.resultBody}>
                    <T style={styles.bold}>{p.title}</T>
                    <Mono style={{ color: colors.soft }}>{p.partNumber}{p.oemNumber ? ` · OEM ${p.oemNumber}` : ''}</Mono>
                    {p.spec ? <Small>{p.spec}</Small> : null}
                    <Row between style={{ marginTop: space.sm }}>
                      <Row gap={space.sm}>
                        <Mono style={styles.price}>{rupees(p.price)}</Mono>
                        {p.mrp > p.price ? <Mono style={styles.strike}>{rupees(p.mrp)}</Mono> : null}
                      </Row>
                      {p.fits ? (
                        <Btn size="sm" title="Check availability" busy={busy === `check-${p.id}`} disabled={Boolean(busy)} onPress={() => check(p)} />
                      ) : (
                        <Chip tone="dash" label="Does not fit this vehicle" />
                      )}
                    </Row>
                  </View>
                </View>
              ))}
            </Panel>
          ) : (
            <Empty>{q ? `Nothing in the catalog matches “${q}” for this vehicle.` : 'No parts in this category for this vehicle yet.'} The launch catalog covers filters, brake pads, oils, batteries and spark plugs.</Empty>
          )}
        </>
      ) : (
        <Empty>Choose your vehicle and enter a pin code we deliver to. The parts that fit will show here.</Empty>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  bold: { fontWeight: '600' },
  result: { flexDirection: 'row', gap: space.md, paddingTop: space.md },
  resultRule: { borderTopWidth: 1, borderTopColor: colors.line },
  resultBody: { flex: 1, gap: 2 },
  price: { fontSize: 18, lineHeight: 24 },
  strike: { color: colors.faint, textDecorationLine: 'line-through' },
});
