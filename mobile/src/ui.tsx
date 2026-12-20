import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { C } from './theme';

export function Btn({
  title,
  onPress,
  primary,
  small,
  disabled,
  style,
  busy,
}: {
  title: string;
  onPress: () => void;
  primary?: boolean;
  small?: boolean;
  disabled?: boolean;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [
        styles.btn,
        primary && styles.primary,
        small && styles.small,
        (disabled || busy) && styles.disabled,
        pressed && styles.pressed,
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={primary ? C.walnut0 : C.cream} size="small" />
      ) : (
        <Text style={[styles.btnText, primary && styles.primaryText, small && styles.smallText]}>{title}</Text>
      )}
    </Pressable>
  );
}

export function LinkBtn({ title, onPress, style }: { title: string; onPress: () => void; style?: StyleProp<ViewStyle> }) {
  return (
    <Pressable onPress={onPress} hitSlop={10} style={style}>
      {({ pressed }) => <Text style={[styles.link, pressed && { opacity: 0.6 }]}>{title}</Text>}
    </Pressable>
  );
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  label: (v: T) => string;
}) {
  return (
    <View style={styles.seg}>
      {options.map((o) => (
        <Pressable key={String(o)} onPress={() => onChange(o)} style={[styles.segItem, o === value && styles.segOn]}>
          <Text style={[styles.segText, o === value && styles.segTextOn]}>{label(o)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Tag({ text, dim }: { text: string; dim?: boolean }) {
  return (
    <View style={[styles.tag, dim && styles.tagDim]}>
      <Text style={[styles.tagText, dim && { color: C.creamDim }]}>{text}</Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  btn: {
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 18,
    backgroundColor: 'rgba(244,234,211,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 46,
  },
  primary: { backgroundColor: C.brass, borderColor: C.brassHi },
  small: { paddingVertical: 7, paddingHorizontal: 12, minHeight: 34, borderRadius: 10 },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.75, transform: [{ scale: 0.98 }] },
  btnText: { color: C.cream, fontSize: 16, fontWeight: '600' },
  primaryText: { color: C.walnut0, fontWeight: '700' },
  smallText: { fontSize: 14 },
  link: { color: C.brassHi, fontSize: 15, fontWeight: '600' },
  seg: {
    flexDirection: 'row',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.4)',
    overflow: 'hidden',
  },
  segItem: { flex: 1, paddingVertical: 9, alignItems: 'center' },
  segOn: { backgroundColor: C.brass },
  segText: { color: C.cream, fontWeight: '600' },
  segTextOn: { color: C.walnut0 },
  card: {
    backgroundColor: 'rgba(43,25,13,0.94)',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.35)',
    padding: 18,
  },
  tag: {
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 1,
    backgroundColor: 'rgba(216,180,106,0.25)',
    marginLeft: 4,
  },
  tagDim: { backgroundColor: 'rgba(244,234,211,0.1)' },
  tagText: { color: C.brassHi, fontSize: 11, fontWeight: '700' },
});
