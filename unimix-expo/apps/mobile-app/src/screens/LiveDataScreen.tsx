import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useKeepAwake } from 'expo-keep-awake';
import type { EngineProfile, TelemetrySample } from '@unimix/shared-types';
import { EcuLink } from '../services/ecu-link.service';
import { Card, Screen, Title, colors } from '../ui';

interface Props {
  link: EcuLink;
  profile: EngineProfile | null;
}

interface Alert {
  level: 'warn' | 'danger';
  text: string;
}

type Key = keyof TelemetrySample;
interface Field {
  key: Key;
  label: string;
  unit: string;
  digits: number;
}

/** Every live value the app can show, grouped. Only values the car actually reports appear. */
const GROUPS: Array<{ title: string; fields: Field[] }> = [
  {
    title: 'Engine',
    fields: [
      { key: 'engineLoadPct', label: 'Load', unit: '%', digits: 0 },
      { key: 'absLoadPct', label: 'Absolute load', unit: '%', digits: 0 },
      { key: 'timingAdvanceDeg', label: 'Ignition timing', unit: '°', digits: 1 },
      { key: 'mafGs', label: 'Air flow (MAF)', unit: 'g/s', digits: 1 },
      { key: 'mapKpa', label: 'Manifold pressure', unit: 'kPa', digits: 0 },
      { key: 'boostPsi', label: 'Boost', unit: 'psi', digits: 1 },
      { key: 'fuelRateLph', label: 'Fuel rate', unit: 'L/h', digits: 1 },
      { key: 'runTimeSec', label: 'Run time', unit: 's', digits: 0 },
    ],
  },
  {
    title: 'Throttle & pedal',
    fields: [
      { key: 'throttlePct', label: 'Throttle', unit: '%', digits: 0 },
      { key: 'relThrottlePct', label: 'Relative throttle', unit: '%', digits: 0 },
      { key: 'commandedThrottlePct', label: 'Commanded throttle', unit: '%', digits: 0 },
      { key: 'pedalPct', label: 'Pedal', unit: '%', digits: 0 },
    ],
  },
  {
    title: 'Fuel mixture',
    fields: [
      { key: 'shortFuelTrimPct', label: 'Short trim B1', unit: '%', digits: 1 },
      { key: 'longFuelTrimPct', label: 'Long trim B1', unit: '%', digits: 1 },
      { key: 'shortFuelTrimB2Pct', label: 'Short trim B2', unit: '%', digits: 1 },
      { key: 'longFuelTrimB2Pct', label: 'Long trim B2', unit: '%', digits: 1 },
      { key: 'o2B1S2V', label: 'O2 after cat B1', unit: 'V', digits: 2 },
      { key: 'o2B2S2V', label: 'O2 after cat B2', unit: 'V', digits: 2 },
      { key: 'fuelLevelPct', label: 'Fuel level', unit: '%', digits: 0 },
    ],
  },
  {
    title: 'Temperatures',
    fields: [
      { key: 'coolantC', label: 'Coolant', unit: '°C', digits: 0 },
      { key: 'oilTempC', label: 'Oil', unit: '°C', digits: 0 },
      { key: 'intakeAirC', label: 'Intake air', unit: '°C', digits: 0 },
      { key: 'ambientC', label: 'Outside', unit: '°C', digits: 0 },
      { key: 'catTempB1C', label: 'Catalyst B1', unit: '°C', digits: 0 },
      { key: 'catTempB2C', label: 'Catalyst B2', unit: '°C', digits: 0 },
    ],
  },
  {
    title: 'Electrical',
    fields: [{ key: 'batteryV', label: 'Voltage', unit: 'V', digits: 1 }],
  },
];

const CSV_KEYS: Key[] = ['rpm', 'speedKph', 'afr', 'afrB2', 'commandedAfr', ...GROUPS.flatMap((g) => g.fields.map((f) => f.key))];

/** Live checks against the selected engine profile. Display-only: never touches the ECU. */
function evaluate(sample: TelemetrySample, profile: EngineProfile | null): Alert[] {
  const alerts: Alert[] = [];
  if (sample.coolantC !== undefined && sample.coolantC > 108) {
    alerts.push({ level: 'danger', text: `Coolant ${Math.round(sample.coolantC)} °C: overheating` });
  }
  if (sample.batteryV !== undefined && (sample.rpm ?? 0) > 400 && sample.batteryV < 13.0) {
    alerts.push({ level: 'warn', text: `Charging voltage low (${sample.batteryV.toFixed(1)} V)` });
  }
  if (!profile) return alerts;
  if (sample.rpm !== undefined && sample.rpm > profile.redlineRpm) {
    alerts.push({ level: 'danger', text: `RPM ${Math.round(sample.rpm)} is over redline (${profile.redlineRpm})` });
  }
  if (profile.boostPsi && sample.boostPsi !== undefined) {
    if (sample.boostPsi > profile.boostPsi.absoluteMax) {
      alerts.push({ level: 'danger', text: `Boost ${sample.boostPsi} psi exceeds absolute max ${profile.boostPsi.absoluteMax}` });
    } else if (sample.boostPsi > profile.boostPsi.stockSafe.max) {
      alerts.push({ level: 'warn', text: `Boost ${sample.boostPsi} psi is above stock-safe ${profile.boostPsi.stockSafe.max}` });
    }
  }
  if (sample.afr !== undefined && (sample.throttlePct ?? 0) > 80 && sample.afr > 13.8) {
    alerts.push({ level: 'warn', text: `AFR ${sample.afr.toFixed(1)} at full throttle: leaner than usual for power` });
  }
  return alerts;
}

