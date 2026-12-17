import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import type { HealthCheckResult, FixWho } from '@unimix/ecu-core';
import { formatReportText } from '@unimix/ecu-core';
import { EcuLink } from '../services/ecu-link.service';
import { Card, Screen, colors } from '../ui';

interface Props {
  link: EcuLink;
}

const VERDICT_COLOR = { 'running-well': colors.accent, 'needs-attention': colors.warn, 'needs-fixing': colors.danger } as const;
const VERDICT_TITLE = { 'running-well': 'Running well', 'needs-attention': 'Needs attention', 'needs-fixing': 'Needs fixing' } as const;
const WHO: Record<FixWho, { label: string; color: string }> = {
  app: { label: 'APP', color: colors.accent },
  you: { label: 'YOU', color: '#6AA8FF' },
  mechanic: { label: 'MECHANIC', color: colors.warn },
};

function ScoreRing({ score, color, size = 150 }: { score: number; color: string; size?: number }): React.JSX.Element {
  const r = size / 2 - 10;
  const c = 2 * Math.PI * r;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.border} strokeWidth={12} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color}
          strokeWidth={12}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${(c * score) / 100} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <Text style={[styles.score, { color }]}>{score}</Text>
      <Text style={styles.scoreSub}>/ 100</Text>
    </View>
  );
}

/**
 * Home screen: one tap reads the whole car, runs an idle test and answers "is my car OK?".
 * The Fix Assistant then says who fixes each issue and runs the parts the app can do.
 */
