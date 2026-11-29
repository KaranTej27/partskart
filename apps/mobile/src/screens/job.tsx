/**
 * One delivery job for the rider: where to pick up and drop, with a map and Google Maps navigation;
 * the pickup check (a photo of the part number and the shop's 4-digit code); "Can't pick up"; and the
 * drop, with cash to collect when the order is cash on delivery.
 */

import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Login } from '@/components/login';
import { PartLine } from '@/components/part-line';
import { openLink, StaticMap, type MapPin } from '@/components/static-map';
import { B, Btn, Check, Chip, Choice, ErrorNote, Facts, H1, H2, Input, Link2, Loading, LocalNote, Mono, Panel, Row, Screen, Small, Soft, Stack2, T } from '@/components/ui';
import { useAction, usePoll } from '@/hooks/use-api';
import { estimate, isLive, JOB_LABEL } from '@/screens/rider';
import { colors, radius, space } from '@/theme';
import { api, rupees, timeOf } from '@/utils/api';
import { useConfig } from '@/utils/config';
import { openAppSettings, useRiderLocation } from '@/utils/location';
import type { Job as JobT } from '@/utils/types';

const FAIL_REASONS = ['The part number does not match', 'The shop does not have it', 'The part is damaged', 'The shop is closed'];

function headline(j: JobT): [string, string] {
  switch (j.status) {
    case 'ASSIGNED':
      return [`Pick up from ${j.pickup.name}`, `${j.pickup.area}. Check the part number, photograph it, and ask the shop for the 4-digit pickup code.`];
    case 'PICKED_UP':
      return j.drop.toGarage ? [`Take it to ${j.drop.name}`, j.drop.address] : [`Deliver to ${j.drop.name}`, j.drop.address];
    case 'DROPPED':
      return [j.drop.toGarage ? 'Handed over at the garage' : 'Delivered', j.droppedAt ? `At ${timeOf(j.droppedAt)}. Thank you.` : 'Thank you.'];
    case 'FAILED':
      return ['Pickup failed', 'We are finding the part at another shop. Nothing more to do on this job.'];
    default:
      return ['Cancelled', 'No pickup needed.'];
  }
}

/** One end of the ride: what it is, how far, and a Navigate button that opens Google Maps. */
function Leg({ title, name, detail, route, note, url, primary }: { title: string; name: string; detail: string; route?: string | null; note?: string | null; url: string; primary: boolean }) {
  return (
    <Stack2 gap={space.xs} style={styles.leg}>
      <Row between>
        <Small style={styles.caps}>{title}</Small>
        <Btn size="sm" tone={primary ? 'solid' : 'line'} title="Navigate" onPress={() => openLink(url)} />
      </Row>
      <T style={{ fontWeight: '600' }}>{name}</T>
      <Small>{detail}</Small>
      {route ? <Mono style={{ color: colors.soft }}>{route}</Mono> : null}
      {note ? <Small>{note}</Small> : null}
    </Stack2>
  );
}

