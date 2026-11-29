/** Order tracking and the customer's order list. Every status change on the server is one row in the timeline. */

import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Login } from '@/components/login';
import { PartIcon, PartLine } from '@/components/part-line';
import { placeUrl, StaticMap } from '@/components/static-map';
import { B, Btn, Chip, Choice, Empty, ErrorNote, Facts, H1, H2, Link2, Loading, LocalNote, Mono, Panel, Row, Screen, Small, Soft, Stack2, T } from '@/components/ui';
import { useAction, useNow, usePoll } from '@/hooks/use-api';
import { colors, space } from '@/theme';
import { api, dateTime, rupees, slotLabel, STATUS_LABEL, timeOf } from '@/utils/api';
import { useConfig } from '@/utils/config';
import type { Order, OrderRow } from '@/utils/types';

const DONE = ['DELIVERED', 'INSTALLED', 'CANCELLED', 'REFUNDED'];
const PAY: Record<string, string> = { upi: 'UPI', card: 'Card', netbanking: 'Netbanking', cod: 'Cash' };
const PAY_STATUS: Record<string, string> = { PAID: 'paid', COD_PENDING: 'to be collected', COD_COLLECTED: 'collected', REFUNDED: 'refunded', CREATED: 'pending', FAILED: 'failed' };

function headline(o: Order): [string, string] {
  const toGarage = o.delivery === 'garage';
  switch (o.status) {
    case 'PLACED':
      return o.routing === 'CONFIRM'
        ? ['Waiting for the shop to confirm', 'Its stock list says it has your part. It confirms with one tap.']
        : ['Finding another shop', 'The first shop could not supply it. We are asking others near you.'];
    case 'NO_SHOP_FOUND':
    case 'HUB_FALLBACK':
      return ['Our garage desk is sourcing your part', 'No shop near you had it. We confirm the delivery time once it is found.'];
    case 'SHOP_CONFIRMED':
      return [o.desk ? 'The garage has your part' : 'The shop is packing your part', 'A rider is being assigned.'];
    case 'RIDER_ASSIGNED':
      return [`${o.rider ?? 'A rider'} is on the way to collect it`, 'The part number is checked by photo and code at pickup.'];
    case 'PICKED_UP':
      return [toGarage ? 'On the way to the garage' : 'On the way to you', `${o.rider ?? 'The rider'} has your part.`];
    case 'DELIVERED':
      return ['Delivered', 'Thank you for ordering with Parts Kart.'];
    case 'AT_GARAGE':
      return ['Your part is at the garage', 'Pick a time to have it fitted.'];
    case 'SLOT_BOOKED':
      return ['Fitting booked', o.slot ? `${slotLabel(o.slot.at)}, ${o.slot.bay}, ${o.garage.name}.` : ''];
    case 'INSTALLED':
      return ['Fitted', 'Your part is on the vehicle.'];
    case 'CANCELLED':
      return ['Order cancelled', 'Nothing more will happen on this order.'];
    case 'REFUNDED':
      return ['Cancelled and refunded', `${rupees(o.price)} is on its way back to the way you paid.`];
    default:
      return [STATUS_LABEL[o.status] ?? o.status, ''];
  }
}

/** The steps still ahead, so the timeline shows where the order is going. */
function ahead(o: Order): string[] {
  const door = ['SHOP_CONFIRMED', 'RIDER_ASSIGNED', 'PICKED_UP', 'DELIVERED'];
  const garage = ['SHOP_CONFIRMED', 'RIDER_ASSIGNED', 'PICKED_UP', 'AT_GARAGE', 'SLOT_BOOKED', 'INSTALLED'];
  const path = o.delivery === 'garage' ? garage : door;
  if (DONE.includes(o.status)) return [];
  const at = path.indexOf(o.status);
  return at === -1 ? path : path.slice(at + 1);
}

function Step({ title, note, at, state, last }: { title: string; note?: string | null; at?: string; state: 'done' | 'now' | 'todo'; last: boolean }) {
  return (
    <View style={styles.step}>
      <View style={styles.rail}>
        <View style={[styles.dot, state !== 'todo' && styles.dotOn, state === 'todo' && { borderColor: colors.faint }]} />
        {last ? null : <View style={styles.line} />}
      </View>
      <View style={styles.stepBody}>
        <Text style={[styles.stepTitle, state === 'todo' && { color: colors.faint }]}>{title}</Text>
        {note ? <Small>{note}</Small> : null}
        {at ? <Mono style={{ color: colors.soft }}>{timeOf(at)}</Mono> : null}
      </View>
    </View>
  );
}

