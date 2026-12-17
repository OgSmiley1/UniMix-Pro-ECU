import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { ECUFamily, EngineProfile } from '@unimix/shared-types';
import { ApiService, FamiliesResponse } from '../services/api.service';
import { BUNDLED_PROFILES } from '@unimix/ecu-core';
import { EcuLink, connectBackend, connectBle, connectClassic } from '../services/ecu-link.service';
import { Body, Button, Card, ErrorText, Screen, Title, colors } from '../ui';
import type { Selection } from './ECUDiscoveryScreen';

interface Props {
  api: ApiService;
  selection: Selection;
  onConnected: (link: EcuLink, profile: EngineProfile | null) => void;
  onBack: () => void;
}

const FALLBACK_FAMILIES: FamiliesResponse['families'] = [
  { family: 'obd2', name: 'Generic OBD-II (ELM327)', status: 'available' },
  { family: 'haltech', name: 'Haltech', status: 'planned' },
  { family: 'motec', name: 'MoTeC', status: 'planned' },
  { family: 'unichip', name: 'Unichip', status: 'planned' },
  { family: 'apexi', name: "A'PEXi", status: 'planned' },
];

export function ECUConnectionScreen({ api, selection, onConnected, onBack }: Props): React.JSX.Element {
  const [families, setFamilies] = useState(FALLBACK_FAMILIES);
  const [family, setFamily] = useState<ECUFamily>('obd2');
  const [link, setLink] = useState<EcuLink | null>(null);
  const [profile, setProfile] = useState<EngineProfile | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .families()
      .then((r) => setFamilies(r.families))
      .catch(() => undefined); // offline backend: keep the static list
  }, [api]);

  const connect = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const l =
        selection.transport === 'bt-classic' && selection.device
          ? await connectClassic(selection.device, api)
          : selection.transport === 'ble' && selection.device
            ? await connectBle(selection.device, api)
            : await connectBackend(api, selection.transport, selection.device);
      setLink(l);
      if (l.profileCandidates.length === 1) setProfile(l.profileCandidates[0]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const identity = link?.metadata.identity;

  return (
    <Screen>
      <Title>{selection.device?.name ?? 'Simulator'}</Title>
      <ScrollView contentContainerStyle={{ gap: 12 }}>
        {!link && (
          <Card>
            <Text style={styles.heading}>ECU family</Text>
            {families.map((f) => {
              const available = f.status === 'available';
              return (
                <Pressable
                  key={f.family}
                  disabled={!available}
                  onPress={() => setFamily(f.family)}
                  style={[styles.row, family === f.family && styles.rowActive, !available && { opacity: 0.4 }]}
                >
                  <Text style={styles.rowText}>{f.name}</Text>
                  <Text style={styles.rowMeta}>{available ? 'ready' : 'coming soon'}</Text>
                </Pressable>
              );
            })}
            <Body muted>Only generic OBD-II is live today. Aftermarket ECU adapters are registered but not implemented yet.</Body>
          </Card>
        )}

        {link && identity && (
          <>
            <Card>
              <Text style={styles.heading}>Connected</Text>
              <Body>{identity.name}</Body>
              <Body muted>VIN: {identity.vin ?? 'not reported'}</Body>
              <Body muted>Manufacturer: {identity.manufacturer ?? 'unknown'}</Body>
              <Body muted>Protocol: {identity.protocol ?? 'unknown'}</Body>
              <Body muted>
                Live data {link.capabilities.canReadLiveData ? '✓' : '✗'} · Trouble codes{' '}
                {link.capabilities.canReadDtc ? '✓' : '✗'} · Scan {link.capabilities.canScan ? '✓' : '✗'} · Clear codes{' '}
                {link.capabilities.canClearDtc ? '✓' : '✗'} · Tune read {link.capabilities.canReadTune ? '✓' : '✗'} · Tune
                write {link.capabilities.canWriteTune ? '✓' : '✗'}
              </Body>
            </Card>

            <Card>
              <Text style={styles.heading}>Engine profile</Text>
              {link.profileCandidates.length === 0 && (
                <Body muted>
                  {link.metadata.identity.vin ? 'No profile matched this VIN.' : 'This car does not report its VIN.'} Pick your engine below so
                  live limits, the scan and the switches know your car.
                </Body>
              )}
              {(link.profileCandidates.length ? link.profileCandidates : BUNDLED_PROFILES).map((p) => (
                <Pressable
                  key={p.id}
                  onPress={() => setProfile(p)}
                  style={[styles.row, profile?.id === p.id && styles.rowActive]}
                >
                  <Text style={styles.rowText}>
                    {p.make} {p.engine}
                  </Text>
                  <Text style={styles.rowMeta}>{p.model}</Text>
                </Pressable>
              ))}
            </Card>
          </>
        )}
        <ErrorText message={error} />
      </ScrollView>

      <View style={{ gap: 8 }}>
        {link ? (
          <Button label="Continue to live data" onPress={() => onConnected(link, profile)} />
        ) : (
          <Button label="Connect" loading={busy} disabled={family !== 'obd2'} onPress={connect} />
        )}
        <Button label="Back" variant="ghost" onPress={onBack} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { color: colors.text, fontSize: 16, fontWeight: '700', marginBottom: 4 },
  row: {
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    gap: 2,
  },
  rowActive: { borderColor: colors.accent },
  rowText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  rowMeta: { color: colors.muted, fontSize: 12 },
});
