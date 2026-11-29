/** The bar of tabs at the foot of the Partner and Rider screens. */

import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Row } from '@/components/ui';
import { colors, maxWidth, mono } from '@/theme';

export function TabBar<K extends string>({ tabs, value, onChange }: { tabs: [K, string, number][]; value: K; onChange: (k: K) => void }) {
  return (
    <SafeAreaView edges={['bottom']} style={styles.tabs}>
      <View style={styles.tabsIn} accessibilityRole="tablist">
        {tabs.map(([key, label, n]) => (
          <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: value === key }} onPress={() => onChange(key)} style={styles.tab}>
            <View style={[styles.tabMark, value === key && { backgroundColor: colors.ink }]} />
            <Row gap={6}>
              <Text style={[styles.tabText, value === key && { color: colors.ink }]}>{label}</Text>
              {n ? <View style={styles.badge}><Text style={styles.badgeText}>{n}</Text></View> : null}
            </Row>
          </Pressable>
        ))}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  tabs: { backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.line, alignItems: 'center' },
  tabsIn: { flexDirection: 'row', width: '100%', maxWidth },
  tab: { flex: 1, height: 58, alignItems: 'center', justifyContent: 'center' },
  tabMark: { position: 'absolute', top: -1, left: '22%', right: '22%', height: 2, backgroundColor: 'transparent' },
  tabText: { fontSize: 14, fontWeight: '600', color: colors.soft },
  badge: { minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontFamily: mono, fontSize: 11, color: '#ffffff' },
});
