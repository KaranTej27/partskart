/** The app's small kit of parts: text, buttons, inputs, panels and chips. */

import type { ReactNode } from 'react';
import {
  ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View,
  type StyleProp, type TextInputProps, type TextProps, type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors, maxWidth, mono, radius, space } from '@/theme';

// ---------- layout ----------
export function Screen({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <SafeAreaView style={styles.safe} edges={['bottom', 'left', 'right']}>
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets>
        <View style={styles.column}>{children}</View>
      </ScrollView>
      {footer}
    </SafeAreaView>
  );
}

export const Stack2 = ({ children, gap = space.md, style }: { children: ReactNode; gap?: number; style?: StyleProp<ViewStyle> }) => (
  <View style={[{ gap }, style]}>{children}</View>
);

export const Row = ({ children, between, wrap, gap = space.md, style }: { children: ReactNode; between?: boolean; wrap?: boolean; gap?: number; style?: StyleProp<ViewStyle> }) => (
  <View style={[styles.row, { gap }, between && styles.between, wrap && styles.wrap, style]}>{children}</View>
);

// ---------- text ----------
type TProps = TextProps & { onInk?: boolean };
export const H1 = ({ style, onInk, ...p }: TProps) => <Text accessibilityRole="header" style={[styles.h1, onInk && styles.onInk, style]} {...p} />;
export const H2 = ({ style, onInk, ...p }: TProps) => <Text accessibilityRole="header" style={[styles.h2, onInk && styles.onInk, style]} {...p} />;
export const T = ({ style, onInk, ...p }: TProps) => <Text style={[styles.t, onInk && styles.onInk, style]} {...p} />;
export const Soft = ({ style, onInk, ...p }: TProps) => <Text style={[styles.soft, onInk && styles.onInkSoft, style]} {...p} />;
export const Small = ({ style, onInk, ...p }: TProps) => <Text style={[styles.small, onInk && styles.onInkSoft, style]} {...p} />;
export const Mono = ({ style, onInk, ...p }: TProps) => <Text style={[styles.mono, onInk && styles.onInk, style]} {...p} />;
/** Bold words inside a sentence. Takes the size of the text around it. */
export const B = ({ style, ...p }: TextProps) => <Text style={[styles.b, style]} {...p} />;

// ---------- surfaces ----------
export function Panel({ children, ink, strong, style }: { children: ReactNode; ink?: boolean; strong?: boolean; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.panel, ink && styles.panelInk, strong && styles.panelStrong, style]}>{children}</View>;
}

/** A note about something that only exists because this is the local build. */
export const LocalNote = ({ children }: { children: ReactNode }) => <View style={styles.local}>{children}</View>;

export const ErrorNote = ({ children }: { children?: ReactNode }) =>
  children ? (
    <View style={styles.error} accessibilityRole="alert">
      <Text style={styles.errorText}>{children}</Text>
    </View>
  ) : null;

export const Loading = ({ label = 'Loading' }: { label?: string }) => (
  <View style={styles.loading}>
    <ActivityIndicator color={colors.ink} />
    <Soft>{label}</Soft>
  </View>
);

export const Empty = ({ children }: { children: ReactNode }) => (
  <View style={styles.empty}>
    <Soft style={styles.center}>{children}</Soft>
  </View>
);

export const Rule = () => <View style={styles.rule} />;

/** Label on the left, value on the right. */
export function Facts({ rows, onInk }: { rows: [string, ReactNode][]; onInk?: boolean }) {
  return (
    <View style={{ gap: space.sm }}>
      {rows.map(([label, value]) => (
        <View key={label} style={styles.fact}>
          <Soft onInk={onInk}>{label}</Soft>
          {typeof value === 'string' ? <T onInk={onInk} style={styles.factValue}>{value}</T> : <View style={styles.factNode}>{value}</View>}
        </View>
      ))}
    </View>
  );
}

// ---------- controls ----------
type BtnProps = { title: string; onPress?: () => void; tone?: 'solid' | 'line' | 'ghost'; size?: 'md' | 'sm' | 'huge'; busy?: boolean; disabled?: boolean; onInk?: boolean; style?: StyleProp<ViewStyle> };
export function Btn({ title, onPress, tone = 'solid', size = 'md', busy, disabled, onInk, style }: BtnProps) {
  const off = disabled || busy;
  const solid = tone === 'solid';
  const fg = solid ? (onInk ? colors.ink : '#ffffff') : onInk ? colors.onInk : colors.ink;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(off), busy: Boolean(busy) }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.btn,
        size === 'sm' && styles.btnSm,
        size === 'huge' && styles.btnHuge,
        solid && { backgroundColor: onInk ? colors.onInk : colors.ink, borderColor: onInk ? colors.onInk : colors.ink },
        tone === 'line' && { borderColor: onInk ? colors.onInk : colors.ink },
        tone === 'ghost' && styles.btnGhost,
        off && styles.off,
        pressed && styles.pressed,
        style,
      ]}>
      {busy ? <ActivityIndicator color={fg} size="small" /> : null}
      <Text style={[styles.btnText, size === 'sm' && styles.btnTextSm, size === 'huge' && styles.btnTextHuge, { color: fg }]}>{title}</Text>
    </Pressable>
  );
}

