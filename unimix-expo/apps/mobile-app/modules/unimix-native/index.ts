import { PermissionsAndroid, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

interface UnimixNativeModule {
  getIpAddresses(): Array<{ interface: string; address: string }>;
  startKeepAlive(title: string, text: string): Promise<boolean>;
  stopKeepAlive(): Promise<boolean>;
}

const native = requireOptionalNativeModule<UnimixNativeModule>('UnimixNative');

/** The phone's IPv4 addresses. Hotspot interfaces are usually named ap0, swlan0 or wlan1. */
export function getIpAddresses(): Array<{ interface: string; address: string; likelyHotspot: boolean }> {
  try {
    return (native?.getIpAddresses() ?? []).map((a) => ({
      ...a,
      likelyHotspot: /^(ap|swlan|softap|wlan[1-9])/.test(a.interface) || a.address.endsWith('.1'),
    }));
  } catch {
    return [];
  }
}

/** Keep the app (and its Bluetooth link) running in the background, with a notification. */
export async function startKeepAlive(title: string, text: string): Promise<boolean> {
  if (!native || Platform.OS !== 'android') return false;
  if (Number(Platform.Version) >= 33) {
    await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS' as never).catch(() => undefined);
  }
  try {
    return await native.startKeepAlive(title, text);
  } catch {
    return false;
  }
}

export async function stopKeepAlive(): Promise<void> {
  try {
    await native?.stopKeepAlive();
  } catch {
    /* nothing to stop */
  }
}

export const nativeHelpersAvailable = native !== null;