export function OrderTracking({ code }: { code: string }) {
  const cfg = useConfig();
  const { data: o, error, reload, skew } = usePoll<Order>(cfg.customerToken ? `/orders/${code}` : null, 1500);
  const now = useNow(skew);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const { busy, error: actionError, run } = useAction();

  if (!cfg.customerToken) {
    return <Screen><Panel><Login realm="customer" title={`Sign in to see order ${code}`} lede="Use the number you ordered with." /></Panel></Screen>;
  }
  if (error && !o) {
    return (
      <Screen>
        <H1>We could not find that order</H1>
        <Soft>{error.message}</Soft>
        <Btn title="Your orders" onPress={() => router.replace('/orders')} />
      </Screen>
    );
  }
  if (!o) return <Screen><Loading label="Loading your order" /></Screen>;

  const [title, sub] = headline(o);
  const active = !DONE.includes(o.status);
  const started = Date.parse(o.events[0]?.at ?? o.createdAt);
  const arrived = o.events.find((e) => e.status === 'DELIVERED' || e.status === 'AT_GARAGE');
  const minutes = arrived ? Math.round((Date.parse(arrived.at) - started) / 60_000) : now ? Math.max(0, Math.round((now - started) / 60_000)) : null;
  const todo = ahead(o);
  const steps = o.events.length + todo.length;

  return (
    <Screen>
      <Panel ink={active}>
        <Row between>
          <Mono onInk={active}>Order {o.code}</Mono>
          <Chip onInk={active} label={STATUS_LABEL[o.status] ?? o.status} />
        </Row>
        <H1 onInk={active}>{title}</H1>
        {sub ? <Soft onInk={active}>{sub}</Soft> : null}
        {minutes !== null && !o.desk && !['CANCELLED', 'REFUNDED'].includes(o.status) ? (
          <Mono style={{ color: active ? colors.onInkSoft : colors.soft }}>
            {arrived ? `Arrived in ${minutes} min` : `${minutes} min so far`} · target {o.targetMin} min
          </Mono>
        ) : null}
      </Panel>

      {o.riderLocation ? (
        <Panel>
          <Row between>
            <H2 style={{ flex: 1 }}>About {o.riderLocation.minutes} min away</H2>
            {o.riderLocation.source === 'estimate' ? <Chip tone="soft" label="estimate" /> : null}
          </Row>
          <StaticMap
            pins={[{ label: 'R', lat: o.riderLocation.lat, lng: o.riderLocation.lng }, { label: 'D', lat: o.destination?.lat, lng: o.destination?.lng }]}
            label={`Map of ${o.rider ?? 'the rider'} and your delivery point`}
            legend={`R ${o.rider ?? 'rider'} · D you`}
            link={placeUrl(o.riderLocation.lat, o.riderLocation.lng)}
          />
          <Mono style={{ color: colors.soft }}>{o.riderLocation.km} km to go · position from {timeOf(o.riderLocation.at)}</Mono>
        </Panel>
      ) : null}

      {o.status === 'AT_GARAGE' ? (
        <Panel strong>
          <H2>Pick a fitting slot</H2>
          <Small>{o.garage.name}, {o.garage.area}. Bring the vehicle at the time you pick.</Small>
          {o.slots.filter((s) => s.free).slice(0, 6).map((s) => (
            <Choice key={s.at} title={slotLabel(s.at)} selected={false} onPress={() => run('slot', async () => { await api(`/orders/${o.code}/slot`, { slotAt: s.at }); await reload(); })} />
          ))}
          <ErrorNote>{actionError}</ErrorNote>
        </Panel>
      ) : null}

      <Panel>
        <View>
        {o.events.map((e, i) => (
          <Step key={`${e.status}-${e.at}-${i}`} title={STATUS_LABEL[e.status] ?? e.status} note={e.note} at={e.at} state={i === o.events.length - 1 && active ? 'now' : 'done'} last={i === steps - 1} />
        ))}
        {todo.map((s, i) => (
          <Step key={s} title={STATUS_LABEL[s]} state="todo" last={o.events.length + i === steps - 1} />
        ))}
        </View>
      </Panel>

      <Panel>
        <PartLine part={o.part} vehicle={o.vehicle} />
        <Facts
          rows={[
            ['From', o.from],
            [o.delivery === 'garage' ? 'Fit at' : 'Deliver to', o.address],
            ...(o.slot ? ([['Slot', slotLabel(o.slot.at)]] as [string, string][]) : []),
            ['Payment', `${PAY[o.payment.method] ?? o.payment.method}, ${PAY_STATUS[o.payment.status] ?? o.payment.status}`],
            ['Total', rupees(o.price)],
            ['Ordered', dateTime(o.createdAt)],
          ]}
        />
        <Chip tone="soft" label="Phone numbers stay hidden both ways" />
      </Panel>

      {o.autopilot && active ? (
        <LocalNote>
          <Small><B>Local build.</B> The autopilot is playing the rider and the garage, one step every few seconds. Turn it off on the website’s demo page to do those steps by hand.</Small>
        </LocalNote>
      ) : null}

      {o.canCancel ? (
        confirmCancel ? (
          <Panel>
            <T>Cancel order {o.code}? {o.payment.status === 'PAID' ? `${rupees(o.price)} goes back to the way you paid.` : 'Nothing has been charged.'}</T>
            <ErrorNote>{actionError}</ErrorNote>
            <Btn title="Yes, cancel it" busy={busy === 'cancel'} onPress={() => run('cancel', async () => { await api(`/orders/${o.code}/cancel`, {}); setConfirmCancel(false); await reload(); })} />
            <Btn tone="line" title="Keep the order" onPress={() => setConfirmCancel(false)} />
          </Panel>
        ) : (
          <Link2 title="Cancel this order" onPress={() => setConfirmCancel(true)} />
        )
      ) : null}
    </Screen>
  );
}

