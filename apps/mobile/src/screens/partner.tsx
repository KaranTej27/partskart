/**
 * The Partner app (plan §5): Pings, Orders and Payouts, plus an Open or Closed switch.
 * A ping is one card with the part, the vehicle, what the shop is paid, a countdown and two large
 * buttons. The phone rings until the shop answers; the ring itself lives in app-provider.tsx so it
 * also works when another screen is open.
 */

import * as Location from 'expo-location';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, Switch, Text, View } from 'react-native';

import { useApp } from '@/components/app-provider';
import { Login } from '@/components/login';
import { PartLine } from '@/components/part-line';
import { placeUrl, StaticMap } from '@/components/static-map';
import { TabBar } from '@/components/tab-bar';
import { B, Bar, Btn, Bullets, Chip, Empty, ErrorNote, Facts, H1, H2, Input, Link2, Loading, LocalNote, Mono, Panel, Row, Screen, Small, Soft, Stack2, T, Toggle } from '@/components/ui';
import { useAction, useNow, usePoll } from '@/hooks/use-api';
import { useKeepScreenOn } from '@/hooks/use-keep-screen-on';
import { colors, mono, space } from '@/theme';
import { alertsAllowed, chime, notify, setupAlerts } from '@/utils/alerts';
import { api, dateTime, dayOf, rupees, STATUS_LABEL, timeOf } from '@/utils/api';
import { serverUrl, setConfig, useConfig } from '@/utils/config';
import { openAppSettings } from '@/utils/location';
import { usePushState, type PushState } from '@/utils/push';
import type { Ledger, PartnerState, Ping } from '@/utils/types';

type Tab = 'pings' | 'orders' | 'payouts' | 'shop';

function PingCard({ ping, now, busy, onAnswer }: { ping: Ping; now: number; busy: string | null; onAnswer: (a: 'YES' | 'NO') => void }) {
  const total = Date.parse(ping.expiresAt) - Date.parse(ping.sentAt);
  const left = now ? Math.max(0, Date.parse(ping.expiresAt) - now) : total;
  const confirm = ping.kind === 'CONFIRM';
  return (
    <Panel strong>
      <Row between style={{ alignItems: 'flex-start' }}>
        <H2 style={{ flex: 1 }}>{confirm ? `Order ${ping.orderCode}: still in stock?` : 'Do you have this exact part?'}</H2>
        <Text style={styles.seconds}>{Math.ceil(left / 1000)}s</Text>
      </Row>
      <Bar fraction={left / total} />
      <PartLine part={ping.part} vehicle={ping.vehicle} large />
      <View style={styles.pay}>
        <Soft>You get</Soft>
        <Text style={styles.big}>{rupees(ping.payout)}</Text>
      </View>
      <Row gap={space.md}>
        <Btn size="huge" title="Yes" busy={busy === `YES-${ping.id}`} disabled={Boolean(busy) || left <= 0} onPress={() => onAnswer('YES')} />
        <Btn size="huge" tone="line" title="No" busy={busy === `NO-${ping.id}`} disabled={Boolean(busy) || left <= 0} onPress={() => onAnswer('NO')} />
      </Row>
      <Small>{confirm ? 'The customer has ordered and paid. Yes means you will pack it now.' : 'Yes means you have it and will hold it for 10 minutes. You never type a price.'}</Small>
    </Panel>
  );
}

const ANSWER: Record<string, [string, 'solid' | 'line' | 'soft']> = { YES: ['Yes', 'solid'], NO: ['No', 'line'], EXPIRED: ['Missed', 'soft'] };

/** Are notifications allowed for the app? Checked each time the Pings tab opens. */
function useAlertsAllowed() {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    alertsAllowed().then((a) => live && setAllowed(a));
    return () => {
      live = false;
    };
  }, []);
  return allowed;
}

/** What the phone can do when the app is closed, in a few words. */
function closedAppLine(push: PushState, pushDevice: boolean): string {
  if (pushDevice) return 'on';
  switch (push.status) {
    case 'denied':
      return 'off, because notifications are turned off for Parts Kart';
    case 'expo-go':
      return 'needs an installed build (Expo Go cannot get them; see README)';
    default:
      return 'needs an installed build (see README)';
  }
}

