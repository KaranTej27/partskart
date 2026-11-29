/** Phone number and one-time code, the same for customers, shops and riders. */

import { useState } from 'react';
import { View } from 'react-native';

import { B, Btn, ErrorNote, H1, Input, Link2, LocalNote, Mono, Pick, Row, Small, Soft, Stack2 } from '@/components/ui';
import { useApp } from '@/components/app-provider';
import { useAction } from '@/hooks/use-api';
import { space } from '@/theme';
import { api, TOKEN_KEY, type Realm } from '@/utils/api';
import { setConfig } from '@/utils/config';

type Suggestion = { label: string; phone: string };

export function Login({ realm, title, lede, onDone }: { realm: Realm; title: string; lede?: string; onDone?: () => void }) {
  // The local build lists its seeded accounts, so nobody has to remember a made-up number.
  const { demo } = useApp();
  const suggestions: Suggestion[] =
    realm === 'shop'
      ? (demo?.accounts.shops ?? []).map((s) => ({ label: `${s.name}, ${s.area} · Type ${s.type}`, phone: s.phone }))
      : realm === 'rider'
        ? (demo?.accounts.riders ?? []).map((r) => ({ label: r.name, phone: r.phone }))
        : (demo?.accounts.customers ?? []).map((c) => ({ label: c.name, phone: c.phone }));
  const [phone, setPhone] = useState('');
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [known, setKnown] = useState(true);
  const [localCode, setLocalCode] = useState<string | null>(null);
  const { busy, error, run, clearError } = useAction();

  const send = (number = phone) =>
    run('send', async () => {
      const out = await api<{ known: boolean; localCode?: string }>('/auth/otp', { phone: number, realm });
      setPhone(number);
      setKnown(out.known);
      setLocalCode(out.localCode ?? null);
      setCode('');
      setStep('code');
    });

  const verify = (value = code) =>
    run('verify', async () => {
      const out = await api<{ token: string }>('/auth/verify', { phone, code: value, realm, name, client: 'app' });
      setConfig({ [TOKEN_KEY[realm]]: out.token });
      onDone?.();
    });

  return (
    <Stack2 gap={space.lg}>
      <Stack2 gap={space.sm}>
        <H1>{title}</H1>
        {lede ? <Soft>{lede}</Soft> : null}
      </Stack2>

      {step === 'phone' ? (
        <>
          <Input
            label="Mobile number" hint="We text you a 6 digit code. No password."
            keyboardType="number-pad" inputMode="numeric" autoComplete="tel" maxLength={10} placeholder="10 digit number"
            value={phone} onChangeText={(v) => { setPhone(v.replace(/\D/g, '')); clearError(); }}
          />
          <ErrorNote>{error}</ErrorNote>
          <Btn title="Send code" busy={busy === 'send'} disabled={phone.length !== 10} onPress={() => send()} />
          {suggestions.length ? (
            <LocalNote>
              <Small><B>Local build.</B> These demo accounts are seeded. Tap one to use its number.</Small>
              <Row wrap gap={space.sm}>
                {suggestions.map((s) => (
                  <Pick key={s.phone} label={s.label} selected={false} onPress={() => send(s.phone)} />
                ))}
              </Row>
            </LocalNote>
          ) : null}
        </>
      ) : (
        <>
          <Row wrap gap={space.sm}>
            <Soft>Code sent to +91 {phone}.</Soft>
            <Link2 title="Change number" onPress={() => { setStep('phone'); clearError(); }} />
          </Row>
          {realm === 'customer' && !known ? (
            <Input label="Your name" autoComplete="name" placeholder="Name for your orders" value={name} onChangeText={setName} />
          ) : null}
          <Input
            label="6 digit code" keyboardType="number-pad" inputMode="numeric" autoComplete="sms-otp" maxLength={6}
            value={code} onChangeText={(v) => { setCode(v.replace(/\D/g, '')); clearError(); }}
            style={{ fontSize: 22, letterSpacing: 6, textAlign: 'center' }}
          />
          {localCode ? (
            <LocalNote>
              <Small>
                <B>Local build.</B> No SMS provider is attached, so the code is shown here: <Mono>{localCode}</Mono>
              </Small>
              <View style={{ alignSelf: 'flex-start' }}>
                <Btn size="sm" tone="line" title="Use this code" busy={busy === 'verify'} onPress={() => { setCode(localCode); verify(localCode); }} />
              </View>
            </LocalNote>
          ) : null}
          <ErrorNote>{error}</ErrorNote>
          <Btn title="Sign in" busy={busy === 'verify'} disabled={code.length !== 6} onPress={() => verify()} />
          <Link2 title="Send a new code" onPress={() => send()} />
        </>
      )}
    </Stack2>
  );
}
