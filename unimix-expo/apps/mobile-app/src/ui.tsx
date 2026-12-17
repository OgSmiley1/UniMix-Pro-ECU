import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, ViewStyle } from 'react-native';

export const colors = {
  bg: '#0B0E14',
  card: '#151A23',
  border: '#232B38',
  text: '#E8ECF2',
  muted: '#8A95A7',
  accent: '#3DDC97',
  warn: '#FFB020',
  danger: '#FF5C5C',
};

export function Screen({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <View style={styles.screen}>{children}</View>;
}

export function Title({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <Text style={styles.title}>{children}</Text>;
}

export function Body({ children, muted }: { children: React.ReactNode; muted?: boolean }): React.JSX.Element {
  return <Text style={[styles.body, muted && { color: colors.muted }]}>{children}</Text>;
}

export function Card({ children, style }: { children: React.ReactNode; style?: ViewStyle }): React.JSX.Element {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Button(props: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  variant?: 'primary' | 'ghost';
}): React.JSX.Element {
  const ghost = props.variant === 'ghost';
  const inactive = props.disabled || props.loading;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={inactive}
      onPress={props.onPress}
      style={[styles.button, ghost ? styles.ghost : styles.primary, inactive && { opacity: 0.45 }]}
    >
      {props.loading ? (
        <ActivityIndicator color={ghost ? colors.text : '#04130C'} />
      ) : (
        <Text style={[styles.buttonText, ghost && { color: colors.text }]}>{props.label}</Text>
      )}
    </Pressable>
  );
}

export function ErrorText({ message }: { message: string | null }): React.JSX.Element | null {
  if (!message) return null;
  return <Text style={styles.error}>{message}</Text>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, padding: 16, gap: 12 },
  title: { color: colors.text, fontSize: 24, fontWeight: '700' },
  body: { color: colors.text, fontSize: 15, lineHeight: 21 },
  card: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    gap: 6,
  },
  button: { borderRadius: 12, paddingVertical: 14, alignItems: 'center', justifyContent: 'center' },
  primary: { backgroundColor: colors.accent },
  ghost: { backgroundColor: 'transparent', borderColor: colors.border, borderWidth: 1 },
  buttonText: { color: '#04130C', fontWeight: '700', fontSize: 16 },
  error: { color: colors.danger, fontSize: 14 },
});