function Pickup({ j, reload }: { j: JobT; reload: () => Promise<void> }) {
  const [photo, setPhoto] = useState<string | null>(null);
  const [otp, setOtp] = useState('');
  const [cameraBlocked, setCameraBlocked] = useState(false);
  const [failing, setFailing] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const { busy, error, run } = useAction();

  const takePhoto = () =>
    run('photo', async () => {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        setCameraBlocked(!perm.canAskAgain);
        throw new Error(perm.canAskAgain ? 'Allow the camera to photograph the part number.' : 'The camera is blocked for Parts Kart. Turn it on in Settings: Apps, Parts Kart, Permissions, Camera.');
      }
      const out = await ImagePicker.launchCameraAsync({ mediaTypes: 'images', base64: true, quality: 0.5 });
      if (out.canceled) return;
      const shot = out.assets[0];
      if (!shot?.base64) throw new Error('The photo could not be read. Take it again.');
      const mime = shot.mimeType?.startsWith('image/') ? shot.mimeType : 'image/jpeg';
      setPhoto(`data:${mime};base64,${shot.base64}`);
    });

  const confirm = () =>
    run('pickup', async () => {
      await api(`/rider/jobs/${j.token}/pickup`, { otp, photo }, 'rider');
      await reload();
    });

  const fail = (why: string) =>
    run('fail', async () => {
      await api(`/rider/jobs/${j.token}/fail`, { reason: why }, 'rider');
      setFailing(false);
      await reload();
    });

  if (failing) {
    return (
      <Panel strong>
        <H2>Why can’t you pick it up?</H2>
        <Small>The order moves to another shop. The shop’s answer score drops if it said Yes without the part.</Small>
        {FAIL_REASONS.map((r) => <Choice key={r} title={r} selected={reason === r} onPress={() => setReason(r)} />)}
        <ErrorNote>{error}</ErrorNote>
        <Btn title={reason ? 'Report and leave the shop' : 'Pick a reason'} disabled={!reason} busy={busy === 'fail'} onPress={() => reason && fail(reason)} />
        <Btn tone="line" title="Back to the pickup" onPress={() => { setFailing(false); setReason(null); }} />
      </Panel>
    );
  }

  return (
    <Panel strong>
      <H2>Pickup check</H2>
      <Small>The part number on the box must read <B>{j.part.partNumber}</B>.</Small>

      <T style={{ fontWeight: '600' }}>1. Photo of the part number</T>
      {photo ? (
        <Stack2 gap={space.sm}>
          <Image source={{ uri: photo }} style={styles.photo} contentFit="cover" accessibilityLabel="Your photo of the part number" />
          <Row><Btn size="sm" tone="line" title="Take it again" busy={busy === 'photo'} onPress={takePhoto} /></Row>
        </Stack2>
      ) : (
        <Btn tone="line" title="Take photo" busy={busy === 'photo'} onPress={takePhoto} />
      )}
      {cameraBlocked ? <Link2 title="Open settings" onPress={openAppSettings} /> : null}

      <Input
        label="2. Pickup code from the shop" hint="The shop reads out a 4-digit code."
        keyboardType="number-pad" inputMode="numeric" maxLength={4} value={otp}
        onChangeText={(v) => setOtp(v.replace(/\D/g, ''))}
        style={{ fontSize: 22, letterSpacing: 8, textAlign: 'center' }}
      />
      <ErrorNote>{error}</ErrorNote>
      <Btn title="Confirm pickup" busy={busy === 'pickup'} disabled={!photo || otp.length !== 4 || Boolean(busy)} onPress={confirm} />
      <Link2 title="Can’t pick up?" onPress={() => setFailing(true)} />
    </Panel>
  );
}

function Drop({ j, reload }: { j: JobT; reload: () => Promise<void> }) {
  const [cash, setCash] = useState(false);
  const { busy, error, run } = useAction();
  const collect = j.cash > 0;
  const drop = () =>
    run('drop', async () => {
      await api(`/rider/jobs/${j.token}/drop`, { cash: collect && cash }, 'rider');
      await reload();
    });
  return (
    <Panel strong>
      <H2>{j.drop.toGarage ? 'Hand it over at the garage' : 'Hand it over'}</H2>
      {collect ? (
        <>
          <Soft>Cash on delivery. Collect {rupees(j.cash)} before you hand over the part.</Soft>
          <Check label={`Cash collected ${rupees(j.cash)}`} value={cash} onChange={setCash} />
        </>
      ) : (
        <Soft>{j.drop.toGarage ? 'Give the part to the garage desk.' : 'Already paid. Nothing to collect.'}</Soft>
      )}
      <ErrorNote>{error}</ErrorNote>
      <Btn title={j.drop.toGarage ? 'Handed over at the garage' : 'Mark delivered'} busy={busy === 'drop'} disabled={collect && !cash} onPress={drop} />
    </Panel>
  );
}

