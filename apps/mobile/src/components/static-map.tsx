/**
 * A small map picture with lettered pins (S shop, D drop or destination, R rider, H hub), drawn by
 * Google through the server's key: GET /api/maps/static. Without a key on the server there is no
 * picture, and the app says so and offers Google Maps instead. It never draws a stand-in map.
 */

import { Image } from 'expo-image';
import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { useApp } from '@/components/app-provider';
import { Link2, Small } from '@/components/ui';
import { colors, radius, space } from '@/theme';
import { serverUrl } from '@/utils/config';

export type MapPin = { label: 'S' | 'D' | 'R' | 'H'; lat: number | null | undefined; lng: number | null | undefined };

/** Google Maps at one point, for "Open in Google Maps". */
export const placeUrl = (lat: number, lng: number) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;

export function openLink(url: string) {
  Linking.openURL(url).catch(() => {});
}

export function StaticMap({ pins, link, legend, label }: { pins: MapPin[]; link?: string | null; legend?: string; label: string }) {
  const { area } = useApp();
  const [failed, setFailed] = useState<string | null>(null);
  const shown = pins.filter((p): p is { label: MapPin['label']; lat: number; lng: number } => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (!shown.length) return null;

  // Five decimals is about a metre; rounding keeps the address stable between polls.
  const m = shown.map((p) => `${p.label},${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join(';');
  const uri = `${serverUrl()}/api/maps/static?m=${encodeURIComponent(m)}`;
  const noKey = area?.maps.server === false;

  if (noKey || failed === uri) {
    return (
      <View style={styles.none}>
        <Small>{noKey ? 'Map preview needs a Google Maps key on the server.' : area ? 'The map preview could not be loaded right now.' : 'Map preview is not available.'}</Small>
        {link ? <Link2 title="Open in Google Maps" onPress={() => openLink(link)} /> : null}
      </View>
    );
  }
  return (
    <View style={{ gap: space.xs }}>
      <Image source={{ uri }} style={styles.map} contentFit="cover" accessibilityLabel={label} onError={() => setFailed(uri)} transition={150} />
      {legend ? <Small>{legend}</Small> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  map: { width: '100%', aspectRatio: 600 / 320, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.wash },
  none: { borderWidth: 1, borderStyle: 'dashed', borderColor: colors.lineStrong, borderRadius: radius.sm, padding: space.md, gap: space.sm },
});
