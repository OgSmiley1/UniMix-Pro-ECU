import React, { useEffect, useState } from 'react';
import { ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import type { BridgeStatus } from '@unimix/shared-types';
import { getIpAddresses, nativeHelpersAvailable } from '../../modules/unimix-native';
import { EcuLink } from '../services/ecu-link.service';
import { Body, Button, Card, ErrorText, Screen, Title, colors } from '../ui';

interface Props {
  link: EcuLink;
}

/**
 * WiFi bridge: shares the adapter this phone is connected to as a raw TCP port (like a WiFi
 * ELM327), so a laptop (UniMix car bridge for Claude, or any OBD app) can use it. While it
 * runs, the app's own live data and scans pause so two conversations never share the adapter.
 */
export function BridgeScreen({ link }: Props): React.JSX.Element {
  const [status, setStatus] = useState<BridgeStatus | null>(null);
  const [port, setPort] = useState('35000');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [test, setTest] = useState<string | null>(null);
  const [ips, setIps] = useState(getIpAddresses());

  useEffect(() => {
    let alive = true;
    const poll = (): void => {
      setIps(getIpAddresses());
      link
        .bridgeStatus()
        .then((s) => alive && setStatus(s))
        .catch(() => undefined);
    };
    poll();
    const t = setInterval(poll, 1500);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [link]);

  const toggle = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setTest(null);
    try {
      if (status?.running) {
        setStatus(await link.stopBridge());
      } else {
        const p = Number(port);
        if (!Number.isInteger(p) || p < 1024 || p > 65535) {
          throw new Error('Use a port between 1024 and 65535. Android does not let apps open lower ports.');
        }
        setStatus(await link.startBridge(p));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const selfTest = async (): Promise<void> => {
    setTest('Testing…');
    try {
      const reply = await link.selfTestBridge(status?.port ?? Number(port));
      setTest(`Bridge answers: "${reply}". The phone side works; if another device cannot connect, it is a network issue (see below).`);
    } catch (e) {
      setTest(`Self-test failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const running = status?.running === true;
  const p = status?.port ?? Number(port);
  const addresses = ips.filter((a) => !a.address.startsWith('127.'));
  const best = addresses.find((a) => a.likelyHotspot) ?? addresses[0];
  const commands = best
    ? [
        `Claude Desktop / laptop:  node car-bridge.cjs --car tcp://${best.address}:${p}`,
        `Or let it search:          node car-bridge.cjs --car auto`,
      ].join('\n')
    : '';

  return (
    <Screen>
      <Title>WiFi bridge</Title>
      <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 24 }}>
        <Card>
          <Text style={styles.heading}>{running ? `Running on port ${status?.port}` : 'Stopped'}</Text>
          {running ? (
            <>
              <Text style={[styles.clients, { color: status?.clients.length ? colors.accent : colors.warn }]}>
                {status?.clients.length ? `Connected: ${status.clients.join(', ')}` : 'Waiting for a device to connect…'}
              </Text>
              <Body muted>
                Traffic: {status?.bytesIn ?? 0} B in · {status?.bytesOut ?? 0} B out. Keeps running in the background (see the notification).
              </Body>
            </>
          ) : (
            <>
              <Text style={styles.label}>Port</Text>
              <TextInput value={port} onChangeText={setPort} keyboardType="number-pad" style={styles.input} placeholderTextColor={colors.muted} />
            </>
          )}
          <Button label={running ? 'Stop bridge' : 'Start bridge'} loading={busy} onPress={toggle} />
          {running && <Button label="Self-test (from this phone)" variant="ghost" onPress={() => void selfTest()} />}
          {test && <Body>{test}</Body>}
        </Card>
        <ErrorText message={error} />

        <Card>
          <Text style={styles.heading}>Connect from another device</Text>
          {addresses.length === 0 ? (
            <Body muted>
              {nativeHelpersAvailable
                ? 'This phone has no network right now. Turn on the hotspot (Settings > Hotspot), then come back.'
                : 'Address list unavailable in this build. On the laptop, use the default gateway address (ipconfig / ip route).'}
            </Body>
          ) : (
            addresses.map((a) => (
              <View key={`${a.interface}-${a.address}`} style={styles.addr}>
                <Text style={styles.addrText}>
                  {a.address}:{p}
                </Text>
                <Text style={styles.addrMeta}>{a.likelyHotspot ? 'hotspot (use this)' : a.interface}</Text>
              </View>
            ))
          )}
          <Text style={styles.step}>1. Turn on this phone's hotspot. Android does not let apps switch it on.</Text>
          <Text style={styles.step}>2. Join the hotspot from the laptop or the other phone.</Text>
          <Text style={styles.step}>3. Point the OBD app or the UniMix car bridge at the address above.</Text>
          {commands ? (
            <>
              <Text style={styles.mono}>{commands}</Text>
              <Button label="Share these commands" variant="ghost" onPress={() => void Share.share({ message: commands })} />
            </>
          ) : null}
          <Body muted>
            Claude cannot reach this phone directly over the internet. The car bridge on a laptop (or a tunnel) is what connects Claude to this port.
          </Body>
        </Card>

        <Card style={{ borderColor: colors.warn }}>
          <Text style={styles.warn}>Security</Text>
          <Body>
            No password and no encryption: anyone on the same network can send commands to the car. Use only your own hotspot and stop the bridge when done.
          </Body>
        </Card>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { color: colors.text, fontSize: 16, fontWeight: '700' },
  clients: { fontSize: 15, fontWeight: '700' },
  warn: { color: colors.warn, fontSize: 16, fontWeight: '700' },
  label: { color: colors.muted, fontSize: 12 },
  step: { color: colors.text, fontSize: 14, lineHeight: 20 },
  mono: { color: colors.accent, fontSize: 12, fontFamily: 'monospace', marginTop: 4 },
  addr: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderColor: colors.border, borderWidth: 1, borderRadius: 10, padding: 10 },
  addrText: { color: colors.text, fontSize: 18, fontWeight: '800', fontFamily: 'monospace' },
  addrMeta: { color: colors.muted, fontSize: 12 },
  input: {
    color: colors.text,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
});
