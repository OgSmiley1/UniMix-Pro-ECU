import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Switch, Text, View } from 'react-native';
import type { EngineProfile, SwitchEvaluation, TuneHardware, TunePlan, TuneSwitchDef } from '@unimix/shared-types';
import { POPS_GUIDE, TUNE_SWITCHES, evaluateTunePlan, formatTuneSheet } from '@unimix/ecu-core';
import { Body, Button, Card, Screen, Title, colors } from '../ui';

interface Props {
  profile: EngineProfile | null;
}

const STATUS_STYLE: Record<SwitchEvaluation['status'], { label: string; color: string }> = {
  stock: { label: 'Stock', color: colors.muted },
  'plan-ready': { label: 'Ready to apply', color: colors.accent },
  'needs-hardware': { label: 'Needs tuning hardware', color: colors.warn },
  blocked: { label: 'Blocked', color: colors.danger },
};

const HARDWARE: Array<{ id: TuneHardware | 'none'; label: string }> = [
  { id: 'none', label: 'Stock ECU' },
  { id: 'piggyback', label: 'Piggyback' },
  { id: 'standalone', label: 'Standalone' },
  { id: 'reflash', label: 'Reflash' },
];

function Stepper({ def, value, onChange }: { def: TuneSwitchDef; value: number; onChange: (v: number) => void }): React.JSX.Element {
  const step = def.step ?? 1;
  const atStock = value === def.defaultValue;
  const from = atStock && def.defaultValue === 0 && (def.min ?? 0) > 0 ? def.min ?? 0 : value;
  const clamp = (v: number): number => Math.min(def.max ?? v, Math.max(def.min ?? v, Math.round(v / step) * step));
  return (
    <View style={styles.stepper}>
      <Pressable style={styles.stepBtn} onPress={() => onChange(atStock && (def.min ?? 0) > 0 ? def.min ?? 0 : clamp(value - step))}>
        <Text style={styles.stepText}>−</Text>
      </Pressable>
      <Text style={styles.value}>
        {atStock && def.defaultValue === 0 && (def.min ?? 0) > 0 ? 'Stock' : `${value}${def.unit ?? ''}`}
      </Text>
      <Pressable style={styles.stepBtn} onPress={() => onChange(atStock && (def.min ?? 0) > 0 ? from : clamp(value + step))}>
        <Text style={styles.stepText}>+</Text>
      </Pressable>
      {!atStock && (
        <Pressable onPress={() => onChange(def.defaultValue as number)}>
          <Text style={styles.reset}>Reset</Text>
        </Pressable>
      )}
    </View>
  );
}

/**
 * The switch board. Every switch shows what it does, its risks, and an honest status:
 * the stock engine computer cannot be changed over OBD-II, so on a stock car this builds a
 * checked plan to apply with tuning hardware.
 */
