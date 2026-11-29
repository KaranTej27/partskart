/** The customer's profile: name and email, saved addresses, saved cars, and signing out. */

import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { AddressForm } from '@/components/address-form';
import { EXAMPLE_PINCODE, useApp } from '@/components/app-provider';
import { Login } from '@/components/login';
import { Btn, Chip, Empty, ErrorNote, Facts, H1, H2, Input, Link2, Loading, Panel, Row, Screen, Small, Stack2, T } from '@/components/ui';
import { useAction, usePoll } from '@/hooks/use-api';
import { colors, space } from '@/theme';
import { api, dayOf } from '@/utils/api';
import { setConfig, useConfig } from '@/utils/config';
import type { CustomerProfile } from '@/utils/types';

function Details({ p, reload }: { p: CustomerProfile; reload: () => Promise<void> }) {
  const [name, setName] = useState(p.name ?? '');
  const [email, setEmail] = useState(p.email ?? '');
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  const changed = name.trim() !== (p.name ?? '') || email.trim() !== (p.email ?? '');
  const save = () =>
    run('save', async () => {
      await api('/profile?realm=customer', { name: name.trim(), email: email.trim() }, 'customer');
      await reload();
      setSaved(true);
    });
  return (
    <Panel>
      <H2>Your details</H2>
      <Input label="Name" autoComplete="name" value={name} onChangeText={(v) => { setName(v); setSaved(false); }} />
      <Input label="Email" hint="Optional. For receipts." autoComplete="email" keyboardType="email-address" autoCapitalize="none" value={email} onChangeText={(v) => { setEmail(v); setSaved(false); }} />
      <Facts rows={[['Mobile', p.phone ?? '-'], ['Member since', dayOf(p.memberSince)], ['Orders', String(p.orders)]]} />
      <Small>Your mobile number is how you sign in, so it cannot be changed here.</Small>
      <ErrorNote>{error}</ErrorNote>
      <Btn title={saved && !changed ? 'Saved' : 'Save'} busy={busy === 'save'} disabled={!changed || !name.trim()} onPress={save} />
    </Panel>
  );
}

function Addresses({ p, reload }: { p: CustomerProfile; reload: () => Promise<void> }) {
  const { area } = useApp();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<number | null>(null);
  const { busy, error, run } = useAction();
  const remove = (id: number) =>
    run(`rm-${id}`, async () => {
      await api(`/profile/addresses/${id}/remove`, {}, 'customer');
      setRemoving(null);
      await reload();
    });
  return (
    <Panel>
      <H2>Saved addresses</H2>
      {p.addresses.length ? (
        p.addresses.map((a) => (
          <Stack2 key={a.id} gap={space.xs} style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space.sm }}>
            <Row between>
              <T style={{ fontWeight: '600', flex: 1 }}>{a.label}</T>
              <Row gap={space.xs}>
                {a.isDefault ? <Chip tone="solid" label="Default" /> : null}
                {a.serviceable ? null : <Chip tone="dash" label="Outside delivery area" />}
              </Row>
            </Row>
            <Small style={{ color: colors.ink }}>{a.line}</Small>
            <Small>{a.area ? `${a.area}, ` : ''}{a.pincode}{a.lat === null ? ' · not on the map' : ''}</Small>
            {removing === a.id ? (
              <Row gap={space.sm}>
                <Btn size="sm" title="Yes, remove it" busy={busy === `rm-${a.id}`} onPress={() => remove(a.id)} />
                <Btn size="sm" tone="line" title="Keep" onPress={() => setRemoving(null)} />
              </Row>
            ) : (
              <Link2 title="Remove" onPress={() => setRemoving(a.id)} />
            )}
          </Stack2>
        ))
      ) : (
        <Small>No saved addresses yet. Save one and pick it at checkout.</Small>
      )}
      <ErrorNote>{error}</ErrorNote>
      {adding ? (
        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space.md }}>
          <AddressForm
            defaultPincode={area?.examplePincode ?? EXAMPLE_PINCODE}
            onSaved={() => { setAdding(false); reload(); }}
            onCancel={() => setAdding(false)}
          />
        </View>
      ) : p.addresses.length < 10 ? (
        <Btn tone="line" title="Add an address" onPress={() => setAdding(true)} />
      ) : (
        <Small>You can keep up to 10 addresses. Remove one to add another.</Small>
      )}
    </Panel>
  );
}

function Vehicles({ p, reload }: { p: CustomerProfile; reload: () => Promise<void> }) {
  const [removing, setRemoving] = useState<number | null>(null);
  const { busy, error, run } = useAction();
  const remove = (id: number) =>
    run(`rm-${id}`, async () => {
      await api(`/profile/vehicles/${id}/remove`, {}, 'customer');
      setRemoving(null);
      await reload();
    });
  return (
    <Panel>
      <H2>Saved cars</H2>
      {p.vehicles.length ? (
        p.vehicles.map((v) => (
          <Row key={v.id} between style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space.sm }}>
            <T style={{ flex: 1 }}>{v.label}</T>
            {removing === v.id ? (
              <Row gap={space.sm}>
                <Btn size="sm" title="Remove" busy={busy === `rm-${v.id}`} onPress={() => remove(v.id)} />
                <Btn size="sm" tone="line" title="Keep" onPress={() => setRemoving(null)} />
              </Row>
            ) : (
              <Link2 title="Remove" onPress={() => setRemoving(v.id)} />
            )}
          </Row>
        ))
      ) : (
        <Small>The cars you order parts for are saved here.</Small>
      )}
      <ErrorNote>{error}</ErrorNote>
    </Panel>
  );
}

export function CustomerProfileScreen() {
  const cfg = useConfig();
  const { data: p, error, reload } = usePoll<CustomerProfile>(cfg.customerToken ? '/profile?realm=customer' : null, 30_000, 'customer');
  const { busy, run } = useAction();

  if (!cfg.customerToken) {
    return <Screen><Panel><Login realm="customer" title="Your profile" lede="Sign in with your mobile number." /></Panel></Screen>;
  }
  if (!p) return <Screen>{error ? <ErrorNote>{error.message}</ErrorNote> : <Loading />}</Screen>;

  const signOut = () =>
    run('out', async () => {
      await api('/auth/logout', { realm: 'customer' }, 'customer').catch(() => {});
      setConfig({ customerToken: null });
      router.replace('/');
    });

  return (
    <Screen>
      <H1>{p.name ? p.name : 'Your profile'}</H1>
      <Details p={p} reload={reload} />
      <Addresses p={p} reload={reload} />
      <Vehicles p={p} reload={reload} />
      {p.addresses.length === 0 && p.vehicles.length === 0 ? <Empty>Addresses and cars you save make checkout quicker.</Empty> : null}
      <Btn tone="line" title="Sign out" busy={busy === 'out'} onPress={signOut} />
    </Screen>
  );
}
