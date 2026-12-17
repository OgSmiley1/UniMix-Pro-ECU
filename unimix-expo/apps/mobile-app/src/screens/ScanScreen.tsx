import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, Share, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import type { Finding, ScanReport } from '@unimix/shared-types';
import { EcuLink } from '../services/ecu-link.service';
import { Body, Button, Card, ErrorText, Screen, Title, colors } from '../ui';

interface Props {
  link: EcuLink;
}

const fmt = (v: number | undefined, digits = 0, unit = ''): string => (v === undefined ? '—' : `${v.toFixed(digits)}${unit}`);

const SEVERITY: Record<Finding['severity'], { label: string; color: string }> = {
  urgent: { label: 'URGENT', color: colors.danger },
  soon: { label: 'FIX SOON', color: colors.warn },
  info: { label: 'GOOD TO KNOW', color: '#6AA8FF' },
  ok: { label: 'OK', color: colors.accent },
};

const STATUS: Record<'ok' | 'attention' | 'urgent', { label: string; color: string }> = {
  ok: { label: 'Healthy', color: colors.accent },
  attention: { label: 'Needs attention', color: colors.warn },
  urgent: { label: 'Urgent', color: colors.danger },
};

const DRIVE: Record<string, string> = { yes: 'Yes', 'with-care': 'Yes, with care', no: 'No — fix first', unknown: 'Unknown' };

function FindingCard({ f }: { f: Finding }): React.JSX.Element {
  const [open, setOpen] = useState(f.severity === 'urgent' || f.severity === 'soon');
  const sev = SEVERITY[f.severity];
  return (
    <Card style={{ borderLeftColor: sev.color, borderLeftWidth: 4 }}>
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button">
        <Text style={[styles.chip, { color: sev.color }]}>{sev.label}</Text>
        <Text style={styles.heading}>{f.title}</Text>
        <Text style={styles.codeText}>{f.detail}</Text>
        {!open && (f.causes?.length || f.actions.length) ? <Text style={styles.more}>Show causes and checks</Text> : null}
      </Pressable>
      {open && (
        <View style={{ gap: 6, marginTop: 4 }}>
          {f.evidence?.length ? <Text style={styles.evidence}>Based on: {f.evidence.join(' · ')}</Text> : null}
          {f.causes?.length ? (
            <View>
              <Text style={styles.sub}>Likely causes (most likely first)</Text>
              {f.causes.map((c, i) => (
                <Text key={i} style={styles.item}>
                  {i + 1}. {c}
                </Text>
              ))}
            </View>
          ) : null}
          {f.actions.length ? (
            <View>
              <Text style={styles.sub}>What to check</Text>
              {f.actions.map((a, i) => (
                <Text key={i} style={styles.item}>
                  • {a}
                </Text>
              ))}
            </View>
          ) : null}
        </View>
      )}
    </Card>
  );
}

