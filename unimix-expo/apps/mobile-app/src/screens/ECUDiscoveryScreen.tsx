import React, { useState } from 'react';
import { FlatList, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { DiscoveredDevice, TransportKind } from '@unimix/shared-types';
import { ApiService } from '../services/api.service';
import { scanBle, scanClassic } from '../services/ecu-link.service';
import { Body, Button, Card, ErrorText, Screen, Title, colors } from '../ui';

export interface Selection {
  transport: TransportKind;
  device?: DiscoveredDevice;
}

interface Props {
  api: ApiService;
  onApiUrlChange: (url: string) => void;
  onSelect: (selection: Selection) => void;
}

export function ECUDiscoveryScreen({ api, onApiUrlChange, onSelect }: Props): React.JSX.Element {
  const [url, setUrl] = useState(api.baseUrl);
  const [devices, setDevices] = useState<DiscoveredDevice[]>([]);
  const [transport, setTransport] = useState<TransportKind | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scan = async (kind: TransportKind): Promise<void> => {
    setBusy(true);
    setError(null);
    setTransport(kind);
    setDevices([]);
    try {
      const found =
        kind === 'bt-classic' ? await scanClassic() : kind === 'ble' ? await scanBle() : await api.discover(kind);
      setDevices(found);
      if (found.length === 0) {
        setError(
          kind === 'bt-classic'
            ? 'No paired adapters. Pair the OBD adapter in Android Bluetooth settings first (its PIN is usually 1234 or 0000), then scan again.'
            : 'No devices found. Check the adapter is powered (ignition on) and in range.',
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Title>Connect to your ECU</Title>
      <Body muted>
        Bluetooth OBD-II (ELM327) connects straight from your phone: classic Bluetooth on Android, Bluetooth LE on Android and
        iPhone. USB cables and the simulator go through the backend.
      </Body>

      {Platform.OS === 'android' && (
        <Button
          label="Paired Bluetooth adapters (classic)"
          loading={busy && transport === 'bt-classic'}
          onPress={() => scan('bt-classic')}
        />
      )}
      <Button
        label="Scan Bluetooth LE adapters"
        variant={Platform.OS === 'android' ? 'ghost' : 'primary'}
        loading={busy && transport === 'ble'}
        onPress={() => scan('ble')}
      />
      <Button
        label="Find USB / serial cables (backend)"
        variant="ghost"
        loading={busy && transport === 'usb-serial'}
        onPress={() => scan('usb-serial')}
      />
      <Button
        label="Use the built-in simulator"
        variant="ghost"
        onPress={() => onSelect({ transport: 'simulator' })}
      />
      <ErrorText message={error} />

      <FlatList
        data={devices}
        keyExtractor={(d) => d.id}
        contentContainerStyle={{ gap: 8 }}
        renderItem={({ item }) => (
          <Pressable onPress={() => transport && onSelect({ transport, device: item })}>
            <Card>
              <Text style={styles.deviceName}>{item.name}</Text>
              <Text style={styles.deviceMeta}>
                {item.transport}
                {item.rssi !== undefined ? `  ·  ${item.rssi} dBm` : ''}
              </Text>
            </Card>
          </Pressable>
        )}
      />

      <View style={styles.footer}>
        <Text style={styles.label}>Backend URL</Text>
        <TextInput
          value={url}
          onChangeText={setUrl}
          onEndEditing={() => onApiUrlChange(url.trim())}
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
          placeholderTextColor={colors.muted}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  deviceName: { color: colors.text, fontSize: 16, fontWeight: '600' },
  deviceMeta: { color: colors.muted, fontSize: 13 },
  footer: { gap: 4 },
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
