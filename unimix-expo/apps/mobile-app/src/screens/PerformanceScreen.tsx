import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Switch, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useKeepAwake } from 'expo-keep-awake';
import type { EngineProfile, TelemetrySample } from '@unimix/shared-types';
import {
  EconomyState,
  RunResult,
  TimerState,
  estimateHp,
  estimateTorqueNm,
  newEconomy,
  newTimer,
  updateEconomy,
  updateTimer,
} from '@unimix/ecu-core';
import { Gauge, Sparkline } from '../components/Gauge';
import { EcuLink } from '../services/ecu-link.service';
import { Card, Screen, Title, colors } from '../ui';

interface Props {
  link: EcuLink;
  profile: EngineProfile | null;
}

const HISTORY = 120; // samples kept for the graphs (~40 s at 3 updates/s)

const RUN_LABEL: Record<RunResult['kind'], string> = {
  '0-60mph': '0–60 mph',
  '0-100': '0–100 km/h',
  '100-200': '100–200 km/h',
  'quarter-mile': '¼ mile',
};

export function PerformanceScreen({ link, profile }: Props): React.JSX.Element {
  useKeepAwake();
  const { width } = useWindowDimensions();
  const graphW = width - 64;
  const [sample, setSample] = useState<TelemetrySample | null>(null);
  const [closedCourse, setClosedCourse] = useState(false);
  const [price, setPrice] = useState('');
  const [tick, setTick] = useState(0);
  const timer = useRef<TimerState>(newTimer());
  const economy = useRef<EconomyState>(newEconomy());
  const hist = useRef<{ rpm: number[]; speed: number[]; afr: number[]; hp: number[] }>({ rpm: [], speed: [], afr: [], hp: [] });
  const peaks = useRef<{ hp: number; nm: number; rpm: number; kph: number }>({ hp: 0, nm: 0, rpm: 0, kph: 0 });
  const runs = useRef<RunResult[]>([]);
  const armed = useRef(false);
  armed.current = closedCourse;

  useEffect(() => {
    const stop = link.subscribeTelemetry(
      (s) => {
        const hp = estimateHp(s.mafGs);
        const nm = estimateTorqueNm(hp, s.rpm);
        const h = hist.current;
        const push = (arr: number[], v: number | undefined): void => {
          if (v === undefined) return;
          arr.push(v);
          if (arr.length > HISTORY) arr.shift();
        };
        push(h.rpm, s.rpm);
        push(h.speed, s.speedKph);
        push(h.afr, s.afr);
        push(h.hp, hp);
        const p = peaks.current;
        if (hp !== undefined) p.hp = Math.max(p.hp, hp);
        if (nm !== undefined) p.nm = Math.max(p.nm, nm);
        if (s.rpm !== undefined) p.rpm = Math.max(p.rpm, s.rpm);
        if (s.speedKph !== undefined) p.kph = Math.max(p.kph, s.speedKph);
        economy.current = updateEconomy(economy.current, s);
        if (armed.current) {
          const before = timer.current.results.length;
          timer.current = updateTimer(timer.current, s);
          if (timer.current.results.length > before) runs.current = [...timer.current.results].reverse().slice(0, 20);
        }
        setSample(s);
        setTick((t) => (t + 1) % 1_000_000);
      },
      () => undefined,
      0,
    );
    return stop;
  }, [link]);

  const hp = estimateHp(sample?.mafGs);
  const nm = estimateTorqueNm(hp, sample?.rpm);
  const t = timer.current;
  const elapsed = t.phase === 'running' && t.t0 !== undefined && sample ? (sample.timestamp - t.t0) / 1000 : undefined;
  const eco = economy.current;
  const litrePrice = Number(price.replace(',', '.'));
  const tripCost = litrePrice > 0 ? eco.fuelL * litrePrice : undefined;
  const ratedHp = profile?.stockPowerHp;
  const maxHpScale = Math.max(100, Math.ceil(((ratedHp ?? 250) * 1.2) / 50) * 50);
  const redline = profile?.redlineRpm ?? 7000;

  const timerText = !closedCourse
    ? 'Turn on "closed course" to arm the timer'
    : t.phase === 'running'
      ? `RUNNING  ${elapsed?.toFixed(2) ?? '0.00'} s  ·  ${Math.round(t.distanceM)} m`
      : t.phase === 'ready'
        ? 'READY: timing starts the moment the car moves'
        : 'Bring the car to a full stop to arm';
  const timerColor = !closedCourse ? colors.muted : t.phase === 'running' ? colors.warn : t.phase === 'ready' ? colors.accent : colors.text;

  const shareRuns = (): void => {
    const lines = runs.current.map((r) => `${RUN_LABEL[r.kind]}: ${r.seconds.toFixed(2)} s ±${r.accuracyS}${r.trapKph ? ` @ ${r.trapKph} km/h` : ''}${r.peakHp ? `, peak ~${r.peakHp} hp` : ''}`);
    void Share.share({ message: [`UniMix performance — ${profile ? `${profile.make} ${profile.model}` : 'my car'}`, ...lines, `Peak (estimated): ${Math.round(peaks.current.hp)} hp, ${Math.round(peaks.current.nm)} Nm`].join('\n') });
  };

  return (
    <Screen>
      <Title>Performance</Title>
      <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 28 }}>
        <Card>
          <View style={styles.gauges}>
            <Gauge value={sample?.speedKph} max={260} label="Speed" unit="km/h" size={Math.min(180, width / 2 - 24)} peak={peaks.current.kph || undefined} />
            <Gauge value={sample?.rpm} max={Math.ceil((redline + 500) / 1000) * 1000} label="RPM" unit="rpm" size={Math.min(180, width / 2 - 24)} warnFrom={redline / (Math.ceil((redline + 500) / 1000) * 1000)} peak={peaks.current.rpm || undefined} />
          </View>
          <View style={styles.gauges}>
            <Gauge value={hp} max={maxHpScale} label="Power (est.)" unit="hp" size={Math.min(150, width / 2 - 30)} peak={peaks.current.hp || undefined} />
            <Gauge value={nm} max={Math.max(200, Math.ceil(((ratedHp ?? 250) * 1.6) / 50) * 50)} label="Torque (est.)" unit="Nm" size={Math.min(150, width / 2 - 30)} peak={peaks.current.nm || undefined} />
          </View>
          <Text style={styles.note}>
            Peak this session: {Math.round(peaks.current.hp)} hp · {Math.round(peaks.current.nm)} Nm (estimated from air flow, about ±15%){ratedHp ? `. Factory rating: ${ratedHp} hp.` : '.'}
          </Text>
        </Card>

        <Card>
          <View style={styles.row}>
            <Text style={styles.group}>Acceleration timer</Text>
            <View style={styles.row}>
              <Text style={styles.small}>Closed course</Text>
              <Switch value={closedCourse} onValueChange={setClosedCourse} />
            </View>
          </View>
          <Text style={[styles.timer, { color: timerColor }]}>{timerText}</Text>
          {runs.current.length === 0 ? (
            <Text style={styles.small}>Records 0–60 mph, 0–100 km/h, 100–200 km/h and the ¼ mile automatically. Use only on a track or drag strip.</Text>
          ) : (
            runs.current.map((r, i) => (
              <View key={`${r.at}-${r.kind}-${i}`} style={styles.runRow}>
                <Text style={styles.runKind}>{RUN_LABEL[r.kind]}</Text>
                <Text style={styles.runTime}>
                  {r.seconds.toFixed(2)} s<Text style={styles.small}>  ±{r.accuracyS}</Text>
                </Text>
                <Text style={styles.small}>{r.trapKph ? `${r.trapKph} km/h` : r.peakHp ? `~${r.peakHp} hp` : ''}</Text>
              </View>
            ))
          )}
          {runs.current.length > 0 && (
            <Pressable onPress={shareRuns} style={styles.btn}>
              <Text style={styles.btnText}>Share results</Text>
            </Pressable>
          )}
        </Card>

        <Card>
          <Text style={styles.group}>Live graphs (last ~40 s)</Text>
          {([
            ['Speed', 'km/h', hist.current.speed, colors.accent, undefined, 0],
            ['RPM', 'rpm', hist.current.rpm, '#6AA8FF', undefined, 0],
            ['Air/fuel ratio', ':1', hist.current.afr, colors.warn, 14.7, 1],
            ['Power (est.)', 'hp', hist.current.hp, '#C38BFF', undefined, 0],
          ] as Array<[string, string, number[], string, number | undefined, number]>).map(([label, unit, data, color, ref, digits]) =>
            data.length > 1 ? (
              <View key={label} style={{ marginTop: 6 }}>
                <View style={styles.row}>
                  <Text style={styles.small}>{label}</Text>
                  <Text style={[styles.small, { color }]}>
                    {data[data.length - 1].toFixed(digits)} {unit}
                  </Text>
                </View>
                <Sparkline data={data} width={graphW} color={color} reference={ref} />
              </View>
            ) : null,
          )}
          {hist.current.speed.length < 2 && <Text style={styles.small}>Waiting for live data…</Text>}
        </Card>

        <Card>
          <Text style={styles.group}>Fuel economy</Text>
          <View style={styles.ecoRow}>
            <View style={styles.ecoCell}>
              <Text style={styles.ecoValue}>{eco.instant ? eco.instant.value.toFixed(1) : '—'}</Text>
              <Text style={styles.small}>{eco.instant?.unit ?? 'L/100km'} now</Text>
            </View>
            <View style={styles.ecoCell}>
              <Text style={styles.ecoValue}>{eco.averageL100 !== undefined ? eco.averageL100.toFixed(1) : '—'}</Text>
              <Text style={styles.small}>L/100km trip</Text>
            </View>
            <View style={styles.ecoCell}>
              <Text style={styles.ecoValue}>{eco.distanceKm.toFixed(1)}</Text>
              <Text style={styles.small}>km · {eco.fuelL.toFixed(2)} L</Text>
            </View>
          </View>
          <View style={[styles.row, { marginTop: 8 }]}>
            <Text style={styles.small}>Fuel price per litre (AED)</Text>
            <TextInput value={price} onChangeText={setPrice} keyboardType="decimal-pad" placeholder="e.g. 2.50" placeholderTextColor={colors.muted} style={styles.input} />
          </View>
          {tripCost !== undefined && <Text style={styles.cost}>This trip: AED {tripCost.toFixed(2)}</Text>}
          <Pressable
            onPress={() => {
              economy.current = newEconomy();
              setTick((x) => x + 1);
            }}
            style={styles.btn}
          >
            <Text style={styles.btnText}>Reset trip</Text>
          </Pressable>
          <Text style={styles.note}>{sample?.fuelRateLph !== undefined ? 'Using the engine computer’s own fuel-rate reading.' : 'Calculated from air flow and air/fuel ratio (estimate).'}</Text>
        </Card>
        <Text style={styles.note}>Read by a passenger or on a closed course only. {tick > 0 ? '' : ''}</Text>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gauges: { flexDirection: 'row', justifyContent: 'space-around' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  group: { color: colors.accent, fontSize: 12, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase' },
  timer: { fontSize: 18, fontWeight: '800', marginVertical: 8, fontVariant: ['tabular-nums'] },
  runRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', borderTopColor: colors.border, borderTopWidth: 1, paddingVertical: 8 },
  runKind: { color: colors.text, fontSize: 15, fontWeight: '600', flex: 1 },
  runTime: { color: colors.text, fontSize: 22, fontWeight: '800', fontVariant: ['tabular-nums'], flex: 1, textAlign: 'center' },
  small: { color: colors.muted, fontSize: 12 },
  note: { color: colors.muted, fontSize: 12, lineHeight: 17, marginTop: 6 },
  ecoRow: { flexDirection: 'row', marginTop: 6 },
  ecoCell: { flex: 1 },
  ecoValue: { color: colors.text, fontSize: 26, fontWeight: '800', fontVariant: ['tabular-nums'] },
  cost: { color: colors.accent, fontSize: 18, fontWeight: '800', marginTop: 6 },
  input: { color: colors.text, borderColor: colors.border, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6, minWidth: 90, textAlign: 'right' },
  btn: { borderColor: colors.border, borderWidth: 1, borderRadius: 12, paddingVertical: 10, alignItems: 'center', marginTop: 8 },
  btnText: { color: colors.text, fontWeight: '700' },
});
