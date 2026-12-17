import React, { useMemo, useState } from 'react';
import { Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import type { EngineProfile } from '@unimix/shared-types';
import { ApiService } from './src/services/api.service';
import type { EcuLink } from './src/services/ecu-link.service';
import { ECUConnectionScreen } from './src/screens/ECUConnectionScreen';
import { ECUDiscoveryScreen, Selection } from './src/screens/ECUDiscoveryScreen';
import { CheckScreen } from './src/screens/CheckScreen';
import { PerformanceScreen } from './src/screens/PerformanceScreen';
import { BridgeScreen } from './src/screens/BridgeScreen';
import { LiveDataScreen } from './src/screens/LiveDataScreen';
import { ScanScreen } from './src/screens/ScanScreen';
import { SwitchesScreen } from './src/screens/SwitchesScreen';
import { TuneReaderScreen } from './src/screens/TuneReaderScreen';
import { colors } from './src/ui';

type Tab = 'check' | 'live' | 'perf' | 'scan' | 'switches' | 'tune' | 'bridge';

export default function App(): React.JSX.Element {
  const [apiUrl, setApiUrl] = useState(process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4000');
  const api = useMemo(() => new ApiService(apiUrl), [apiUrl]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [link, setLink] = useState<EcuLink | null>(null);
  const [profile, setProfile] = useState<EngineProfile | null>(null);
  const [tab, setTab] = useState<Tab>('check');

  const disconnect = async (): Promise<void> => {
    await link?.disconnect().catch(() => undefined);
    setLink(null);
    setProfile(null);
    setSelection(null);
  };

  let content: React.JSX.Element;
  if (link) {
    content = (
      <View style={{ flex: 1 }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabs} contentContainerStyle={{ paddingHorizontal: 4 }}>
          <TabButton label="Check" active={tab === 'check'} onPress={() => setTab('check')} />
          <TabButton label="Live" active={tab === 'live'} onPress={() => setTab('live')} />
          <TabButton label="Performance" active={tab === 'perf'} onPress={() => setTab('perf')} />
          <TabButton label="Scan" active={tab === 'scan'} onPress={() => setTab('scan')} />
          <TabButton label="Switches" active={tab === 'switches'} onPress={() => setTab('switches')} />
          <TabButton label="Tune" active={tab === 'tune'} onPress={() => setTab('tune')} />
          <TabButton label="Bridge" active={tab === 'bridge'} onPress={() => setTab('bridge')} />
          <TabButton label="Exit" active={false} onPress={() => void disconnect()} />
        </ScrollView>
        {tab === 'check' && <CheckScreen link={link} />}
        {tab === 'live' && <LiveDataScreen link={link} profile={profile} />}
        {tab === 'perf' && <PerformanceScreen link={link} profile={profile} />}
        {tab === 'scan' && <ScanScreen link={link} />}
        {tab === 'switches' && <SwitchesScreen profile={profile} />}
        {tab === 'bridge' && <BridgeScreen link={link} />}
        {tab === 'tune' && <TuneReaderScreen api={api} link={link} profile={profile} />}
      </View>
    );
  } else if (selection) {
    content = (
      <ECUConnectionScreen
        api={api}
        selection={selection}
        onBack={() => setSelection(null)}
        onConnected={(l, p) => {
          setLink(l);
          setProfile(p);
          setTab('check');
        }}
      />
    );
  } else {
    content = <ECUDiscoveryScreen api={api} onApiUrlChange={setApiUrl} onSelect={setSelection} />;
  }

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      {content}
    </SafeAreaView>
  );
}

function TabButton(props: { label: string; active: boolean; onPress: () => void }): React.JSX.Element {
  return (
    <Pressable onPress={props.onPress} style={[styles.tab, props.active && styles.tabActive]}>
      <Text style={[styles.tabText, props.active && { color: colors.accent }]}>{props.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  tabs: { flexGrow: 0, borderBottomColor: colors.border, borderBottomWidth: 1 },
  tab: { paddingVertical: 12, paddingHorizontal: 14, alignItems: 'center' },
  tabActive: { borderBottomColor: colors.accent, borderBottomWidth: 2 },
  tabText: { color: colors.muted, fontWeight: '600', fontSize: 12 },
});