const fmt = (v: number | undefined, digits = 0): string => (v === undefined ? '—' : v.toFixed(digits));

function afrColor(afr: number | undefined): string {
  if (afr === undefined) return colors.muted;
  if (afr < 12.2 || afr > 16.5) return colors.warn;
  return colors.accent;
}

function afrWord(afr: number | undefined): string {
  if (afr === undefined) return '';
  if (afr > 17) return 'fuel cut';
  if (afr > 15.2) return 'lean';
  if (afr < 13.8) return 'rich';
  return 'balanced';
}

export function LiveDataScreen({ link, profile }: Props): React.JSX.Element {
  useKeepAwake();
  const [sample, setSample] = useState<TelemetrySample | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rate, setRate] = useState(0);
  const [recording, setRecording] = useState(false);
  const [, force] = useState(0);
  const stamps = useRef<number[]>([]);
  const minMax = useRef<Record<string, { min: number; max: number }>>({});
  const log = useRef<TelemetrySample[]>([]);
  const recordingRef = useRef(false);

  useEffect(() => {
    const stop = link.subscribeTelemetry(
      (s) => {
        const now = Date.now();
        stamps.current = [...stamps.current.filter((t) => now - t < 3000), now];
        setRate(stamps.current.length / 3);
        for (const [k, v] of Object.entries(s)) {
          if (typeof v !== 'number' || k === 'timestamp' || k === 'cycleMs') continue;
          const m = minMax.current[k];
          minMax.current[k] = m ? { min: Math.min(m.min, v), max: Math.max(m.max, v) } : { min: v, max: v };
        }
        if (recordingRef.current && log.current.length < 20000) log.current.push(s);
        setSample(s);
        setError(null);
      },
      (m) => setError(m),
      0,
    );
    return stop;
  }, [link]);

  const alerts = useMemo(() => (sample ? evaluate(sample, profile) : []), [sample, profile]);
  const fresh = sample ? Date.now() - sample.timestamp < 3000 : false;
  const redline = profile?.redlineRpm ?? 7000;
  const rpmFrac = Math.min(1, (sample?.rpm ?? 0) / redline);
  const naEngine = profile?.aspiration === 'na' || sample?.mapKpa === undefined;

  const toggleRecord = async (): Promise<void> => {
    if (!recordingRef.current) {
      log.current = [];
      recordingRef.current = true;
      setRecording(true);
      return;
    }
    recordingRef.current = false;
    setRecording(false);
    const rows = log.current;
    if (rows.length === 0) return;
    const t0 = rows[0].timestamp;
    const csv = [
      ['t_s', ...CSV_KEYS].join(','),
      ...rows.map((r) => [((r.timestamp - t0) / 1000).toFixed(2), ...CSV_KEYS.map((k) => (typeof r[k] === 'number' ? (r[k] as number).toFixed(2) : ''))].join(',')),
    ].join('\n');
    await Share.share({ title: `UniMix drive log (${rows.length} samples)`, message: csv });
  };

  return (
    <Screen>
      <View style={styles.headerRow}>
        <Title>Live data</Title>
        <View style={[styles.pill, { borderColor: fresh ? colors.accent : colors.warn }]}>
          <View style={[styles.dot, { backgroundColor: fresh ? colors.accent : colors.warn }]} />
          <Text style={[styles.pillText, { color: fresh ? colors.accent : colors.warn }]}>{fresh ? `LIVE ${rate.toFixed(1)}/s` : 'WAITING'}</Text>
        </View>
      </View>
      <Text style={styles.sub}>
        {link.label} · {profile ? `${profile.make} ${profile.engine}` : 'no engine profile'} · {link.pollingMode()}
      </Text>
      {alerts.map((a) => (
        <View key={a.text} style={[styles.alert, a.level === 'danger' ? styles.danger : styles.warn]}>
          <Text style={styles.alertText}>{a.text}</Text>
        </View>
      ))}
      {error && <Text style={{ color: colors.danger }}>{error}</Text>}

      <ScrollView contentContainerStyle={{ gap: 10, paddingBottom: 24 }}>
        <Card>
          <View style={styles.heroRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.heroLabel}>RPM</Text>
              <Text style={styles.heroValue}>{fmt(sample?.rpm)}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={styles.heroLabel}>km/h</Text>
              <Text style={styles.heroValue}>{fmt(sample?.speedKph)}</Text>
            </View>
          </View>
          <View style={styles.bar}>
            <View style={[styles.barFill, { width: `${rpmFrac * 100}%`, backgroundColor: rpmFrac > 0.9 ? colors.danger : rpmFrac > 0.75 ? colors.warn : colors.accent }]} />
          </View>
          <Text style={styles.barText}>Redline {redline} rpm{profile ? '' : ' (default, pick your engine on connect)'}</Text>
        </Card>

        <Card>
          <Text style={styles.group}>Air / fuel ratio</Text>
          <View style={styles.heroRow}>
            {(['afr', 'afrB2'] as const).map((k, i) => (
              <View key={k} style={{ flex: 1 }}>
                <Text style={styles.heroLabel}>Bank {i + 1}</Text>
                <Text style={[styles.afr, { color: afrColor(sample?.[k]) }]}>{fmt(sample?.[k], 1)}</Text>
                <Text style={styles.small}>{afrWord(sample?.[k])}</Text>
              </View>
            ))}
            {sample?.commandedAfr !== undefined && (
              <View style={{ flex: 1 }}>
                <Text style={styles.heroLabel}>Target</Text>
                <Text style={[styles.afr, { color: colors.text }]}>{fmt(sample.commandedAfr, 1)}</Text>
                <Text style={styles.small}>ECU aim</Text>
              </View>
            )}
          </View>
          <Text style={styles.small}>14.7 = balanced. Above 17 when you lift off is normal fuel cut. Rich (12-13) under full throttle is normal.</Text>
        </Card>

        {GROUPS.map((g) => {
          const fields = g.fields.filter((f) => sample?.[f.key] !== undefined && !(f.key === 'boostPsi' && naEngine));
          if (fields.length === 0) return null;
          return (
            <Card key={g.title}>
              <Text style={styles.group}>{g.title}</Text>
              <View style={styles.grid}>
                {fields.map((f) => {
                  const mm = minMax.current[f.key as string];
                  return (
                    <View key={f.key as string} style={styles.tile}>
                      <Text style={styles.tileLabel}>{f.label}</Text>
                      <Text style={styles.tileValue}>
                        {fmt(sample?.[f.key] as number | undefined, f.digits)}
                        <Text style={styles.tileUnit}> {f.unit}</Text>
                      </Text>
                      {mm && (
                        <Text style={styles.minmax}>
                          {mm.min.toFixed(f.digits)} – {mm.max.toFixed(f.digits)}
                        </Text>
                      )}
                    </View>
                  );
                })}
              </View>
            </Card>
          );
        })}

        <View style={styles.actions}>
          <Pressable onPress={() => void toggleRecord()} style={[styles.action, recording && { backgroundColor: colors.danger, borderColor: colors.danger }]}>
            <Text style={[styles.actionText, recording && { color: '#fff' }]}>{recording ? `Stop & share log (${log.current.length})` : 'Record drive log'}</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              minMax.current = {};
              force((x) => x + 1);
            }}
            style={styles.action}
          >
            <Text style={styles.actionText}>Reset min/max</Text>
          </Pressable>
        </View>
        <Text style={styles.small}>
          {sample?.cycleMs !== undefined ? `Adapter cycle ${sample.cycleMs} ms. ` : ''}Use a passenger or a parked car: never read the screen while driving.
        </Text>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  pillText: { fontSize: 12, fontWeight: '800', letterSpacing: 0.5 },
  sub: { color: colors.muted, fontSize: 12 },
  heroRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  heroLabel: { color: colors.muted, fontSize: 12, fontWeight: '700', letterSpacing: 0.5 },
  heroValue: { color: colors.text, fontSize: 48, fontWeight: '800', fontVariant: ['tabular-nums'] },
  afr: { fontSize: 34, fontWeight: '800', fontVariant: ['tabular-nums'] },
  bar: { height: 10, borderRadius: 5, backgroundColor: colors.border, overflow: 'hidden', marginTop: 6 },
  barFill: { height: 10, borderRadius: 5 },
  barText: { color: colors.muted, fontSize: 11, marginTop: 4 },
  group: { color: colors.accent, fontSize: 12, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase', marginBottom: 6 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 },
  tile: { width: '50%', paddingRight: 8 },
  tileLabel: { color: colors.muted, fontSize: 12 },
  tileValue: { color: colors.text, fontSize: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
  tileUnit: { color: colors.muted, fontSize: 13, fontWeight: '400' },
  minmax: { color: colors.muted, fontSize: 11, fontVariant: ['tabular-nums'] },
  small: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  actions: { flexDirection: 'row', gap: 8 },
  action: { flex: 1, borderColor: colors.border, borderWidth: 1, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  actionText: { color: colors.text, fontWeight: '700', fontSize: 14 },
  alert: { borderRadius: 10, padding: 10 },
  warn: { backgroundColor: colors.warn },
  danger: { backgroundColor: colors.danger },
  alertText: { color: '#1A1100', fontWeight: '700' },
});