export function OrderList() {
  const cfg = useConfig();
  const { data } = usePoll<{ orders: OrderRow[] }>(cfg.customerToken ? '/orders' : null, 5000);

  if (!cfg.customerToken) {
    return <Screen><Panel><Login realm="customer" title="Your orders" lede="Sign in with the number you ordered with." /></Panel></Screen>;
  }
  return (
    <Screen>
      <H1>Your orders</H1>
      {!data ? (
        <Loading />
      ) : data.orders.length ? (
        <Panel>
          {data.orders.map((o, i) => (
            <Pressable key={o.code} accessibilityRole="button" onPress={() => router.push(`/order/${o.code}`)} style={({ pressed }) => [styles.orderRow, i > 0 && styles.orderRule, pressed && { opacity: 0.6 }]}>
              <PartIcon category={o.category} />
              <Stack2 gap={2} style={{ flex: 1 }}>
                <T style={{ fontWeight: '600' }}>{o.title}</T>
                <Small>{o.vehicle}</Small>
                <Mono style={{ color: colors.soft }}>{o.code} · {dateTime(o.createdAt)}</Mono>
                <Row between style={{ marginTop: 4 }}>
                  <Chip tone={['DELIVERED', 'INSTALLED'].includes(o.status) ? 'solid' : ['CANCELLED', 'REFUNDED'].includes(o.status) ? 'soft' : 'dash'} label={STATUS_LABEL[o.status] ?? o.status} />
                  <Mono>{rupees(o.price)}</Mono>
                </Row>
              </Stack2>
            </Pressable>
          ))}
        </Panel>
      ) : (
        <Empty>No orders yet. When you order a part it shows up here with live tracking.</Empty>
      )}
      <Btn tone="line" title="Find a part" onPress={() => router.push('/search')} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  step: { flexDirection: 'row', gap: space.md },
  rail: { width: 14, alignItems: 'center' },
  dot: { width: 11, height: 11, borderRadius: 6, borderWidth: 1.5, borderColor: colors.ink, backgroundColor: colors.surface, marginTop: 5 },
  dotOn: { backgroundColor: colors.ink },
  line: { flex: 1, width: 1, backgroundColor: colors.lineStrong, marginTop: 3 },
  stepBody: { flex: 1, paddingBottom: space.lg, gap: 1 },
  stepTitle: { fontSize: 16, lineHeight: 21, fontWeight: '600', color: colors.ink },
  orderRow: { flexDirection: 'row', gap: space.md, paddingTop: space.md },
  orderRule: { borderTopWidth: 1, borderTopColor: colors.line },
});