/**
 * Why pings might not reach this shop: the server's reasons first (closed, limit reached, not
 * approved, Type A), then this phone's (notifications off, nothing to wake a closed app).
 */
function Health({ st }: { st: PartnerState }) {
  const allowed = useAlertsAllowed();
  const h = st.health;
  if (!h) return null;
  const problems = [...h.problems];
  if (allowed === false) problems.push('Notifications are turned off for Parts Kart on this phone, so a ping only shows while the app is on screen.');
  if (!h.pushDevice) problems.push('With the app closed this phone cannot ring yet: that needs an installed build of the app. Until then keep the app open at the counter.');
  if (st.autopilot && !h.answeringInPerson) problems.push('The demo autopilot is answering for this shop, because nobody is answering on a phone. Turn on “I answer pings on this phone” in the Shop tab.');
  return (
    <>
      {problems.length ? (
        <Panel strong>
          <H2>Why you might not get pings</H2>
          <Bullets items={problems} />
          {allowed === false && Platform.OS !== 'web' ? <Link2 title="Open settings" onPress={openAppSettings} /> : null}
        </Panel>
      ) : null}
      <Mono style={{ color: colors.soft }}>Pings this hour: {h.pingsThisHour} of {h.pingLimit}</Mono>
    </>
  );
}

function Pings({ st, now, reload }: { st: PartnerState; now: number; reload: () => Promise<void> }) {
  const { busy, error, run } = useAction();
  const answer = (p: Ping, a: 'YES' | 'NO') => run(`${a}-${p.id}`, async () => { await api(`/partner/pings/${p.id}/answer`, { answer: a }); await reload(); });
  return (
    <>
      <Health st={st} />
      <ErrorNote>{error}</ErrorNote>
      {!st.store.open ? (
        <Empty>You are marked Closed, so no pings will come. Switch to Open when you are back at the counter.</Empty>
      ) : st.pings.length ? (
        st.pings.map((p) => <PingCard key={p.id} ping={p} now={now} busy={busy} onAnswer={(a) => answer(p, a)} />)
      ) : (
        <Empty>
          {st.health?.pushDevice
            ? 'No pings right now. The phone rings when a customer near you needs a part you deal in, even with the app closed.'
            : 'No pings right now. Keep the app open: the phone rings when a customer near you needs a part you deal in.'}
        </Empty>
      )}

      {st.notices.length ? (
        <Panel>
          <T style={styles.bold}>Notifications</T>
          {st.notices.slice(0, 5).map((n) => (
            <View key={n.id} style={styles.listRow}>
              <Row between>
                <T style={[styles.bold, { fontSize: 14, flex: 1 }]}>{n.title}</T>
                <Mono style={{ color: colors.soft }}>{timeOf(n.at)}</Mono>
              </Row>
              <Small>{n.body}</Small>
            </View>
          ))}
        </Panel>
      ) : null}

      {st.recent.length ? (
        <Panel>
          <Row between>
            <T style={styles.bold}>Your answers</T>
            <Mono style={{ color: colors.soft }}>Answer score {st.store.answerScore}%</Mono>
          </Row>
          {st.recent.slice(0, 8).map((p) => (
            <Row key={p.id} between style={styles.listRow}>
              <Stack2 gap={1} style={{ flex: 1 }}>
                <Small style={{ color: colors.ink }}>{p.part.title}</Small>
                <Mono style={{ color: colors.soft }}>{p.part.partNumber} · {timeOf(p.sentAt)}{p.kind === 'CONFIRM' ? ' · confirm' : ''}</Mono>
              </Stack2>
              <Chip tone={ANSWER[p.status]?.[1] ?? 'soft'} label={ANSWER[p.status]?.[0] ?? p.status} />
            </Row>
          ))}
        </Panel>
      ) : null}
    </>
  );
}

