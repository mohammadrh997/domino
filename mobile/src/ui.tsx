import type { ReactNode } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useLite } from './lite';
import { C, F, TEX } from './theme';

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
  const lite = useLite();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [
        styles.btn,
        primary && styles.primary,
        primary && !lite && shadows.primary,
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
  small,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  label: (v: T) => string;
  /** The website's little one, under the practice link. */
  small?: boolean;
}) {
  const lite = useLite();
  return (
    <View style={[styles.seg, small && styles.segSmall]}>
      {options.map((o) => (
        <Pressable key={String(o)} onPress={() => onChange(o)} style={[small ? styles.segItemSmall : styles.segItem, o === value && styles.segOn, o === value && !lite && shadows.segOn]}>
          <Text numberOfLines={1} style={[styles.segText, small && styles.segTextSmall, o === value && styles.segTextOn]}>
            {label(o)}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

/** A walnut board with a brass inlay line, like the website's cards and panels. */
export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const lite = useLite();
  return (
    <View style={[styles.card, !lite && shadows.card, style]}>
      <Texture source={TEX.walnut} />
      <View style={styles.inlay} pointerEvents="none" />
      {children}
    </View>
  );
}

/** A picture filling its parent (less `inset` on each side), behind the rest. */
export function Texture({ source, inset = 0, radius }: { source: number; inset?: number; radius?: number }) {
  // Lite mode: the plain colour underneath shows instead.
  if (useLite()) return null;
  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { top: inset, left: inset, right: inset, bottom: inset, borderRadius: radius, overflow: 'hidden' }]}
    >
      <Image source={source} resizeMode="cover" style={styles.textureImage} />
    </View>
  );
}

/** The walnut tabletop behind a whole screen. */
export function Backdrop({ children }: { children: ReactNode }) {
  return (
    <View style={styles.backdrop}>
      <Texture source={TEX.backdrop} />
      {children}
    </View>
  );
}

export function Tag({ text, dim, small }: { text: string; dim?: boolean; small?: boolean }) {
  return (
    <View style={[styles.tag, dim && styles.tagDim, small && styles.tagSmall]}>
      <Text style={[styles.tagText, dim && { color: C.creamDim }, small && styles.tagTextSmall]}>{text}</Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  btn: {
    borderRadius: 999,
    paddingVertical: 12,
    paddingHorizontal: 20,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 46,
  },
  primary: { backgroundColor: '#d4b26c', borderColor: '#a8873f' },
  small: { paddingVertical: 7, paddingHorizontal: 14, minHeight: 34 },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.75, transform: [{ scale: 0.98 }] },
  btnText: { color: C.cream, fontSize: 16, fontWeight: '600' },
  primaryText: { color: '#2a1a06', fontWeight: '600', fontSize: 17 },
  smallText: { fontSize: 14 },
  link: { color: C.brassHi, fontSize: 15, fontWeight: '600' },
  seg: {
    flexDirection: 'row',
    backgroundColor: 'rgba(0,0,0,0.25)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.2)',
    padding: 3,
  },
  segItem: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: 9 },
  segSmall: { flexShrink: 0 },
  // Its own style, not segItem's: on Android `flex: 1` beats a width and leaves the buttons 0 wide.
  segItemSmall: { width: 66, paddingVertical: 4, alignItems: 'center', borderRadius: 9 },
  segOn: { backgroundColor: C.brass },
  segText: { color: C.creamDim, fontWeight: '600' },
  segTextSmall: { fontSize: 12.5, fontFamily: F.serif, fontWeight: 'normal' },
  segTextOn: { color: '#2a1a06' },
  card: {
    backgroundColor: C.walnut2,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: C.walnut0,
    paddingVertical: 24,
    paddingHorizontal: 20,
    overflow: 'hidden',
  },
  inlay: {
    position: 'absolute',
    top: 7,
    left: 7,
    right: 7,
    bottom: 7,
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.35)',
    borderRadius: 16,
  },
  backdrop: { flex: 1, backgroundColor: '#24140a' },
  textureImage: { width: '100%', height: '100%' },
  /** A small uppercase brass heading over a field, like the website's. */
  label: { color: C.brass, fontSize: 12, textTransform: 'uppercase', letterSpacing: 1.4, marginBottom: 7 },
  /** A text box: a little felt panel set into the wood. */
  input: {
    backgroundColor: C.felt3,
    color: C.cream,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.5)',
    boxShadow: 'inset 0 2px 6px rgba(0,0,0,0.45)',
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 17,
    // In the browser copy, so it sits over the card's wood picture.
    position: 'relative',
  },
  tag: {
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 1,
    backgroundColor: 'rgba(216,180,106,0.25)',
    marginLeft: 4,
  },
  tagDim: { backgroundColor: 'rgba(244,234,211,0.1)' },
  tagSmall: { paddingHorizontal: 4, paddingVertical: 0, marginLeft: 0 },
  tagTextSmall: { fontSize: 8, letterSpacing: 0.5 },
  tagText: { color: C.brassHi, fontSize: 10, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.8 },
});

/** The soft shadows, kept apart so lite mode can leave them out. */
export const shadows = StyleSheet.create({
  primary: { boxShadow: '0 2px 0 #6e5224, 0 3px 8px rgba(0,0,0,0.25)' },
  segOn: { boxShadow: 'inset 0 1px 0 rgba(255,240,200,0.6)' },
  card: { boxShadow: 'inset 0 1px 0 rgba(255,228,180,0.3), inset 0 -2px 3px rgba(0,0,0,0.35), 0 18px 40px rgba(0,0,0,0.6)' },
});
