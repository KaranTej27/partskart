/**
 * Add a saved delivery address. When the server has a Google Maps key, the customer searches for the
 * place and the address lands on the map; without one, they type the address and the pin code.
 */

import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useApp } from '@/components/app-provider';
import { Btn, ErrorNote, Input, Pick, Row, Small, Stack2, T } from '@/components/ui';
import { useAction } from '@/hooks/use-api';
import { colors, space } from '@/theme';
import { api, toQuery } from '@/utils/api';
import type { Address, Place, PlaceHit } from '@/utils/types';

const LABELS = ['Home', 'Work', 'Workshop'];
type Saved = { id: number; located: boolean; addresses: Address[] };

export function AddressForm({ defaultPincode, onSaved, onCancel }: { defaultPincode?: string; onSaved: (out: Saved) => void; onCancel?: () => void }) {
  const { area } = useApp();
  // One id per form, so Google bills the searches and the final pick as one session.
  const [session] = useState(() => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);
  const [label, setLabel] = useState('Home');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<{ q: string; results: PlaceHit[] } | null>(null);
  const [searchOff, setSearchOff] = useState(false);
  const [picked, setPicked] = useState<(Place & { placeId: string }) | null>(null);
  const [line, setLine] = useState('');
  const [pincode, setPincode] = useState(defaultPincode ?? '');
  const { busy, error, run } = useAction();

  const searchable = area?.maps.server === true && !searchOff;
  const query = q.trim();

  useEffect(() => {
    if (!searchable || picked || query.length < 3) return;
    let live = true;
    const t = setTimeout(() => {
      api<{ enabled: boolean; results: PlaceHit[] }>(`/maps/autocomplete?${toQuery({ q: query, session })}`)
        .then((out) => {
          if (!live) return;
          if (!out.enabled) setSearchOff(true);
          setHits({ q: query, results: out.results });
        })
        .catch(() => live && setHits({ q: query, results: [] }));
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, searchable, picked, session]);

  const pick = (hit: PlaceHit) =>
    run('pick', async () => {
      const place = await api<Place>(`/maps/place/${encodeURIComponent(hit.placeId)}?${toQuery({ session })}`);
      setPicked({ ...place, placeId: hit.placeId });
      setLine(place.formatted);
      if (place.pincode) setPincode(place.pincode);
    });

  const save = () =>
    run('save', async () => {
      const out = await api<Saved>('/profile/addresses', {
        label, line: line.trim(), pincode,
        ...(picked ? { lat: picked.lat, lng: picked.lng, placeId: picked.placeId, session } : {}),
      });
      onSaved(out);
    });

  const shownHits = hits && hits.q === query && !picked ? hits.results : [];

  return (
    <Stack2>
      <Small>Label</Small>
      <Row wrap gap={space.sm}>
        {LABELS.map((l) => <Pick key={l} label={l} selected={label === l} onPress={() => setLabel(l)} />)}
      </Row>

      {searchable && !picked ? (
        <>
          <Input label="Search for the address" placeholder="Building, street or area" autoCorrect={false} value={q} onChangeText={setQ} hint="Pick it from the list so the rider gets an exact pin." />
          {shownHits.length ? (
            <View style={styles.hits}>
              {shownHits.map((h, i) => (
                <Pressable key={h.placeId} accessibilityRole="button" onPress={() => pick(h)} style={({ pressed }) => [styles.hit, i > 0 && styles.hitRule, pressed && { opacity: 0.6 }]}>
                  <T style={{ fontWeight: '600' }}>{h.main}</T>
                  {h.secondary ? <Small>{h.secondary}</Small> : null}
                </Pressable>
              ))}
            </View>
          ) : hits && hits.q === query && query.length >= 3 ? (
            <Small>No places match. Type the address yourself below.</Small>
          ) : null}
        </>
      ) : null}

      {picked ? (
        <Stack2 gap={space.xs}>
          <Small>Pin from Google Maps{picked.serviceable ? '' : '. We do not deliver to this pin code yet.'}</Small>
          <Row>
            <Btn size="sm" tone="line" title="Search again" onPress={() => { setPicked(null); setQ(''); setHits(null); }} />
          </Row>
        </Stack2>
      ) : null}

      <Input
        label="Address" multiline placeholder="Flat or shop number, building, street, landmark" autoComplete="street-address"
        value={line} onChangeText={setLine}
        hint={picked ? 'Add the flat or shop number and a landmark, so the rider finds the door.' : undefined}
      />
      <Input label="Pin code" keyboardType="number-pad" inputMode="numeric" maxLength={6} value={pincode} onChangeText={(v) => setPincode(v.replace(/\D/g, ''))} />
      {area && !area.maps.server ? (
        <Small>Google Maps is not set up on the server, so this address is not put on the map. The rider is sent to your pin code area and finds the door from the address.</Small>
      ) : null}

      <ErrorNote>{error}</ErrorNote>
      <Btn title="Save address" busy={busy === 'save'} disabled={line.trim().length < 6 || pincode.length !== 6 || busy === 'pick'} onPress={save} />
      {onCancel ? <Btn tone="ghost" title="Cancel" onPress={onCancel} /> : null}
    </Stack2>
  );
}

const styles = StyleSheet.create({
  hits: { borderWidth: 1, borderColor: colors.lineStrong, borderRadius: 8, backgroundColor: colors.surface },
  hit: { paddingHorizontal: space.md, paddingVertical: space.sm + 2, gap: 2 },
  hitRule: { borderTopWidth: 1, borderTopColor: colors.line },
});