function Orders({ st }: { st: PartnerState }) {
  if (!st.orders.length) return <Empty>No orders yet. When a customer pays for a part you said Yes to, it appears here as “Order confirmed, pack it”, and the phone rings once.</Empty>;
  return (
    <>
      {st.orders.map((o) => (
        <Panel key={o.id} strong={o.toPack}>
          <Row between>
            <Mono>{o.code}</Mono>
            <Chip tone={o.toPack ? 'solid' : 'soft'} label={o.toPack ? 'Pack it' : (STATUS_LABEL[o.status] ?? o.status)} />
          </Row>
          <PartLine part={o.part} vehicle={o.vehicle} />
          {o.toPack ? (
            <View style={styles.pay}>
              <Stack2 gap={2} style={{ flex: 1 }}>
                <Small>Pickup code. Read it to the rider.</Small>
                <Small style={{ color: colors.ink }}>{o.rider ? `${o.rider} is coming` : 'A rider is being assigned'}</Small>
              </Stack2>
              <Text style={styles.big}>{o.pickupCode}</Text>
            </View>
          ) : null}
          <Small>You get <B>{rupees(o.payout)}</B></Small>
        </Panel>
      ))}
    </>
  );
}

function Payouts() {
  const { data } = usePoll<Ledger>('/partner/payouts', 8000, 'shop');
  if (!data) return <Loading />;
  return (
    <>
      <Row gap={space.md}>
        <Panel style={{ flex: 1 }}><Text style={styles.stat}>{rupees(data.pending)}</Text><Small>Coming in the next daily payout</Small></Panel>
        <Panel style={{ flex: 1 }}><Text style={styles.stat}>{rupees(data.paid)}</Text><Small>Paid out so far</Small></Panel>
      </Row>
      <Small>Each day you are paid your sales at the catalog price minus our commission.</Small>
      {data.days.length ? (
        data.days.map((d) => (
          <Panel key={d.day}>
            <Row between>
              <T style={styles.bold}>{dayOf(`${d.day}T12:00:00+05:30`)} · {d.n} order{d.n === 1 ? '' : 's'}</T>
              <Chip tone={d.paid ? 'solid' : 'dash'} label={d.paid ? 'Paid' : 'Pending'} />
            </Row>
            {d.rows.map((r) => (
              <View key={r.code} style={styles.listRow}>
                <Row between>
                  <Small style={{ color: colors.ink, flex: 1 }}>{r.title}</Small>
                  <Mono>{rupees(r.payout)}</Mono>
                </Row>
                <Mono style={{ color: colors.soft }}>{r.code} · sale {rupees(r.sale)} · commission {rupees(r.commission)}</Mono>
              </View>
            ))}
            <Facts rows={[['You get', rupees(d.payout)]]} />
            {d.paid && d.paid_at ? <Mono style={{ color: colors.soft }}>Paid {dateTime(d.paid_at)}</Mono> : null}
          </Panel>
        ))
      ) : (
        <Empty>No sales yet. Your first delivered order starts the ledger.</Empty>
      )}
    </>
  );
}

/** The shop's own details and the map pin riders navigate to. */
function ShopProfile({ st, reload }: { st: PartnerState; reload: () => Promise<void> }) {
  const s = st.store;
  const [owner, setOwner] = useState(s.owner ?? '');
  const [line, setLine] = useState(s.addressLine ?? '');
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  const changed = owner.trim() !== (s.owner ?? '') || line.trim() !== (s.addressLine ?? '');

  const save = () =>
    run('save', async () => {
      await api('/partner/profile', { owner: owner.trim(), addressLine: line.trim() });
      await reload();
      setSaved(true);
    });

  const useHere = () =>
    run('here', async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) {
        throw new Error(perm.canAskAgain
          ? 'Allow location to set the pin. Your location is read once, only now.'
          : 'Location is blocked for Parts Kart. Turn it on in Settings: Apps, Parts Kart, Permissions, Location.');
      }
      if (!(await Location.hasServicesEnabledAsync())) throw new Error('Your phone’s location (GPS) is switched off. Turn it on and try again.');
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      await api('/partner/profile', { lat: pos.coords.latitude, lng: pos.coords.longitude });
      await reload();
    });

  return (
    <Panel>
      <H2>{s.name}</H2>
      <Mono style={{ color: colors.soft }}>{s.typeLabel}</Mono>
      {s.demo ? (
        <LocalNote>
          <Small><B>Demo listing.</B> The name is a real Tumakuru shop, used for the demo. The pings, stock and orders shown here are demo data, not the shop’s own.</Small>
        </LocalNote>
      ) : null}

      <Input label="Owner’s name" autoComplete="name" value={owner} onChangeText={(v) => { setOwner(v); setSaved(false); }} />
      <Input
        label="Shop address" multiline placeholder="Shop number, building, street, landmark" value={line}
        onChangeText={(v) => { setLine(v); setSaved(false); }} hint={`${s.area}, ${s.pincode}. Riders read this when they come to collect.`}
      />
      <Btn tone="line" title={saved && !changed ? 'Saved' : 'Save details'} busy={busy === 'save'} disabled={!changed || !owner.trim()} onPress={save} />

      <T style={{ fontWeight: '600', marginTop: space.sm }}>Map pin</T>
      {s.lat !== null && s.lng !== null ? (
        <StaticMap pins={[{ label: 'S', lat: s.lat, lng: s.lng }]} label={`Map pin for ${s.name}`} link={placeUrl(s.lat, s.lng)} />
      ) : null}
      <Small>
        {s.locationExact
          ? 'Riders navigate to this pin.'
          : 'This pin is only the middle of your area, so riders may not find the door. Stand inside the shop and set it from your phone.'}
      </Small>
      <Btn tone={s.locationExact ? 'line' : 'solid'} title="Use my current location" busy={busy === 'here'} onPress={useHere} />
      <Small>Your phone’s location is read once, when you tap, to place the pin. Android asks for permission first.</Small>
      <ErrorNote>{error}</ErrorNote>
    </Panel>
  );
}

