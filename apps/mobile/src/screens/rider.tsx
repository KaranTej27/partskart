/**
 * The rider app: the On duty switch, location sharing, the jobs list and the rider's profile.
 * Jobs come from app-provider.tsx, which asks the server every three seconds and notifies on a new
 * pickup; one job opens in screens/job.tsx.
 */

import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Switch, View } from 'react-native';

import { useApp } from '@/components/app-provider';
import { Login } from '@/components/login';
import { PartLine } from '@/components/part-line';
import { TabBar } from '@/components/tab-bar';
import { B, Btn, Bullets, Chip, Empty, ErrorNote, Facts, H1, H2, Input, Link2, Loading, Mono, Panel, Row, Screen, Small, Soft, Stack2, T } from '@/components/ui';
import { useAction, usePoll } from '@/hooks/use-api';
import { colors, space } from '@/theme';
import { api, dateTime, dayOf, rupees, timeOf } from '@/utils/api';
import { serverUrl, setConfig, useConfig } from '@/utils/config';
import { askLocation, openAppSettings, retryLocation, turnOnGps, useRiderLocation } from '@/utils/location';
import type { Job, RiderJobs, RiderProfile } from '@/utils/types';

type Tab = 'jobs' | 'profile';

export const JOB_LABEL: Record<Job['status'], string> = {
  ASSIGNED: 'Pick up', PICKED_UP: 'Deliver', DROPPED: 'Delivered', FAILED: 'Pickup failed', CANCELLED: 'Cancelled',
};
export const isLive = (j: Job) => j.status === 'ASSIGNED' || j.status === 'PICKED_UP';
export const estimate = (source: string) => (source === 'estimate' ? ' · estimate' : '');

/** What location sharing is doing, and the one thing to do about it. */
function LocationCard({ onDuty }: { onDuty: boolean }) {
  const { state } = useRiderLocation();
  if (!onDuty) return <Small>Location sharing is off while you are off duty.</Small>;
  switch (state.kind) {
    case 'ask':
      return (
        <Panel strong>
          <H2>Share your location while on duty</H2>
          <Soft>So the customer can see their part coming, and so pickups near you come to you first.</Soft>
          <Bullets items={[
            'Only while you are on duty and this app is open.',
            'It stops when you go off duty, sign out, or leave the app.',
            'Shops never see it. A customer sees it only while their own order is on the way.',
          ]} />
          <Btn title="Share my location" onPress={askLocation} />
          <Small>Android asks next. Choose “While using the app”.</Small>
        </Panel>
      );
    case 'denied':
      return (
        <Panel strong>
          <H2>Location is off for Parts Kart</H2>
          <Soft>You can still do your jobs, but customers cannot see their part coming and you will not see the distance from where you are.</Soft>
          <Btn title="Allow location" onPress={askLocation} />
        </Panel>
      );
    case 'blocked':
      return (
        <Panel strong>
          <H2>Location is blocked for Parts Kart</H2>
          <Soft>Android will not ask again. Turn it on in Settings: Apps, Parts Kart, Permissions, Location, “Allow only while using the app”. Sharing starts when you come back.</Soft>
          <Btn title="Open settings" onPress={openAppSettings} />
        </Panel>
      );
    case 'gps-off':
      return (
        <Panel strong>
          <H2>Your phone’s location is switched off</H2>
          <Soft>Turn on Location (GPS) to share where you are. Sharing starts by itself once it is on.</Soft>
          <Btn title="Turn on location" onPress={turnOnGps} />
        </Panel>
      );
    case 'error':
      return (
        <Panel strong>
          <H2>Location sharing stopped</H2>
          <Soft>{state.message}</Soft>
          <Btn tone="line" title="Try again" onPress={retryLocation} />
        </Panel>
      );
    case 'sharing':
      return (
        <Stack2 gap={space.xs}>
          <Row wrap gap={space.sm}>
            <Chip tone="solid" label="Sharing location" />
            <Mono style={{ color: colors.soft }}>{state.sentAt ? `Sent ${timeOf(new Date(state.sentAt).toISOString())}` : 'Finding your position'}</Mono>
          </Row>
          {state.problem ? <Small>Could not send the last position: {state.problem}</Small> : null}
        </Stack2>
      );
    default:
      return <Small>Checking location…</Small>;
  }
}

