/**
 * "Checking shops near you", the offer, and checkout. The screen follows one request: while shops
 * are being pinged it shows the wave and its countdown; when a source is found it shows the offer
 * with its hold, and takes the delivery choice and payment.
 */

import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Login } from '@/components/login';
import { PartLine } from '@/components/part-line';
import { B, Bar, Btn, Chip, Choice, ErrorNote, Facts, H1, H2, Input, Loading, LocalNote, Mono, Panel, Row, Screen, Small, Soft, T } from '@/components/ui';
import { useAction, useNow, usePoll } from '@/hooks/use-api';
import { colors, mono, radius, space } from '@/theme';
import { api, clock, rupees } from '@/utils/api';
import { useConfig } from '@/utils/config';
import type { CustomerProfile, RequestState } from '@/utils/types';

const SLOT_WORD: Record<string, string> = { PENDING: 'Asked', YES: 'Yes', NO: 'No', EXPIRED: 'No answer' };

function Checking({ s, now }: { s: RequestState; now: number }) {
  const wave = s.shops.filter((x) => x.wave === s.wave);
  const earlier = s.shops.filter((x) => x.wave < s.wave);
  const left = s.waveEndsAt && now ? Math.max(0, Date.parse(s.waveEndsAt) - now) : s.waveWindowS * 1000;
  return (
    <Panel ink>
      <Row between style={{ alignItems: 'flex-start' }}>
        <H1 onInk style={styles.flex}>Checking shops near you</H1>
        <View style={styles.waveChip}><Mono onInk>Wave {s.wave} of {s.maxWaves}</Mono></View>
      </Row>
      <Soft onInk>
        We asked the {wave.length === 1 ? 'nearest shop' : `${wave.length} nearest shops`} that deal in {s.part.brand}. The first Yes holds the part for you.
      </Soft>
      <Text style={styles.count}>{now ? clock(left) : '-:--'}</Text>
      <Bar onInk fraction={left / (s.waveWindowS * 1000)} />
      <View style={styles.slots}>
        {wave.map((x) => (
          <View key={x.slot} style={[styles.slot, x.status === 'YES' && styles.slotYes, (x.status === 'NO' || x.status === 'EXPIRED') && styles.slotDone]}>
            <Text style={[styles.slotKm, x.status === 'YES' && { color: colors.ink }]}>{x.distanceKm} km</Text>
            <Text style={[styles.slotWord, x.status === 'YES' && { color: colors.ink }]}>{SLOT_WORD[x.status]}</Text>
          </View>
        ))}
      </View>
      {earlier.length ? (
        <Small onInk>Wave 1: {earlier.filter((x) => x.status === 'NO').length} said No, {earlier.filter((x) => x.status === 'EXPIRED').length} did not answer.</Small>
      ) : null}
      <Small onInk>If nobody says Yes in this window we ask the next shops. After that, our own garage steps in.</Small>
    </Panel>
  );
}

const HEAD: Record<string, [string, string]> = {
  HELD: ['A shop near you has it.', 'It said Yes to this exact part and is holding it for you.'],
  IN_STOCK: ['In stock near you.', 'It is on the shop’s stock list. The shop confirms with one tap right after you order.'],
  LIKELY: ['Likely available near you.', 'This shop’s stock list is a few days old. It confirms right after you order. If it has sold out, we move your order to another shop.'],
  DESK: ['No shop near you has it right now.', 'Our flagship garage’s desk can source it by hand. We confirm the delivery time once the part is found.'],
};
const PAYMENTS = [['upi', 'UPI'], ['card', 'Card'], ['netbanking', 'Netbanking'], ['cod', 'Cash']] as const;

