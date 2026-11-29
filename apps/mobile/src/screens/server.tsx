/** Where is the Parts Kart server? On the computer, on the same Wi-Fi as this phone. */

import { router } from 'expo-router';
import { useState } from 'react';

import { Btn, ErrorNote, H1, Input, Mono, Panel, Screen, Small, Soft, Stack2 } from '@/components/ui';
import { useAction } from '@/hooks/use-api';
import { space } from '@/theme';
import { checkHealth } from '@/utils/api';
import { cleanServer, guessServer, setConfig, useConfig } from '@/utils/config';
import { forgetPush } from '@/utils/push';

export function ServerSettings() {
  const cfg = useConfig();
  const guess = guessServer();
  const [value, setValue] = useState(cfg.server || guess);
  const [note, setNote] = useState<string | null>(null);
  const { busy, error, run } = useAction();

  const save = (address: string) =>
    run('save', async () => {
      setNote(null);
      const url = cleanServer(address);
      if (!url) throw new Error('Type the address, for example 192.168.1.20:3010.');
      const health = await checkHealth(url);
      if (health.state === 'unreachable') {
        throw new Error(`No Parts Kart server answered at ${url}. Check that it is running on the computer, that the phone is on the same Wi-Fi, and that Windows Firewall allows Node.js on private networks.`);
      }
      if (health.state === 'other') throw new Error(health.message);
      const current = cfg.server || guess;
      const next = url === guess ? '' : url;
      if (url === current) setConfig({ server: next });
      else {
        // Signing in is per server, so a new address starts signed out. Take this phone off the old
        // server's push list first.
        await forgetPush();
        setConfig({ server: next, customerToken: null, shopToken: null, riderToken: null });
      }
      // The address is right even if the database or API behind it is down; the home screen keeps
      // checking and says when it is back.
      if (health.state !== 'ok') {
        setNote(`Saved. ${health.message}`);
        return;
      }
      if (router.canGoBack()) router.back();
      else router.replace('/');
    });

  return (
    <Screen>
      <Stack2 gap={space.sm}>
        <H1>Server address</H1>
        <Soft>The app talks to the Parts Kart server running on your computer. The phone and the computer must be on the same Wi-Fi.</Soft>
      </Stack2>
      <Input
        label="Address" placeholder="192.168.1.20:3010" autoCapitalize="none" autoCorrect={false} keyboardType="url"
        value={value} onChangeText={setValue}
        hint="The computer’s Wi-Fi address and port 3010. On the computer, run ipconfig and read the IPv4 Address under the Wi-Fi adapter."
      />
      <ErrorNote>{error ?? note}</ErrorNote>
      <Btn title="Test and save" busy={busy === 'save'} onPress={() => save(value)} />
      {guess ? (
        <Panel>
          <Small>Found automatically, from where this app was loaded:</Small>
          <Mono>{guess}</Mono>
          <Btn size="sm" tone="line" title="Use this address" onPress={() => { setValue(guess); save(guess); }} />
        </Panel>
      ) : null}
    </Screen>
  );
}