function JobCard({ j }: { j: Job }) {
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push(`/job/${j.token}`)} style={({ pressed }) => pressed && { opacity: 0.7 }}>
      <Panel strong>
        <Row between>
          <Mono>{j.code}</Mono>
          <Chip tone="solid" label={JOB_LABEL[j.status]} />
        </Row>
        <PartLine part={j.part} vehicle={j.vehicle} />
        <Facts
          rows={[
            ['Pick up', `${j.pickup.name}, ${j.pickup.area}`],
            [j.drop.toGarage ? 'Drop at' : 'Drop', j.drop.toGarage ? j.drop.name : j.drop.address],
            ['Ride', `${j.drop.distanceKm} km, about ${j.drop.minutes} min${estimate(j.drop.routeSource)}`],
            ...(j.cash ? ([['Collect', rupees(j.cash)]] as [string, string][]) : []),
          ]}
        />
        <Small style={{ color: colors.ink, fontWeight: '600' }}>Open the job →</Small>
      </Panel>
    </Pressable>
  );
}

function Jobs({ r, reload }: { r: RiderJobs; reload: () => Promise<void> }) {
  const live = r.jobs.filter(isLive);
  const done = r.jobs.filter((j) => !isLive(j));
  return (
    <>
      {live.length ? (
        live.map((j) => <JobCard key={j.token} j={j} />)
      ) : (
        <Empty>{r.onDuty ? 'No jobs right now. Stay on duty with the app open: a new pickup rings the phone.' : 'You are off duty, so no jobs will come. Switch on duty when you are ready to ride.'}</Empty>
      )}
      {done.length ? (
        <Panel>
          <T style={{ fontWeight: '600' }}>Earlier</T>
          {done.slice(0, 10).map((j) => (
            <Pressable key={j.token} accessibilityRole="button" onPress={() => router.push(`/job/${j.token}`)} style={({ pressed }) => [{ borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space.sm }, pressed && { opacity: 0.6 }]}>
              <Row between>
                <Stack2 gap={1} style={{ flex: 1 }}>
                  <Small style={{ color: colors.ink }}>{j.part.title}</Small>
                  <Mono style={{ color: colors.soft }}>{j.code} · {j.pickup.name}{j.droppedAt ? ` · ${dateTime(j.droppedAt)}` : ''}</Mono>
                </Stack2>
                <Chip tone={j.status === 'DROPPED' ? 'line' : 'soft'} label={JOB_LABEL[j.status]} />
              </Row>
            </Pressable>
          ))}
        </Panel>
      ) : null}
      <Link2 title="Refresh" onPress={reload} />
    </>
  );
}

function Profile({ onSignOut, signingOut }: { onSignOut: () => void; signingOut: boolean }) {
  const { data: p, error } = usePoll<RiderProfile>('/profile?realm=rider', 30_000, 'rider');
  if (!p) return error ? <ErrorNote>{error.message}</ErrorNote> : <Loading />;
  return <ProfileForm p={p} onSignOut={onSignOut} signingOut={signingOut} />;
}

function ProfileForm({ p, onSignOut, signingOut }: { p: RiderProfile; onSignOut: () => void; signingOut: boolean }) {
  const [name, setName] = useState(p.name ?? '');
  const [email, setEmail] = useState(p.email ?? '');
  const [vehicle, setVehicle] = useState(p.rider.vehicleNumber ?? '');
  const [saved, setSaved] = useState<RiderProfile | null>(null);
  const { busy, error, run } = useAction();
  const base = saved ?? p;
  const changed = name.trim() !== (base.name ?? '') || email.trim() !== (base.email ?? '') || vehicle.trim().toUpperCase() !== (base.rider.vehicleNumber ?? '');
  const save = () =>
    run('save', async () => {
      const out = await api<RiderProfile>('/profile?realm=rider', { name: name.trim(), email: email.trim(), vehicleNumber: vehicle.trim() }, 'rider');
      setSaved(out);
      setVehicle(out.rider.vehicleNumber ?? '');
    });
  return (
    <>
      <Panel>
        <H2>Your details</H2>
        <Input label="Name" autoComplete="name" value={name} onChangeText={setName} />
        <Input label="Email" hint="Optional." autoComplete="email" keyboardType="email-address" autoCapitalize="none" value={email} onChangeText={setEmail} />
        <Input label="Vehicle number" placeholder="KA06 AB 1234" autoCapitalize="characters" autoCorrect={false} value={vehicle} onChangeText={setVehicle} hint="The number plate of the two-wheeler you ride." />
        <Facts rows={[['Mobile', p.phone ?? '-'], ['Delivered', String(base.rider.delivered)], ['Rider since', dayOf(p.memberSince)]]} />
        <ErrorNote>{error}</ErrorNote>
        <Btn title={saved && !changed ? 'Saved' : 'Save'} busy={busy === 'save'} disabled={!changed || !name.trim()} onPress={save} />
      </Panel>
      <Btn tone="line" title="Sign out" busy={signingOut} onPress={onSignOut} />
      <Small>Signing out takes you off duty, unless a job is still in progress, and stops location sharing on this phone.</Small>
    </>
  );
}