export function CheckScreen({ link }: Props): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ m: string; f: number } | null>(null);
  const [result, setResult] = useState<HealthCheckResult | null>(null);
  const [previous, setPrevious] = useState<HealthCheckResult | null>(null);
  const [saved, setSaved] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const check = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setMessage(null);
    setProgress({ m: 'Connecting to the engine computer', f: 0 });
    try {
      const r = await link.healthCheck((m, f) => setProgress({ m, f }));
      if (result) setPrevious(result);
      setResult(r);
      setSaved(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const save = async (): Promise<void> => {
    if (!result) return;
    const res = await Share.share({ title: 'UniMix health check', message: formatReportText(result.report) });
    if (res.action === Share.sharedAction) {
      await link.markExported(result.report.scanId);
      setSaved(true);
    }
  };

  const runAppFix = (action: 'clear-codes' | 'reset-learning'): void => {
    if (!result) return;
    const what = action === 'clear-codes' ? 'clear the trouble codes' : 'reset the learned fuel and idle values';
    Alert.alert(
      action === 'clear-codes' ? 'Clear codes?' : 'Reset learned values?',
      `This will ${what} in the engine computer (OBD Mode 04, which does both). Only do it AFTER the repair or cleaning: it does not fix parts. The emissions self-tests restart, so don't do it right before an inspection. Then drive normally for 20-30 minutes and tap Re-check.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Do it',
          style: 'destructive',
          onPress: () =>
            void (async () => {
              try {
                const out = await link.clearDtcs(result.report.scanId, true);
                setMessage(
                  out.remainingStored.length
                    ? `Done, but ${out.remainingStored.map((c) => c.code).join(', ')} came straight back: the fault is still present.`
                    : 'Done. The engine computer is re-learning. Drive normally 20-30 minutes, then Re-check.',
                );
                setSaved(false);
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              }
            })(),
        },
      ],
    );
  };

  const color = result ? VERDICT_COLOR[result.verdict] : colors.accent;
  const delta = result && previous ? result.score.score - previous.score.score : undefined;

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 28, paddingTop: 6 }}>
        <View style={styles.hero}>
          {result ? (
            <ScoreRing score={result.score.score} color={color} />
          ) : (
            <Pressable onPress={() => void check()} disabled={busy} style={[styles.bigBtn, busy && { opacity: 0.6 }]} accessibilityRole="button">
              <Text style={styles.bigBtnText}>{busy ? 'Checking…' : 'Check\nmy car'}</Text>
            </Pressable>
          )}
          {result && (
            <>
              <Text style={[styles.verdict, { color }]}>{VERDICT_TITLE[result.verdict]}</Text>
              <Text style={styles.verdictText}>{result.verdictText}</Text>
              {delta !== undefined && (
                <Text style={[styles.delta, { color: delta >= 0 ? colors.accent : colors.danger }]}>
                  {delta >= 0 ? '▲' : '▼'} {Math.abs(delta)} points since the last check
                </Text>
              )}
            </>
          )}
          {progress && (
            <View style={{ width: '100%', marginTop: 12 }}>
              <View style={styles.bar}>
                <View style={[styles.barFill, { width: `${Math.round(progress.f * 100)}%` }]} />
              </View>
              <Text style={styles.small}>{progress.m}</Text>
            </View>
          )}
          {!result && !busy && <Text style={styles.small}>Park with the engine running. Takes about a minute: full scan, then a 20-second idle test.</Text>}
          {error && <Text style={{ color: colors.danger, marginTop: 8 }}>{error}</Text>}
        </View>

        {result && (
          <>
            {message && (
              <Card>
                <Text style={styles.body}>{message}</Text>
              </Card>
            )}
            {result.idle && (
              <Card>
                <Text style={styles.group}>Idle test</Text>
                <Text style={styles.body}>
                  {result.idle.samples} readings in {result.idle.seconds} s · idle {Math.round(result.idle.rpmMean ?? 0)} ±{Math.round(result.idle.rpmStd ?? 0)} rpm
                  {result.idle.afrMean !== undefined ? ` · mixture ${result.idle.afrMean.toFixed(2)}:1` : ''}
                  {result.idle.voltageMean !== undefined ? ` · ${result.idle.voltageMean.toFixed(1)} V` : ''}
                </Text>
              </Card>
            )}

            <Text style={styles.section}>{result.fixes.length ? 'Fix assistant' : 'Nothing to fix'}</Text>
            {result.fixes.map((f, i) => (
              <Card key={`${f.title}-${i}`} style={{ borderLeftWidth: 4, borderLeftColor: f.severity === 'urgent' ? colors.danger : f.severity === 'soon' ? colors.warn : '#6AA8FF' }}>
                <Text style={styles.fixTitle}>
                  {i + 1}. {f.title}
                </Text>
                {f.steps.map((s, k) => (
                  <View key={k} style={styles.step}>
                    <Text style={[styles.who, { color: WHO[s.who].color, borderColor: WHO[s.who].color }]}>{WHO[s.who].label}</Text>
                    <Text style={styles.stepText}>{s.text}</Text>
                  </View>
                ))}
                {f.appAction && (
                  <Pressable
                    onPress={() => (saved ? runAppFix(f.appAction as 'clear-codes' | 'reset-learning') : void save())}
                    style={[styles.fixBtn, { borderColor: saved ? colors.accent : colors.border }]}
                  >
                    <Text style={[styles.fixBtnText, { color: saved ? colors.accent : colors.text }]}>
                      {saved ? (f.appAction === 'clear-codes' ? 'Clear codes (after repair)' : 'Reset learned values (after repair)') : 'Save the report first to unlock'}
                    </Text>
                  </Pressable>
                )}
              </Card>
            ))}

            <Card>
              <Text style={styles.group}>Everything checked</Text>
              {result.report.diagnosis?.findings.map((f, i) => (
                <Text key={i} style={styles.body}>
                  <Text style={{ color: f.severity === 'ok' ? colors.accent : f.severity === 'info' ? colors.muted : f.severity === 'soon' ? colors.warn : colors.danger }}>● </Text>
                  {f.title}
                </Text>
              ))}
              <Text style={styles.small}>Full details, codes and raw data are on the Scan tab.</Text>
            </Card>

            <View style={styles.row}>
              <Pressable onPress={() => void check()} disabled={busy} style={styles.action}>
                <Text style={styles.actionText}>{busy ? 'Checking…' : 'Re-check'}</Text>
              </Pressable>
              <Pressable onPress={() => void save()} style={styles.action}>
                <Text style={styles.actionText}>{saved ? 'Report saved ✓' : 'Save / share report'}</Text>
              </Pressable>
            </View>
            <Text style={styles.small}>
              The app can clear codes and reset learned values through OBD. It cannot replace parts: steps marked YOU or MECHANIC need hands. Re-check after each fix to see the score move.
            </Text>
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: 6, paddingVertical: 10 },
  bigBtn: {
    width: 190,
    height: 190,
    borderRadius: 95,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.accent,
    shadowOpacity: 0.5,
    shadowRadius: 24,
    elevation: 12,
  },
  bigBtnText: { color: colors.bg, fontSize: 28, fontWeight: '900', textAlign: 'center', lineHeight: 32 },
  score: { fontSize: 46, fontWeight: '900', fontVariant: ['tabular-nums'] },
  scoreSub: { color: colors.muted, fontSize: 12, marginTop: -4 },
  verdict: { fontSize: 24, fontWeight: '900', marginTop: 8 },
  verdictText: { color: colors.text, fontSize: 15, textAlign: 'center' },
  delta: { fontSize: 14, fontWeight: '800' },
  bar: { height: 8, borderRadius: 4, backgroundColor: colors.border, overflow: 'hidden' },
  barFill: { height: 8, backgroundColor: colors.accent },
  section: { color: colors.text, fontSize: 18, fontWeight: '800', marginTop: 4 },
  group: { color: colors.accent, fontSize: 12, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase', marginBottom: 4 },
  fixTitle: { color: colors.text, fontSize: 16, fontWeight: '800', marginBottom: 4 },
  step: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', marginTop: 6 },
  who: { fontSize: 10, fontWeight: '900', letterSpacing: 0.5, borderWidth: 1, borderRadius: 6, paddingHorizontal: 5, paddingVertical: 2, overflow: 'hidden', minWidth: 70, textAlign: 'center' },
  stepText: { color: colors.text, fontSize: 14, lineHeight: 20, flex: 1 },
  fixBtn: { borderWidth: 1, borderRadius: 12, paddingVertical: 10, alignItems: 'center', marginTop: 10 },
  fixBtnText: { fontWeight: '800' },
  body: { color: colors.text, fontSize: 14, lineHeight: 21 },
  small: { color: colors.muted, fontSize: 12, lineHeight: 17, textAlign: 'center' },
  row: { flexDirection: 'row', gap: 8 },
  action: { flex: 1, borderColor: colors.border, borderWidth: 1, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  actionText: { color: colors.text, fontWeight: '800' },
});