export function Link2({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="link" onPress={onPress} hitSlop={8}>
      <Text style={styles.link}>{title}</Text>
    </Pressable>
  );
}

export function Input({ label, hint, style, ...rest }: TextInputProps & { label: string; hint?: ReactNode }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput accessibilityLabel={label} placeholderTextColor={colors.faint} style={[styles.input, rest.multiline && styles.inputMulti, style]} {...rest} />
      {hint ? typeof hint === 'string' ? <Small>{hint}</Small> : hint : null}
    </View>
  );
}

export function Chip({ label, tone = 'line', onInk }: { label: string; tone?: 'line' | 'solid' | 'dash' | 'soft'; onInk?: boolean }) {
  return (
    <View style={[styles.chip, tone === 'solid' && styles.chipSolid, tone === 'dash' && styles.chipDash, tone === 'soft' && styles.chipSoft, onInk && styles.chipOnInk]}>
      <Text style={[styles.chipText, tone === 'solid' && { color: '#ffffff' }, tone === 'soft' && { color: colors.soft }, onInk && { color: colors.onInk }]}>{label}</Text>
    </View>
  );
}

/** A chip you can press: used for make, model, year, fuel and category. */
export function Pick({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.pick, selected && styles.pickOn, pressed && styles.pressed]}>
      <Text style={[styles.pickText, selected && { color: '#ffffff' }]}>{label}</Text>
    </Pressable>
  );
}

/** A choice card, for delivery and payment. */
export function Choice({ title, sub, selected, onPress, style }: { title: string; sub?: string; selected: boolean; onPress: () => void; style?: StyleProp<ViewStyle> }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.choice, selected && styles.choiceOn, pressed && styles.pressed, style]}>
      <View style={styles.flex}>
        <Text style={styles.choiceTitle}>{title}</Text>
        {sub ? <Small>{sub}</Small> : null}
      </View>
      <View style={[styles.radio, selected && styles.radioOn]} />
    </Pressable>
  );
}

/** A box to tick, for things the person must confirm, such as cash collected. */
export function Check({ label, value, onChange }: { label: string; value: boolean; onChange: (next: boolean) => void }) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: value }}
      onPress={() => onChange(!value)}
      style={({ pressed }) => [styles.choice, value && styles.choiceOn, pressed && styles.pressed]}>
      <View style={[styles.box, value && styles.boxOn]}>{value ? <Text style={styles.tick}>✓</Text> : null}</View>
      <Text style={[styles.choiceTitle, styles.flex]}>{label}</Text>
    </Pressable>
  );
}

/** A short list of plain sentences. */
export function Bullets({ items, onInk }: { items: string[]; onInk?: boolean }) {
  return (
    <View style={{ gap: space.sm }}>
      {items.map((item) => (
        <View key={item} style={[styles.row, { gap: space.sm, alignItems: 'flex-start' }]}>
          <Text style={[styles.t, onInk && styles.onInk]}>•</Text>
          <Text style={[styles.t, styles.flex, onInk && styles.onInk]}>{item}</Text>
        </View>
      ))}
    </View>
  );
}

export function Toggle({ label, value, onChange, disabled }: { label: string; value: boolean; onChange: (next: boolean) => void; disabled?: boolean }) {
  return (
    <View style={[styles.row, styles.between, { gap: space.md }]}>
      <Text style={[styles.t, styles.flex, { fontWeight: '500' }]}>{label}</Text>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ false: colors.lineStrong, true: colors.ink }}
        thumbColor="#ffffff"
      />
    </View>
  );
}