export function Job({ token }: { token: string }) {
  const cfg = useConfig();
  const { data: j, error, reload } = usePoll<JobT>(cfg.riderToken ? `/rider/jobs/${token}` : null, 3000, 'rider');
  const { state, fix } = useRiderLocation();
  const { busy, error: actionError, run } = useAction();

  if (!cfg.riderToken) {
    return <Screen><Panel><Login realm="rider" title="Sign in to see this job" lede="Use the number Parts Kart registered for you." /></Panel></Screen>;
  }
  if (error && !j) {
    return (
      <Screen>
        <H1>We could not open this job</H1>
        <Soft>{error.message}</Soft>
        <Btn title="Your jobs" onPress={() => router.replace('/rider')} />
      </Screen>
    );
  }
  if (!j) return <Screen><Loading label="Loading the job" /></Screen>;

  const [title, sub] = headline(j);
  const live = isLive(j);
  const sharing = state.kind === 'sharing' && fix;
  const pins: MapPin[] = [
    { label: 'S', lat: j.pickup.lat, lng: j.pickup.lng },
    { label: 'D', lat: j.drop.lat, lng: j.drop.lng },
    ...(sharing && live ? [{ label: 'R' as const, lat: fix.lat, lng: fix.lng }] : []),
  ];
  const toPickup = j.pickup.route
    ? `From you: ${j.pickup.route.km} km, about ${j.pickup.route.minutes} min${estimate(j.pickup.route.source)}`
    : j.status === 'ASSIGNED' && !sharing
      ? 'Share your location on the Jobs screen to see the distance from you.'
      : null;

  return (
    <Screen>
      <Panel ink={live}>
        <Row between>
          <Mono onInk={live}>Job {j.code}</Mono>
          <Chip onInk={live} label={JOB_LABEL[j.status]} />
        </Row>
        <H1 onInk={live}>{title}</H1>
        <Soft onInk={live}>{sub}</Soft>
        {j.cash > 0 && live ? <Mono style={{ color: colors.onInkSoft }}>Collect {rupees(j.cash)} in cash at the drop</Mono> : null}
      </Panel>

      <Panel>
        <PartLine part={j.part} vehicle={j.vehicle} large />
      </Panel>

      <Panel>
        <StaticMap
          pins={pins}
          label={`Map of the pickup and the drop for job ${j.code}`}
          legend={`S ${j.pickup.isHub ? 'garage' : 'shop'} · D ${j.drop.toGarage ? 'garage' : 'customer'}${sharing && live ? ' · R you' : ''}`}
          link={j.status === 'PICKED_UP' ? j.drop.mapsUrl : j.pickup.mapsUrl}
        />
        <Leg
          title="Pick up" name={j.pickup.name} detail={j.pickup.area} route={toPickup} url={j.pickup.mapsUrl} primary={j.status === 'ASSIGNED'}
          note={j.pickup.exact ? null : 'This pin marks the shop’s area, not its door. Look for the shop name when you get there.'}
        />
        <Leg
          title={j.drop.toGarage ? 'Drop at the garage' : 'Drop'} name={j.drop.name} detail={j.drop.address} url={j.drop.mapsUrl} primary={j.status === 'PICKED_UP'}
          route={`Shop to drop: ${j.drop.distanceKm} km, about ${j.drop.minutes} min${estimate(j.drop.routeSource)}`}
        />
      </Panel>

      {j.autopilot && live ? (
        <LocalNote>
          <Small><B>Local build.</B> The autopilot is moving this order along by itself, a step every few seconds. To do the pickup and drop yourself, take this job off autopilot.</Small>
          <View style={{ alignSelf: 'flex-start' }}>
            <Btn size="sm" tone="line" title="I’ll do this job myself" busy={busy === 'manual'} onPress={() => run('manual', async () => { await api(`/job/${j.token}/manual`, {}, 'rider'); await reload(); })} />
          </View>
          <ErrorNote>{actionError}</ErrorNote>
        </LocalNote>
      ) : null}

      {j.status === 'ASSIGNED' ? <Pickup key={`p-${j.token}`} j={j} reload={reload} /> : null}
      {j.status === 'PICKED_UP' ? <Drop key={`d-${j.token}`} j={j} reload={reload} /> : null}

      <Panel>
        <Facts
          rows={[
            ['Assigned', j.assignedAt ? timeOf(j.assignedAt) : '-'],
            ['Picked up', j.pickedAt ? `${timeOf(j.pickedAt)}${j.hasPhoto ? ', photo and code checked' : ''}` : '-'],
            [j.drop.toGarage ? 'At the garage' : 'Delivered', j.droppedAt ? timeOf(j.droppedAt) : '-'],
          ]}
        />
        <Chip tone="soft" label="Phone numbers stay hidden both ways" />
      </Panel>
      <Btn tone="line" title="All jobs" onPress={() => router.replace('/rider')} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  leg: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space.md },
  caps: { textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: '600' },
  photo: { width: '100%', aspectRatio: 4 / 3, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.wash },
});