function Checkout({ s, now }: { s: RequestState; now: number }) {
  const cfg = useConfig();
  const offer = s.offer!;
  const { data: me, reload: reloadMe } = usePoll<CustomerProfile>(cfg.customerToken ? '/profile?realm=customer' : null, 60_000, 'customer');
  const [delivery, setDelivery] = useState<'door' | 'garage'>('door');
  const [payment, setPayment] = useState<(typeof PAYMENTS)[number][0]>('upi');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  /** A saved address id, or 'new' to type one. Null until the customer picks: the default is used. */
  const [picked, setPicked] = useState<number | 'new' | null>(null);
  const [sheet, setSheet] = useState<{ id: number; amount: number; ref: string } | null>(null);
  const { busy, error, run } = useAction();
  const left = s.holdUntil && now ? Date.parse(s.holdUntil) - now : 1;
  const knownName = me?.name ?? '';
  const fullName = name || knownName;
  // A saved address must be in the pin code this part was checked for.
  const usable = (me?.addresses ?? []).filter((a) => a.pincode === s.pincode);
  const elsewhere = (me?.addresses.length ?? 0) - usable.length;
  const chosen: number | 'new' = picked !== null && (picked === 'new' || usable.some((a) => a.id === picked)) ? picked : (usable.find((a) => a.isDefault)?.id ?? usable[0]?.id ?? 'new');
  const door = delivery === 'door';

  const place = (paymentId?: number) =>
    run('place', async () => {
      const where = door && chosen !== 'new' ? { addressId: chosen } : { address };
      const out = await api<{ code: string }>('/orders', { requestId: s.id, delivery, payment, paymentId, name: fullName, ...where });
      router.replace(`/order/${out.code}`);
    });

  const pay = () => {
    if (payment === 'cod') return place();
    return run('pay', async () => setSheet(await api<{ id: number; amount: number; ref: string }>('/payments', { requestId: s.id, method: payment })));
  };

  const finishPayment = (outcome: 'success' | 'failure') =>
    run(outcome, async () => {
      const id = sheet!.id;
      await api(`/payments/${id}/complete`, { outcome });
      setSheet(null);
      if (outcome === 'failure') throw new Error('The payment failed. Nothing was charged. Try again or pick another way to pay.');
      await place(id);
    });

  const [title, body] = offer.hub && offer.label === 'IN_STOCK' ? ['In stock at our garage.', 'The Parts Kart flagship garage has this part on its shelf.'] : (HEAD[offer.label] ?? HEAD.IN_STOCK);

  return (
    <>
      <Panel ink>
        <H1 onInk>{title}</H1>
        <Soft onInk>{body}</Soft>
        <Facts
          onInk
          rows={[
            ['From', `${offer.from}${offer.distanceKm !== null && !offer.hub ? `, ${offer.distanceKm} km away` : ''}`],
            ['Price', `${rupees(offer.price)}${offer.mrp > offer.price ? `  (MRP ${rupees(offer.mrp)})` : ''}`],
            ['Delivery', offer.etaMin ? `About ${offer.etaMin} minutes, our target` : 'Time confirmed once the part is found'],
            [offer.label === 'HELD' ? 'Held for you for' : 'Offer open for', now ? clock(left) : '-:--'],
          ]}
        />
      </Panel>

      <Panel><PartLine part={s.part} vehicle={s.vehicle} /></Panel>

      {!cfg.customerToken ? (
        <Panel>
          <Login realm="customer" title="Sign in to order" lede="Your number is how the rider and our team reach you. The shop never sees it." onDone={reloadMe} />
        </Panel>
      ) : sheet ? (
        <Panel strong>
          <Row between>
            <H2>Pay {rupees(sheet.amount)}</H2>
            <Chip tone="dash" label="Stand-in" />
          </Row>
          <LocalNote>
            <Small><B>Local build.</B> Razorpay is not connected, so no money moves. This stands where its checkout would open. Choose how the payment ends.</Small>
          </LocalNote>
          <Facts rows={[['Method', payment === 'upi' ? 'UPI' : payment === 'card' ? 'Card' : 'Netbanking'], ['Reference', sheet.ref]]} />
          <ErrorNote>{error}</ErrorNote>
          <Btn title="Payment succeeds" busy={busy === 'success' || busy === 'place'} onPress={() => finishPayment('success')} />
          <Btn tone="line" title="Payment fails" busy={busy === 'failure'} onPress={() => finishPayment('failure')} />
        </Panel>
      ) : (
        <Panel>
          <H2>How do you want it?</H2>
          <Choice title="Deliver to me" sub="A rider brings it to your door or your workshop." selected={delivery === 'door'} onPress={() => setDelivery('door')} />
          <Choice title="Deliver and fit at the garage" sub="The rider takes it to the Parts Kart garage. You pick a fitting slot." selected={delivery === 'garage'} onPress={() => setDelivery('garage')} />
          {knownName ? null : <Input label="Your name" autoComplete="name" value={name} onChangeText={setName} />}
          {door && usable.length ? (
            <>
              <T style={{ fontWeight: '600' }}>Deliver to</T>
              {usable.map((a) => (
                <Choice key={a.id} title={a.label} sub={a.line} selected={chosen === a.id} onPress={() => setPicked(a.id)} />
              ))}
              <Choice title="A new address" sub="Type it below" selected={chosen === 'new'} onPress={() => setPicked('new')} />
            </>
          ) : null}
          {door && chosen === 'new' ? (
            <Input
              label="Delivery address" multiline placeholder="Flat or shop number, street, landmark" autoComplete="street-address"
              value={address} onChangeText={setAddress} hint={`In ${s.area}, pin code ${s.pincode}.`}
            />
          ) : null}
          {door && elsewhere > 0 ? (
            <Small>
              {elsewhere === 1 ? 'One saved address is' : `${elsewhere} saved addresses are`} outside pin code {s.pincode}, where this part was checked. To use {elsewhere === 1 ? 'it' : 'one'}, check availability again for that pin code.
            </Small>
          ) : null}
          <H2 style={{ marginTop: space.sm }}>How do you want to pay?</H2>
          <View style={styles.pays}>
            {PAYMENTS.map(([key, label]) => (
              <Choice key={key} style={styles.payChoice} title={key === 'cod' && delivery === 'garage' ? 'At garage' : label} selected={payment === key} onPress={() => setPayment(key)} />
            ))}
          </View>
          <ErrorNote>{error}</ErrorNote>
          <Btn
            title={payment === 'cod' ? `Place order, pay ${rupees(offer.price)} ${delivery === 'garage' ? 'at the garage' : 'in cash'}` : `Pay ${rupees(offer.price)}`}
            busy={busy === 'pay' || busy === 'place'} disabled={!fullName || (door && chosen === 'new' && address.trim().length < 6)} onPress={pay}
          />
          <Small>One catalog price, whichever shop supplies it. Payment goes through Parts Kart.</Small>
        </Panel>
      )}
    </>
  );
}