export function SwitchesScreen({ profile }: Props): React.JSX.Element {
  const [values, setValues] = useState<Record<string, boolean | number>>({});
  const [ack, setAck] = useState<string[]>([]);
  const [hardware, setHardware] = useState<TuneHardware | 'none'>('none');
  const [cats, setCats] = useState(true);
  const [track, setTrack] = useState(false);
  const [octane, setOctane] = useState(profile?.fuel.recommendedOctane ?? 95);
  const [openGuide, setOpenGuide] = useState(false);

  const plan: TunePlan = { profileId: profile?.id, setup: { hardware, catalyticConverters: cats, trackOnly: track, fuelOctane: octane }, values, acknowledged: ack };
  const result = useMemo(() => evaluateTunePlan(plan, profile ?? undefined), [values, ack, hardware, cats, track, octane, profile]);
  const evalOf = (id: string): SwitchEvaluation | undefined => result.evaluations.find((e) => e.id === id);
  const set = (id: string, v: boolean | number): void => setValues((s) => ({ ...s, [id]: v }));
  const groups = Array.from(new Set(TUNE_SWITCHES.map((s) => s.group)));
  const visible = TUNE_SWITCHES.filter((d) => !(d.boostedOnly && profile?.aspiration === 'na'));

  return (
    <Screen>
      <Title>Tune switches</Title>
      <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 24 }}>
        <Card>
          <Text style={styles.heading}>{profile ? `${profile.make} ${profile.model} · ${profile.engine}` : 'No engine profile selected'}</Text>
          <Text style={styles.label}>Tuning hardware on this car</Text>
          <View style={styles.segment}>
            {HARDWARE.map((h) => (
              <Pressable key={h.id} onPress={() => setHardware(h.id)} style={[styles.seg, hardware === h.id && styles.segOn]}>
                <Text style={[styles.segText, hardware === h.id && { color: colors.bg }]}>{h.label}</Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.toggleRow}>
            <Text style={styles.rowText}>Catalytic converters fitted</Text>
            <Switch value={cats} onValueChange={setCats} />
          </View>
          <View style={styles.toggleRow}>
            <Text style={styles.rowText}>Track-only car</Text>
            <Switch value={track} onValueChange={setTrack} />
          </View>
          <View style={styles.toggleRow}>
            <Text style={styles.rowText}>Fuel octane</Text>
            <View style={styles.segment}>
              {[91, 95, 98].map((o) => (
                <Pressable key={o} onPress={() => setOctane(o)} style={[styles.seg, octane === o && styles.segOn]}>
                  <Text style={[styles.segText, octane === o && { color: colors.bg }]}>{o}</Text>
                </Pressable>
              ))}
            </View>
          </View>
          <Text style={[styles.summary, { color: result.ok ? colors.text : colors.warn }]}>{result.summary}</Text>
        </Card>

        {groups.map((g) => {
          const defs = visible.filter((d) => d.group === g);
          if (defs.length === 0) return null;
          return (
            <Card key={g}>
              <Text style={styles.group}>{g}</Text>
              {defs.map((def) => {
                const v = values[def.id] ?? def.defaultValue;
                const ev = evalOf(def.id);
                const st = ev ? STATUS_STYLE[ev.status] : STATUS_STYLE.stock;
                if (def.id === 'popsIntensity' && values.popsAndBangs !== true) return null;
                return (
                  <View key={def.id} style={styles.switchBlock}>
                    <View style={styles.toggleRow}>
                      <Text style={[styles.rowText, { flex: 1 }]}>{def.label}</Text>
                      {def.kind === 'toggle' ? <Switch value={v === true} onValueChange={(on) => set(def.id, on)} /> : null}
                    </View>
                    {def.kind === 'number' && <Stepper def={def} value={v as number} onChange={(n) => set(def.id, n)} />}
                    <Text style={styles.desc}>{def.description}</Text>
                    {v !== def.defaultValue && (
                      <>
                        <Text style={[styles.status, { color: st.color }]}>{st.label}</Text>
                        <Text style={styles.desc}>{ev?.reason}</Text>
                        {ev?.warnings.map((w, i) => (
                          <Text key={i} style={styles.warn}>
                            ! {w}
                          </Text>
                        ))}
                        {def.needsAcknowledge && (
                          <View style={styles.toggleRow}>
                            <Text style={[styles.desc, { flex: 1 }]}>I understand the risks: {def.risks.join('; ')}</Text>
                            <Switch value={ack.includes(def.id)} onValueChange={(on) => setAck((a) => (on ? [...a, def.id] : a.filter((x) => x !== def.id)))} />
                          </View>
                        )}
                      </>
                    )}
                    {def.id === 'popsAndBangs' && (
                      <Pressable onPress={() => setOpenGuide(!openGuide)}>
                        <Text style={styles.link}>{openGuide ? 'Hide' : 'Read'} the pops & backfire guide</Text>
                      </Pressable>
                    )}
                    {def.id === 'popsAndBangs' && openGuide && POPS_GUIDE.map((p, i) => <Body key={i} muted>{p}</Body>)}
                  </View>
                );
              })}
            </Card>
          );
        })}

        <Button
          label="Share tune sheet"
          variant="ghost"
          onPress={() => void Share.share({ title: 'UniMix tune plan', message: formatTuneSheet(plan, result, profile ?? undefined) })}
        />
        <Body muted>
          Nothing here is written to the car. On a stock engine computer the switches build a checked plan; with a piggyback, standalone or reflash tool you apply it in that tool's software, then verify with a scan and a drive log.
        </Body>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { color: colors.text, fontSize: 16, fontWeight: '700' },
  group: { color: colors.accent, fontSize: 13, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase' },
  label: { color: colors.muted, fontSize: 12, marginTop: 6 },
  summary: { fontSize: 14, marginTop: 8, lineHeight: 20 },
  segment: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  seg: { borderColor: colors.border, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  segOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  segText: { color: colors.text, fontSize: 13, fontWeight: '600' },
  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 6 },
  rowText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  switchBlock: { borderTopColor: colors.border, borderTopWidth: 1, paddingTop: 10, marginTop: 6, gap: 4 },
  desc: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  status: { fontSize: 12, fontWeight: '800', letterSpacing: 0.5, marginTop: 4 },
  warn: { color: colors.warn, fontSize: 13 },
  link: { color: colors.accent, fontSize: 13, marginTop: 4 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepBtn: { width: 36, height: 36, borderRadius: 18, borderColor: colors.border, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  stepText: { color: colors.text, fontSize: 20, fontWeight: '700' },
  value: { color: colors.text, fontSize: 16, fontWeight: '700', minWidth: 80, textAlign: 'center' },
  reset: { color: colors.muted, fontSize: 13, textDecorationLine: 'underline' },
});
