/** The first screen: are you here for a part, do you run a shop, or do you deliver? */

import { Image } from 'expo-image';
import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useApp } from '@/components/app-provider';
import { Btn, Chip, H1, H2, Link2, Mono, Row, Small, Soft, Stack2 } from '@/components/ui';
import { useHealth } from '@/hooks/use-api';
import { colors, maxWidth, radius, space } from '@/theme';
import { serverUrl, useConfig } from '@/utils/config';

function Door({ title, sub, badge, onPress, ink }: { title: string; sub: string; badge?: string; onPress: () => void; ink?: boolean }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.door, ink && styles.doorInk, pressed && { opacity: 0.8 }]}>
      <Row between>
        <H2 onInk={ink} style={{ flex: 1 }}>{title}</H2>
        {badge ? <Chip label={badge} tone={ink ? 'line' : 'solid'} /> : null}
      </Row>
      <Soft onInk={ink}>{sub}</Soft>
    </Pressable>
  );
}

const DOWN_TITLE = {
  'db-down': 'The server is up, but its database is down.',
  'api-down': 'The website is up, but the Parts Kart API is not running.',
  other: 'That address is not a Parts Kart server.',
  unreachable: 'Can’t reach the server.',
} as const;

export function Home() {
  const cfg = useConfig();
  const { partner, rider, area } = useApp();
  const server = cfg.server || serverUrl();
  const health = useHealth(server);
  const waiting = partner?.pings.length ?? 0;
  const toPack = partner?.toPack ?? 0;
  const jobs = rider?.jobs.filter((j) => j.status === 'ASSIGNED' || j.status === 'PICKED_UP').length ?? 0;
  const city = area?.city ?? 'Tumakuru';

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollIn}>
        <View style={styles.column}>
          <Stack2 gap={space.md} style={styles.head}>
            <Image source={require('@/assets/images/mark.png')} style={styles.mark} contentFit="contain" accessibilityLabel="Parts Kart" />
            <H1>Parts Kart</H1>
            <Soft>Spare parts for your car from shops near you in {city}, in about an hour.</Soft>
          </Stack2>

          <Stack2 gap={space.md}>
            <Door ink title="Find a part" sub="For car owners and mechanics. Pick the car, find the part, we ask the shops." onPress={() => router.push('/search')} />
            <Door
              title="I run a parts shop"
              sub={partner ? `Signed in as ${partner.store.name}. Pings, orders and payouts.` : 'Get a ping, tap Yes or No, get paid every day.'}
              badge={waiting ? `${waiting} ping${waiting === 1 ? '' : 's'}` : toPack ? `${toPack} to pack` : undefined}
              onPress={() => router.push('/partner')}
            />
            <Door
              title="I deliver for Parts Kart"
              sub={rider ? `Signed in as ${rider.rider}. ${rider.onDuty ? 'On duty.' : 'Off duty.'}` : 'Pick up from shops, drop at the door. Sign in with your rider number.'}
              badge={jobs ? `${jobs} job${jobs === 1 ? '' : 's'}` : undefined}
              onPress={() => router.push('/rider')}
            />
            {cfg.customerToken ? (
              <Row gap={space.md}>
                <Btn tone="line" title="Your orders" style={{ flex: 1 }} onPress={() => router.push('/orders')} />
                <Btn tone="line" title="Your profile" style={{ flex: 1 }} onPress={() => router.push('/profile')} />
              </Row>
            ) : null}
          </Stack2>

          <View style={styles.foot}>
            {!server ? (
              <Stack2 gap={space.sm}>
                <Small>This app needs the address of the Parts Kart server on your computer.</Small>
                <Btn size="sm" title="Set the server address" onPress={() => router.push('/server')} />
              </Stack2>
            ) : health && health.state !== 'ok' ? (
              <Stack2 gap={space.sm}>
                <Small style={{ color: colors.ink, fontWeight: '600' }}>{DOWN_TITLE[health.state]}</Small>
                <Small>{health.message}</Small>
                <Link2 title="Change the server address" onPress={() => router.push('/server')} />
              </Stack2>
            ) : (
              <Row between wrap gap={space.sm}>
                <Mono style={{ color: colors.soft }}>{health ? 'Connected' : 'Connecting'} · {server.replace(/^https?:\/\//, '')}</Mono>
                <Link2 title="Change" onPress={() => router.push('/server')} />
              </Row>
            )}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.canvas },
  scroll: { flex: 1 },
  scrollIn: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  column: { width: '100%', maxWidth, padding: space.lg, gap: space.xl },
  head: { marginBottom: space.sm },
  mark: { width: 56, height: 56 },
  door: { borderWidth: 1, borderColor: colors.lineStrong, borderRadius: radius.lg, backgroundColor: colors.surface, padding: space.xl, gap: space.sm },
  doorInk: { backgroundColor: colors.ink, borderColor: colors.ink },
  foot: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space.lg },
});