/** A thin bar that empties as time runs out. */
export const Bar = ({ fraction, onInk }: { fraction: number; onInk?: boolean }) => (
  <View style={[styles.bar, onInk && { backgroundColor: 'rgba(243,243,243,0.2)' }]}>
    <View style={[styles.barFill, onInk && { backgroundColor: colors.onInk }, { width: `${Math.max(0, Math.min(1, fraction)) * 100}%` }]} />
  </View>
);

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safe: { flex: 1, backgroundColor: colors.canvas },
  scroll: { padding: space.lg, paddingBottom: space.xxl, alignItems: 'center' },
  column: { width: '100%', maxWidth, gap: space.lg },
  row: { flexDirection: 'row', alignItems: 'center' },
  between: { justifyContent: 'space-between' },
  wrap: { flexWrap: 'wrap' },
  center: { textAlign: 'center' },

  h1: { fontSize: 30, lineHeight: 34, fontWeight: '600', letterSpacing: -0.8, color: colors.ink },
  h2: { fontSize: 20, lineHeight: 25, fontWeight: '600', letterSpacing: -0.3, color: colors.ink },
  t: { fontSize: 16, lineHeight: 23, color: colors.ink },
  soft: { fontSize: 16, lineHeight: 23, color: colors.soft },
  small: { fontSize: 14, lineHeight: 20, color: colors.soft },
  mono: { fontFamily: mono, fontSize: 13, lineHeight: 19, color: colors.ink },
  b: { fontWeight: '600', color: colors.ink },
  onInk: { color: colors.onInk },
  onInkSoft: { color: colors.onInkSoft },

  panel: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: space.lg, gap: space.md },
  panelInk: { backgroundColor: colors.ink, borderColor: colors.ink },
  panelStrong: { borderWidth: 2, borderColor: colors.ink, borderRadius: radius.lg },
  local: { borderWidth: 1, borderStyle: 'dashed', borderColor: colors.lineStrong, borderRadius: radius.md, padding: space.md, gap: space.sm },
  error: { borderWidth: 1, borderColor: colors.ink, borderRadius: radius.sm, backgroundColor: colors.surface, padding: space.md },
  errorText: { fontSize: 14, lineHeight: 20, fontWeight: '500', color: colors.ink },
  loading: { flexDirection: 'row', gap: space.md, alignItems: 'center', justifyContent: 'center', paddingVertical: 48 },
  empty: { borderWidth: 1, borderStyle: 'dashed', borderColor: colors.lineStrong, borderRadius: radius.md, padding: space.xl },
  rule: { height: 1, backgroundColor: colors.line },
  fact: { flexDirection: 'row', justifyContent: 'space-between', gap: space.lg },
  factValue: { flex: 1, textAlign: 'right' },
  factNode: { flex: 1, alignItems: 'flex-end' },

  btn: { minHeight: 50, paddingHorizontal: 22, borderRadius: radius.pill, borderWidth: 1, borderColor: 'transparent', flexDirection: 'row', gap: space.sm, alignItems: 'center', justifyContent: 'center' },
  btnSm: { minHeight: 38, paddingHorizontal: 14 },
  btnHuge: { minHeight: 76, borderRadius: radius.lg, flex: 1 },
  btnGhost: { borderColor: 'transparent' },
  btnText: { fontSize: 16, fontWeight: '600' },
  btnTextSm: { fontSize: 14 },
  btnTextHuge: { fontSize: 24 },
  off: { opacity: 0.4 },
  pressed: { opacity: 0.7 },
  link: { fontSize: 15, fontWeight: '600', color: colors.ink, textDecorationLine: 'underline' },

  label: { fontSize: 14, fontWeight: '600', color: colors.ink },
  input: { minHeight: 50, borderWidth: 1, borderColor: colors.lineStrong, borderRadius: radius.sm, backgroundColor: colors.surface, paddingHorizontal: 14, fontSize: 16, color: colors.ink },
  inputMulti: { minHeight: 92, paddingTop: 12, paddingBottom: 12, textAlignVertical: 'top' },

  chip: { alignSelf: 'flex-start', height: 26, paddingHorizontal: 10, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.lineStrong, justifyContent: 'center' },
  chipSolid: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipDash: { borderStyle: 'dashed' },
  chipSoft: { backgroundColor: colors.wash, borderColor: 'transparent' },
  chipOnInk: { backgroundColor: 'transparent', borderColor: 'rgba(243, 243, 243, 0.4)' },
  chipText: { fontFamily: mono, fontSize: 12, color: colors.ink },

  pick: { minHeight: 40, maxWidth: '100%', paddingVertical: 8, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.surface, justifyContent: 'center' },
  pickOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  pickText: { fontSize: 15, color: colors.ink },

  choice: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: 14, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.surface },
  choiceOn: { borderColor: colors.ink, borderWidth: 2, padding: 13 },
  choiceTitle: { fontSize: 16, fontWeight: '600', color: colors.ink },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: colors.lineStrong },
  radioOn: { borderColor: colors.ink, backgroundColor: colors.ink },
  box: { width: 22, height: 22, borderRadius: 4, borderWidth: 1.5, borderColor: colors.lineStrong, alignItems: 'center', justifyContent: 'center' },
  boxOn: { borderColor: colors.ink, backgroundColor: colors.ink },
  tick: { color: '#ffffff', fontSize: 14, lineHeight: 16, fontWeight: '700' },

  bar: { height: 4, borderRadius: 2, backgroundColor: colors.line, overflow: 'hidden' },
  barFill: { height: 4, backgroundColor: colors.ink },
});
