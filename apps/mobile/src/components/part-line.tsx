/** One part: its line drawing, name, numbers and the vehicle it is for. */

import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { Mono, Small } from '@/components/ui';
import { colors, radius, space } from '@/theme';
import type { Part } from '@/utils/types';

// Line drawings of the five launch categories. They stand in for part photos until real ones exist.
const ICONS: Record<string, ReactNode> = {
  filters: (
    <>
      <Rect x="9" y="7" width="22" height="26" rx="3" />
      <Path d="M13 7v26M17 7v26M21 7v26M25 7v26M29 7v26" strokeWidth={1} />
      <Path d="M15 7V4h10v3" />
    </>
  ),
  'brake-pads': (
    <>
      <Path d="M8 28c0-9 5-16 12-16s12 7 12 16H8Z" />
      <Path d="M12 28c1-6 4-10 8-10s7 4 8 10" strokeWidth={1} />
      <Circle cx="11" cy="31" r="1.4" />
      <Circle cx="29" cy="31" r="1.4" />
    </>
  ),
  oils: (
    <>
      <Path d="M12 14h12l5 6v13H12V14Z" />
      <Path d="M15 14v-4h7v4M24 10h4l3 4" />
      <Path d="M20 21c-2 3-3 4.5-3 6a3 3 0 0 0 6 0c0-1.5-1-3-3-6Z" strokeWidth={1.2} />
    </>
  ),
  batteries: (
    <>
      <Rect x="6" y="12" width="28" height="20" rx="2" />
      <Path d="M11 12V9h5v3M24 12V9h5v3" />
      <Path d="M11 21h5M24 21h5M26.5 18.5v5" strokeWidth={1.4} />
    </>
  ),
  'spark-plugs': (
    <>
      <Path d="M17 4h6v6h-6zM16 10h8v6h-8zM18 16h4v10h-4z" />
      <Path d="M17 26h6l-1 5h-4l-1-5ZM19 31v3h4v2" />
      <Path d="M16 12h8M16 14h8" strokeWidth={1} />
    </>
  ),
};

export function PartIcon({ category, large }: { category: string; large?: boolean }) {
  const box = large ? 72 : 52;
  return (
    <View style={[styles.icon, { width: box, height: box }]}>
      <Svg width={box * 0.58} height={box * 0.58} viewBox="0 0 40 40" fill="none" stroke={colors.ink} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
        {ICONS[category] ?? <Circle cx="20" cy="20" r="11" />}
      </Svg>
    </View>
  );
}

/** With the customer's vehicle shown, the spec drops its own "For <model>" so it is not said twice. */
const specFor = (spec: string | null, vehicle?: string | null) => (vehicle && spec ? spec.replace(/\.?\s*For [^.]+$/, '') : spec);

export function PartLine({ part, vehicle, large }: { part: Part; vehicle?: string | null; large?: boolean }) {
  const spec = specFor(part.spec, vehicle);
  return (
    <View style={styles.row}>
      <PartIcon category={part.category} large={large} />
      <View style={styles.body}>
        <Text style={large ? styles.titleLarge : styles.title}>{part.title}</Text>
        <Mono style={styles.soft}>
          {part.partNumber}
          {part.oemNumber ? ` · OEM ${part.oemNumber}` : ''}
        </Mono>
        {spec ? <Small>{spec}</Small> : null}
        {vehicle ? <Small>For {vehicle}</Small> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  body: { flex: 1, gap: 2 },
  icon: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 16, lineHeight: 21, fontWeight: '600', color: colors.ink },
  titleLarge: { fontSize: 21, lineHeight: 26, fontWeight: '600', letterSpacing: -0.3, color: colors.ink },
  soft: { color: colors.soft },
});