function Signed() {
  const { rider: r, riderError, reloadRider } = useApp();
  const [tab, setTab] = useState<Tab>('jobs');
  const { busy, error, run } = useAction();

  const signOut = () =>
    run('out', async () => {
      if (r?.onDuty && !r.jobs.some(isLive)) await api('/rider/duty', { on: false }, 'rider').catch(() => {});
      await api('/auth/logout', { realm: 'rider' }, 'rider').catch(() => {});
      setConfig({ riderToken: null });
    });

  if (!r) {
    return (
      <Screen>
        {riderError ? <ErrorNote>{riderError.message}</ErrorNote> : <Loading />}
        {riderError ? <Btn tone="line" title="Sign out" onPress={() => setConfig({ riderToken: null })} /> : null}
      </Screen>
    );
  }
  if (!r.active) {
    return (
      <Screen>
        <H1>Your rider account is paused</H1>
        <Soft>No jobs will come to this account. Talk to the Parts Kart operations team.</Soft>
        <Btn tone="line" title="Sign out" busy={busy === 'out'} onPress={signOut} />
      </Screen>
    );
  }

  const setDuty = (on: boolean) => run('duty', async () => { await api('/rider/duty', { on }, 'rider'); await reloadRider(); });
  const live = r.jobs.filter(isLive).length;

  return (
    <Screen footer={<TabBar<Tab> tabs={[['jobs', 'Jobs', live], ['profile', 'Profile', 0]]} value={tab} onChange={setTab} />}>
      <Row between>
        <Stack2 gap={1} style={{ flex: 1 }}>
          <T style={{ fontWeight: '600' }} numberOfLines={1}>{r.rider}</T>
          <Mono style={{ color: colors.soft }}>Rider</Mono>
        </Stack2>
        <Row gap={space.sm}>
          <T style={{ fontWeight: '600' }}>{r.onDuty ? 'On duty' : 'Off duty'}</T>
          <Switch
            accessibilityLabel="On duty" value={r.onDuty} disabled={busy === 'duty'}
            trackColor={{ false: colors.lineStrong, true: colors.ink }} thumbColor="#ffffff"
            onValueChange={(v) => { setDuty(v); }}
          />
        </Row>
      </Row>
      <ErrorNote>{error}</ErrorNote>
      {tab === 'jobs' ? (
        <>
          <LocationCard onDuty={r.onDuty} />
          <Jobs r={r} reload={reloadRider} />
        </>
      ) : (
        <Profile onSignOut={signOut} signingOut={busy === 'out'} />
      )}
    </Screen>
  );
}

export function Rider() {
  const cfg = useConfig();
  return cfg.riderToken ? <Signed /> : <SignIn />;
}

function SignIn() {
  return (
    <Screen>
      <Login realm="rider" title="Rider" lede="For Parts Kart delivery riders. Sign in with the number our team registered for you." />
      <View>
        <Small>
          <B>New rider?</B> Riders are added by the Parts Kart operations team. Ask them to register your number, then sign in here.
        </Small>
      </View>
      <Mono style={{ color: colors.soft }}>{serverUrl().replace(/^https?:\/\//, '')}</Mono>
    </Screen>
  );
}