export function Check({ id }: { id: string }) {
  const { data: s, error, skew } = usePoll<RequestState>(`/requests/${id}`, 1000);
  const now = useNow(skew);
  const { busy, error: actionError, run } = useAction();

  if (error && !s) {
    return (
      <Screen>
        <H1>We could not find that request</H1>
        <Soft>{error.message}</Soft>
        <Btn title="Back to search" onPress={() => router.replace('/search')} />
      </Screen>
    );
  }
  if (!s) return <Screen><Loading label="Checking" /></Screen>;

  const again = () =>
    run('again', async () => {
      const out = await api<{ id: string }>('/requests', { partId: s.part.id, vehicleId: s.vehicleId, year: s.year, fuel: s.fuel, pincode: s.pincode });
      router.replace(`/check/${out.id}`);
    });

  const holdGone = s.status === 'RELEASED' || (s.status === 'OFFERED' && now > 0 && s.holdUntil !== null && Date.parse(s.holdUntil) <= now);

  if (s.status === 'ORDERED' && s.orderCode) {
    return (
      <Screen>
        <H1>This part is ordered</H1>
        <Btn title={`Track order ${s.orderCode}`} onPress={() => router.replace(`/order/${s.orderCode}`)} />
      </Screen>
    );
  }

  if (holdGone) {
    return (
      <Screen>
        <H1>The hold ran out</H1>
        <Soft>A part is held for {s.holdMinutes} minutes. The shop has been told it is free to sell. Check again and we will ask afresh.</Soft>
        <Panel><PartLine part={s.part} vehicle={s.vehicle} /></Panel>
        <ErrorNote>{actionError}</ErrorNote>
        <Btn title="Check again" busy={busy === 'again'} onPress={again} />
        <Btn tone="line" title="Back to search" onPress={() => router.replace('/search')} />
      </Screen>
    );
  }

  if (s.status === 'PINGING') {
    return (
      <Screen>
        <Checking s={s} now={now} />
        <Panel>
          <PartLine part={s.part} vehicle={s.vehicle} />
          <Facts rows={[['Deliver to', `${s.area}, ${s.pincode}`], ['Price', rupees(s.part.price)]]} />
        </Panel>
        {s.autopilot ? (
          <LocalNote>
            <Small><B>Local build.</B> Shops are on autopilot and answer by themselves in a few seconds. A shop that is signed in on a phone answers for itself.</Small>
          </LocalNote>
        ) : null}
      </Screen>
    );
  }

  return (
    <Screen>
      <Checkout s={s} now={now} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  waveChip: { borderWidth: 1, borderColor: 'rgba(243,243,243,0.35)', borderRadius: radius.pill, paddingHorizontal: 10, height: 26, justifyContent: 'center' },
  count: { fontFamily: mono, fontSize: 40, lineHeight: 46, color: colors.onInk },
  slots: { flexDirection: 'row', gap: space.sm },
  slot: { flex: 1, minHeight: 68, borderWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(243,243,243,0.4)', borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 2 },
  slotYes: { borderStyle: 'solid', backgroundColor: colors.onInk, borderColor: colors.onInk },
  slotDone: { borderStyle: 'solid', borderColor: 'rgba(243,243,243,0.18)', opacity: 0.6 },
  slotKm: { fontFamily: mono, fontSize: 13, color: colors.onInk },
  slotWord: { fontFamily: mono, fontSize: 11, color: colors.onInkSoft },
  pays: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  payChoice: { flexBasis: '47%', flexGrow: 1 },
});