function Shop({ st, reload }: { st: PartnerState; reload: () => Promise<void> }) {
  const cfg = useConfig();
  const push = usePushState();
  const { busy, error, run } = useAction();
  const closed = closedAppLine(push, Boolean(st.health?.pushDevice));
  const set = (key: string, body: Record<string, boolean>) => run(key, async () => { await api('/partner/store', body); await reload(); });
  const signOut = () =>
    run('out', async () => {
      // Hand the shop back to the autopilot, so the demo keeps moving without this phone.
      await api('/partner/store', { manual: false }).catch(() => {});
      await api('/auth/logout', { realm: 'shop' }, 'shop').catch(() => {});
      setConfig({ shopToken: null });
    });
  return (
    <>
      <ErrorNote>{error}</ErrorNote>
      <Panel>
        <H2>Alerts</H2>
        <Toggle label="Ring and vibrate until I answer" value={cfg.ring} onChange={(v) => setConfig({ ring: v })} />
        <Btn
          size="sm" tone="line" title="Send a test alert"
          onPress={async () => { await setupAlerts(); chime(); notify('Test ping', 'This is how a ping from Parts Kart looks and sounds.', '/partner', 'ring'); }}
        />
        <Facts rows={[['Alerts with the app closed', closed]]} />
        <Small>
          {st.health?.pushDevice
            ? 'You get a notification for every ping, and again when an order is confirmed, even when the app is closed. Pings ring with the Parts Kart sound.'
            : 'You get a notification for every ping, and again when an order is confirmed, while the app is open or was open recently. Keep it open at the counter.'}
        </Small>
      </Panel>

      <LocalNote>
        <Toggle label="I answer pings on this phone" value={st.store.manual || !st.autopilot} disabled={!st.autopilot || busy === 'manual'} onChange={(v) => set('manual', { manual: v })} />
        <Small>
          <B>Local build.</B>{' '}
          {!st.autopilot
            ? 'Autopilot is off for the whole demo, so every shop waits for a person.'
            : st.store.manual
              ? 'Pings for this shop wait for you. Other seeded shops still answer by themselves.'
              : 'The autopilot answers for this shop, so you will see pings disappear by themselves.'}
        </Small>
      </LocalNote>

      <ShopProfile st={st} reload={reload} />

      <Panel>
        <H2>What you deal in</H2>
        <Facts
          rows={[
            ['Area', `${st.store.area}, ${st.store.pincode}`],
            ['Shop type', st.store.typeLabel],
            ['Answer score', `${st.store.answerScore}%`],
            ...st.store.categories.map((c): [string, string] => [c.name, c.brands.split(',').join(', ')]),
          ]}
        />
        <Small>A missed ping counts as No and lowers the answer score. Shops with a higher score are asked first.</Small>
      </Panel>

      <Panel>
        <H2>Stock list</H2>
        <Small>
          {st.store.type === 'A'
            ? 'Customers see your stock at once. Upload a fresh stock list from a computer, on the Partner page of the website:'
            : 'If you use billing software or an Excel sheet, upload its stock export from a computer, on the Partner page of the website:'}
        </Small>
        <Mono>{serverUrl()}/partner</Mono>
      </Panel>

      <Btn tone="line" title="Sign out" busy={busy === 'out'} onPress={signOut} />
    </>
  );
}

