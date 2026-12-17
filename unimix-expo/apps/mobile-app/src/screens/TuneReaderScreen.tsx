import React, { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import type { DiagnosticTroubleCode, EngineProfile, TuneParameters, ValidationResult } from '@unimix/shared-types';
import { ApiService } from '../services/api.service';
import { EcuLink } from '../services/ecu-link.service';
import { Body, Button, Card, ErrorText, Screen, Title, colors } from '../ui';

interface Props {
  api: ApiService;
  link: EcuLink;
  profile: EngineProfile | null;
}

const mid = (r?: { min: number; max: number }, fallback = 0): string => (r ? ((r.min + r.max) / 2).toFixed(1) : String(fallback));

function defaultsFor(profile: EngineProfile): Record<string, string> {
  return {
    afrIdle: mid(profile.afr.idle),
    afrCruise: mid(profile.afr.cruise),
    afrWot: mid(profile.afr.wotBoost ?? profile.afr.wotNa),
    boost: profile.boostPsi ? String(profile.boostPsi.stockSafe.max) : '0',
    tIdle: String(profile.timingDeg.idle),
    tCruise: String(profile.timingDeg.cruise),
    tWot: String(profile.timingDeg.wot),
    octane: String(profile.fuel.recommendedOctane),
  };
}

const FIELDS: Array<[string, string]> = [
  ['afrIdle', 'AFR idle'],
  ['afrCruise', 'AFR cruise'],
  ['afrWot', 'AFR full throttle'],
  ['boost', 'Boost (psi)'],
  ['tIdle', 'Timing idle (°)'],
  ['tCruise', 'Timing cruise (°)'],
  ['tWot', 'Timing WOT (°)'],
  ['octane', 'Fuel octane'],
];

export function TuneReaderScreen({ api, link, profile }: Props): React.JSX.Element {
  const [dtcs, setDtcs] = useState<DiagnosticTroubleCode[] | null>(null);
  const [values, setValues] = useState<Record<string, string>>(profile ? defaultsFor(profile) : {});
  const [knock, setKnock] = useState(false);
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (name: string, fn: () => Promise<void>): Promise<void> => {
    setBusy(name);
    setError(null);
    setMessage(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const params = (): TuneParameters | null => {
    if (!profile) return null;
    const n = (k: string): number => Number(values[k]);
    const isBoost = n('boost') > 0;
    return {
      afrTargets: {
        idle: n('afrIdle'),
        cruise: n('afrCruise'),
        ...(isBoost ? { wotBoost: n('afrWot') } : { wotNa: n('afrWot') }),
      },
      boostTargetPsi: isBoost ? n('boost') : undefined,
      timingDeg: { idle: n('tIdle'), cruise: n('tCruise'), wot: n('tWot') },
      octane: n('octane'),
      knockFeedbackAvailable: knock,
    };
  };

  const check = (): Promise<void> =>
    run('check', async () => {
      const p = params();
      if (!p || !profile) throw new Error('Select an engine profile first');
      setValidation(await api.validateTune(profile.id, p));
    });

  const write = (): void => {
    const p = params();
    if (!p || !profile || !link.sessionId) return;
    Alert.alert('Write tune to ECU?', 'A snapshot is taken first so you can roll back. This changes how the engine runs.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Write',
        style: 'destructive',
        onPress: () =>
          void run('write', async () => {
            const res = await api.writeTune(link.sessionId as string, profile.id, p, true, 'mobile app');
            setMessage(`Written. Rollback snapshot: ${res.snapshotId}`);
          }),
      },
    ]);
  };

  const canWrite = link.capabilities.canWriteTune && link.kind === 'backend' && validation?.ok === true;

  return (
    <Screen>
      <Title>Diagnostics & tune</Title>
      <ScrollView contentContainerStyle={{ gap: 12 }}>
        <Card>
          <Text style={styles.heading}>Trouble codes</Text>
          <Button
            label="Read codes"
            variant="ghost"
            loading={busy === 'dtc'}
            onPress={() => run('dtc', async () => setDtcs(await link.readDtcs()))}
          />
          {dtcs && (dtcs.length === 0 ? <Body>No stored trouble codes.</Body> : dtcs.map((d) => <Body key={d.code}>{d.code}</Body>))}
        </Card>

        <Card>
          <Text style={styles.heading}>Stored tune</Text>
          <Button
            label="Read tune from ECU"
            variant="ghost"
            loading={busy === 'tune'}
            disabled={!link.capabilities.canReadTune}
            onPress={() =>
              run('tune', async () => {
                const t = await link.readTune();
                setMessage(`Tune read at ${new Date(t.readAt).toLocaleTimeString()}.`);
              })
            }
          />
          {!link.capabilities.canReadTune && (
            <Body muted>This ECU (standard OBD-II) cannot expose its tune. Aftermarket ECU adapters are needed for that.</Body>
          )}
        </Card>

        <Card>
          <Text style={styles.heading}>Check a proposed tune</Text>
          {!profile && <Body muted>Pick an engine profile on the connection screen to enable safety checks.</Body>}
          {profile &&
            FIELDS.map(([key, label]) => (
              <View key={key} style={styles.field}>
                <Text style={styles.fieldLabel}>{label}</Text>
                <TextInput
                  value={values[key]}
                  onChangeText={(t) => setValues((v) => ({ ...v, [key]: t }))}
                  keyboardType="decimal-pad"
                  style={styles.input}
                />
              </View>
            ))}
          {profile && (
            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Knock feedback available</Text>
              <Switch value={knock} onValueChange={setKnock} />
            </View>
          )}
          <Button label="Run safety check" loading={busy === 'check'} disabled={!profile} onPress={check} />
          {validation && (
            <View style={{ gap: 4 }}>
              <Text style={{ color: validation.ok ? colors.accent : colors.danger, fontWeight: '700' }}>
                {validation.ok ? 'Passed safety checks' : 'Blocked by safety rules'}
              </Text>
              {validation.issues.map((i) => (
                <Text key={i.rule + i.message} style={{ color: i.severity === 'error' ? colors.danger : colors.warn }}>
                  • {i.message}
                </Text>
              ))}
            </View>
          )}
          <Button
            label={link.capabilities.canWriteTune ? 'Write tune (with rollback)' : 'Write unavailable for this ECU'}
            disabled={!canWrite}
            loading={busy === 'write'}
            onPress={write}
          />
        </Card>

        {message && <Text style={{ color: colors.accent }}>{message}</Text>}
        <ErrorText message={error} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { color: colors.text, fontSize: 16, fontWeight: '700' },
  field: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  fieldLabel: { color: colors.text, fontSize: 14, flex: 1 },
  input: {
    color: colors.text,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minWidth: 80,
    textAlign: 'right',
  },
});
