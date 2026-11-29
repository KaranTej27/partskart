/** The first screen: are you here for a part, or do you run a shop? */

import { Image } from 'expo-image';
import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useApp } from '@/components/app-provider';
import { Btn, Chip, H1, H2, Link2, Mono, Row, Small, Soft, Stack2 } from '@/components/ui';
import { usePoll } from '@/hooks/use-api';
import { colors, maxWidth, radius, space } from '@/theme';
import { serverUrl, useConfig } from '@/utils/config';

function Door({ title, sub, badge, onPress, ink }: { title: string; sub: string; badge?: string; onPress: () => void; ink?: boolean }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.door, ink && styles.doorInk, pressed && { opacity: 0.8 }]}>
      <Row between>
        <H2 onInk={ink}>{title}</H2>
        {badge ? <Chip label={badge} tone={ink ? 'line' : 'solid'} /> : null}
      </Row>
      <Soft onInk={ink}>{sub}</Soft>
    </Pressable>
  );
}

export function Home() {
  const cfg = useConfig();
  const { partner } = useApp();
  const server = cfg.server || serverUrl();
  const { data, error } = usePoll<{ pincode: string }>(server ? '/pincode/411001' : null, 5000);
  const waiting = partner?.pings.length ?? 0;
  const toPack = partner?.toPack ?? 0;

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.column}>
        <Stack2 gap={space.md} style={styles.head}>
          <Image source={require('@/assets/images/mark.png')} style={styles.mark} contentFit="contain" accessibilityLabel="Parts Kart" />
          <H1>Parts Kart</H1>
          <Soft>Spare parts for your car or bike from shops near you, in about an hour.</Soft>
        </Stack2>

        <Stack2 gap={space.md}>
          <Door ink title="Find a part" sub="For vehicle owners and mechanics. Pick the vehicle, find the part, we ask the shops." onPress={() => router.push('/search')} />
          <Door
            title="I run a parts shop"
            sub={partner ? `Signed in as ${partner.store.name}. Pings, orders and payouts.` : 'Get a ping, tap Yes or No, get paid every day.'}
            badge={waiting ? `${waiting} ping${waiting === 1 ? '' : 's'}` : toPack ? `${toPack} to pack` : undefined}
            onPress={() => router.push('/partner')}
          />
          {cfg.customerToken ? <Btn tone="line" title="Your orders" onPress={() => router.push('/orders')} /> : null}
        </Stack2>

        <View style={styles.foot}>
          {!server ? (
            <Stack2 gap={space.sm}>
              <Small>This app needs the address of the Parts Kart server on your computer.</Small>
              <Btn size="sm" title="Set the server address" onPress={() => router.push('/server')} />
            </Stack2>
          ) : error && !data ? (
            <Stack2 gap={space.sm}>
              <Small style={{ color: colors.ink, fontWeight: '600' }}>Can’t reach the server.</Small>
              <Small>{error.message}</Small>
              <Link2 title="Change the server address" onPress={() => router.push('/server')} />
            </Stack2>
          ) : (
            <Row between wrap gap={space.sm}>
              <Mono style={{ color: colors.soft }}>{data ? 'Connected' : 'Connecting'} · {server.replace(/^https?:\/\//, '')}</Mono>
              <Link2 title="Change" onPress={() => router.push('/server')} />
            </Row>
          )}
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.canvas, alignItems: 'center' },
  column: { flex: 1, width: '100%', maxWidth, padding: space.lg, gap: space.xl, justifyContent: 'center' },
  head: { marginBottom: space.sm },
  mark: { width: 56, height: 56 },
  door: { borderWidth: 1, borderColor: colors.lineStrong, borderRadius: radius.lg, backgroundColor: colors.surface, padding: space.xl, gap: space.sm },
  doorInk: { backgroundColor: colors.ink, borderColor: colors.ink },
  foot: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space.lg },
});