export function ScanScreen({ link }: Props): React.JSX.Element {
  // Vehicle details are typed by the user and optional; they are never guessed or hardcoded.
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [year, setYear] = useState('');
  const [deep, setDeep] = useState(false);
  const [report, setReport] = useState<ScanReport | null>(null);
  const [exported, setExported] = useState(false);
  const [endpoint, setEndpoint] = useState(process.env.EXPO_PUBLIC_RELAY_URL ?? '');
  // Held in memory only for the current request. Never persisted.
  const [token, setToken] = useState('');
  const [showRaw, setShowRaw] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  const scan = (): Promise<void> =>
    run('scan', async () => {
      const y = Number(year);
      const r = await link.runScan(
        { make: make.trim() || undefined, model: model.trim() || undefined, year: Number.isInteger(y) && y > 1950 ? y : undefined },
        deep,
      );
      setReport(r);
      setExported(false);
    });

  const share = (kind: 'text' | 'json'): Promise<void> =>
    run(`share-${kind}`, async () => {
      if (!report) return;
      const body = kind === 'text' ? await link.scanText(report.scanId) : await link.scanJson(report.scanId);
      const result = await Share.share({ title: `UniMix scan ${report.timestamp}`, message: body });
      if (result.action === Share.sharedAction) {
        await link.markExported(report.scanId);
        setExported(true);
        setMessage('Report shared. Clearing codes is now unlocked if you need it.');
      }
    });

  const relay = (): Promise<void> =>
    run('relay', async () => {
      if (!report) return;
      const out = await link.relayScan(report.scanId, endpoint.trim(), token);
      setToken(''); // never keep the token around after use
      if (out.ok) {
        setExported(true);
        setMessage(`Relayed (HTTP ${out.status}).`);
      } else {
        setError(`Relay answered HTTP ${out.status}. ${out.body}`);
      }
    });

  const clear = (): void => {
    if (!report) return;
    Alert.alert(
      'Clear trouble codes?',
      'This erases the stored codes and the freeze frame and resets the emissions self-tests. It does not fix anything: if the fault is still there, the codes come back.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear codes',
          style: 'destructive',
          onPress: () =>
            void run('clear', async () => {
              const out = await link.clearDtcs(report.scanId, true);
              setReport(null);
              setExported(false);
              setMessage(
                out.remainingStored.length === 0
                  ? 'Codes cleared. A re-check found no stored codes.'
                  : `Clear was sent, but ${out.remainingStored.map((c) => c.code).join(', ')} is still stored: the fault is still present.`,
              );
            }),
        },
      ],
    );
  };

  const d = report?.diagnosis;
  const live = report?.live;
  const totalCodes = report ? report.storedDtcs.length + report.pendingDtcs.length + (report.ecus ?? []).reduce((a, e) => a + e.storedDtcs.length, 0) : 0;

  return (
    <Screen>
      <Title>Scan & diagnose</Title>
      <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
        <Card>
          <Text style={styles.heading}>Vehicle (optional)</Text>
          <View style={styles.row}>
            <TextInput placeholder="Make" value={make} onChangeText={setMake} style={[styles.input, { flex: 1 }]} placeholderTextColor={colors.muted} />
            <TextInput placeholder="Model" value={model} onChangeText={setModel} style={[styles.input, { flex: 1 }]} placeholderTextColor={colors.muted} />
            <TextInput placeholder="Year" value={year} onChangeText={setYear} keyboardType="number-pad" maxLength={4} style={[styles.input, { width: 70 }]} placeholderTextColor={colors.muted} />
          </View>
          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowText}>Deep scan (all modules)</Text>
              <Text style={styles.label}>ABS, airbag, body, meter… Engine OFF, ignition ON. About a minute. Read-only.</Text>
            </View>
            <Switch value={deep} onValueChange={setDeep} />
          </View>
          <Button label={busy === 'scan' ? 'Scanning…' : report ? 'Scan again' : 'Run scan'} loading={busy === 'scan'} disabled={!link.capabilities.canScan} onPress={scan} />
        </Card>

        <ErrorText message={error} />
        {message && <Body>{message}</Body>}

        {report && d && (
          <>
            <Card style={{ borderColor: STATUS[d.status].color, borderWidth: 2 }}>
              <Text style={[styles.chip, { color: STATUS[d.status].color }]}>{STATUS[d.status].label.toUpperCase()}</Text>
              <Text style={styles.verdict}>{d.headline}</Text>
              <Text style={styles.codeText}>Safe to drive: {DRIVE[d.driveable]}</Text>
              <Text style={styles.sub}>Do this next</Text>
              {d.nextSteps.map((s, i) => (
                <Text key={i} style={styles.item}>
                  {i + 1}. {s}
                </Text>
              ))}
            </Card>

            {d.findings.map((f, i) => (
              <FindingCard key={`${f.title}-${i}`} f={f} />
            ))}

            <Card>
              <Text style={styles.heading}>Computers read</Text>
              <Body muted>
                Engine: {report.storedDtcs.length} stored, {report.pendingDtcs.length} pending · Warning light {report.mil ? (report.mil.on ? 'ON' : 'off') : 'unknown'}
              </Body>
              {(report.ecus ?? [])
                .filter((e) => e.address !== '7E0')
                .map((e) => (
                  <Body key={e.address} muted>
                    {e.name} ({e.address}): {e.storedDtcs.length ? e.storedDtcs.map((x) => x.code).join(', ') : 'no codes'}
                  </Body>
                ))}
              {report.modules?.map((m) => (
                <Body key={m.address} muted>
                  Module {m.address} ({m.protocol ?? 'unknown'}): {m.dtcs.length ? m.dtcs.map((x) => x.code).join(', ') : 'no codes'}
                </Body>
              ))}
              <Body muted>VIN: {report.vin ?? 'not reported'} · Protocol: {report.protocol ?? 'unknown'}</Body>
            </Card>

            <Card>
              <Text style={styles.heading}>Live snapshot</Text>
              <Body muted>
                RPM {fmt(live?.rpm)} · Speed {fmt(live?.speedKph, 0, ' km/h')} · Coolant {fmt(live?.coolantC, 0, ' °C')} · Intake {fmt(live?.intakeAirC, 0, ' °C')}
              </Body>
              <Body muted>
                Load {fmt(live?.engineLoadPct, 0, '%')} · Throttle {fmt(live?.throttlePct, 0, '%')} · MAF {fmt(live?.mafGs, 1, ' g/s')} · Voltage{' '}
                {fmt(live?.batteryV ?? report.batteryVoltage, 1, ' V')}
              </Body>
              <Body muted>
                Fuel trim B1 {fmt(live?.shortFuelTrimPct, 1, '%')} / {fmt(live?.longFuelTrimPct, 1, '%')} · B2 {fmt(live?.shortFuelTrimB2Pct, 1, '%')} /{' '}
                {fmt(live?.longFuelTrimB2Pct, 1, '%')}
              </Body>
            </Card>

            <Card>
              <Pressable onPress={() => setShowRaw(!showRaw)}>
                <Text style={styles.heading}>Technical details {showRaw ? '▲' : '▼'}</Text>
              </Pressable>
              {showRaw && (
                <>
                  {report.notes.map((n, i) => (
                    <Text key={i} style={styles.evidence}>
                      • {n}
                    </Text>
                  ))}
                  <Text style={styles.mono}>Supported data: {report.supportedPids.map((p) => p.toString(16).toUpperCase().padStart(2, '0')).join(' ')}</Text>
                  <Text style={styles.mono}>Mode 03: {report.raw.mode03.join(' | ') || '—'}</Text>
                  <Text style={styles.mono}>Mode 07: {report.raw.mode07.join(' | ') || '—'}</Text>
                  <Text style={styles.mono}>Freeze: {report.raw.freezeFrame.join(' | ') || '—'}</Text>
                </>
              )}
            </Card>

            <Card>
              <Text style={styles.heading}>Share</Text>
              <Button label="Share report for a mechanic (text)" variant="ghost" loading={busy === 'share-text'} onPress={() => share('text')} />
              <Button label="Save raw scan (JSON)" variant="ghost" loading={busy === 'share-json'} onPress={() => share('json')} />
              <Text style={styles.label}>Relay endpoint (http/https)</Text>
              <TextInput value={endpoint} onChangeText={setEndpoint} autoCapitalize="none" autoCorrect={false} placeholder="https://…" style={styles.input} placeholderTextColor={colors.muted} />
              <Text style={styles.label}>Relay token (used once, never stored)</Text>
              <TextInput value={token} onChangeText={setToken} secureTextEntry autoCapitalize="none" autoCorrect={false} style={styles.input} placeholderTextColor={colors.muted} />
              <Button label="Send to relay" variant="ghost" loading={busy === 'relay'} disabled={!endpoint.trim()} onPress={relay} />
            </Card>

            <Card>
              <Text style={styles.heading}>Clear trouble codes</Text>
              <Body muted>
                {exported ? 'Report saved, so clearing is unlocked. A confirmation is still required.' : 'Locked until you share or relay this report: clearing erases the evidence.'}
              </Body>
              <Button label="Clear codes…" variant="ghost" loading={busy === 'clear'} disabled={!exported || totalCodes === 0} onPress={clear} />
            </Card>
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { color: colors.text, fontSize: 16, fontWeight: '700', marginBottom: 2 },
  verdict: { color: colors.text, fontSize: 18, fontWeight: '700', lineHeight: 24 },
  chip: { fontSize: 11, fontWeight: '800', letterSpacing: 1 },
  sub: { color: colors.muted, fontSize: 12, fontWeight: '700', marginTop: 6, textTransform: 'uppercase', letterSpacing: 0.5 },
  item: { color: colors.text, fontSize: 14, lineHeight: 20 },
  more: { color: colors.accent, fontSize: 13, marginTop: 4 },
  evidence: { color: colors.muted, fontSize: 12 },
  mono: { color: colors.muted, fontSize: 11, fontFamily: 'monospace' },
  row: { flexDirection: 'row', gap: 8 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  codeText: { color: colors.text, fontSize: 14, lineHeight: 20 },
  label: { color: colors.muted, fontSize: 12 },
  input: {
    color: colors.text,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
});