function Signed() {
  const { partner: st, partnerError, reloadPartner, partnerSkew } = useApp();
  const now = useNow(partnerSkew);
  const [tab, setTab] = useState<Tab>('pings');
  const { busy, run } = useAction();
  useKeepScreenOn();

  if (!st) {
    return (
      <Screen>
        {partnerError ? <ErrorNote>{partnerError.message}</ErrorNote> : <Loading />}
        {partnerError ? <Btn tone="line" title="Sign out" onPress={() => setConfig({ shopToken: null })} /> : null}
      </Screen>
    );
  }

  if (st.store.status !== 'ACTIVE') {
    return (
      <Screen>
        <H1>{st.store.status === 'PENDING' ? 'Your shop is being checked' : 'Your shop was not approved'}</H1>
        <Soft>{st.store.status === 'PENDING' ? `Our team is going through the details for ${st.store.name}. Pings start once the shop is live.` : 'Talk to our field team if you think this is a mistake.'}</Soft>
        <Btn tone="line" title="Sign out" onPress={() => setConfig({ shopToken: null })} />
      </Screen>
    );
  }

  const tabs: [Tab, string, number][] = [['pings', 'Pings', st.pings.length], ['orders', 'Orders', st.toPack], ['payouts', 'Payouts', 0], ['shop', 'Shop', 0]];
  return (
    <Screen footer={<TabBar<Tab> tabs={tabs} value={tab} onChange={setTab} />}>
      <Row between>
        <Stack2 gap={1} style={{ flex: 1 }}>
          <T style={styles.bold} numberOfLines={1}>{st.store.name}</T>
          <Mono style={{ color: colors.soft }}>{st.store.area} · Type {st.store.type}{st.store.demo ? ' · demo listing' : ''}</Mono>
        </Stack2>
        <Row gap={space.sm}>
          <T style={styles.bold}>{st.store.open ? 'Open' : 'Closed'}</T>
          <Switch
            accessibilityLabel="Shop is open" value={st.store.open} disabled={busy === 'open'}
            trackColor={{ false: colors.lineStrong, true: colors.ink }} thumbColor="#ffffff"
            onValueChange={(v) => { run('open', async () => { await api('/partner/store', { open: v }); await reloadPartner(); }); }}
          />
        </Row>
      </Row>
      {tab === 'pings' ? <Pings st={st} now={now} reload={reloadPartner} /> : null}
      {tab === 'orders' ? <Orders st={st} /> : null}
      {tab === 'payouts' ? <Payouts /> : null}
      {tab === 'shop' ? <Shop st={st} reload={reloadPartner} /> : null}
    </Screen>
  );
}

export function Partner() {
  const cfg = useConfig();
  if (cfg.shopToken) return <Signed />;
  return (
    <Screen>
      <Login
        realm="shop" title="Partner" lede="For spare parts shops. Get a ping, tap Yes or No, get paid every day."
        onDone={() => {
          setupAlerts();
          // Whoever holds this phone answers for the shop from now on, not the demo autopilot.
          api('/partner/store', { manual: true }).catch(() => {});
        }}
      />
      <Small>Not a partner yet? List your shop on the website, at {serverUrl()}/partner/join. It takes three questions.</Small>
      <Link2 title="Server address" onPress={() => router.push('/server')} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  bold: { fontWeight: '600' },
  seconds: { fontFamily: mono, fontSize: 16, color: colors.ink },
  big: { fontFamily: mono, fontSize: 34, lineHeight: 40, color: colors.ink },
  stat: { fontFamily: mono, fontSize: 24, lineHeight: 30, color: colors.ink },
  pay: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, paddingVertical: space.md, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.line },
  listRow: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space.sm, gap: 2 },
});
