import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { C } from './theme';
import { Btn, Card } from './ui';

/**
 * "Leave this game?" and friends, drawn by the app itself rather than the phone's pop-up: it looks
 * like the rest of the game and works the same everywhere.
 */
export interface Choice {
  text: string;
  onPress: () => void;
  /** The main answer (gold). */
  primary?: boolean;
}

interface Ask {
  title: string;
  message?: string;
  choices: Choice[];
  /** The button that just closes it. */
  cancel?: string;
}

let show: ((a: Ask | null) => void) | null = null;

export function confirm(a: Ask): void {
  show?.(a);
}

/** Put once at the top of the app: it shows whatever `confirm` asks. */
export function ConfirmHost() {
  const [ask, setAsk] = useState<Ask | null>(null);
  useEffect(() => {
    show = setAsk;
    return () => {
      show = null;
    };
  }, []);
  const close = () => setAsk(null);
  return (
    <Modal visible={!!ask} transparent animationType="fade" onRequestClose={close}>
      <Pressable style={styles.backdrop} onPress={close}>
        {ask && (
          <Pressable onPress={() => {}}>
            <Card>
              <Text style={styles.title}>{ask.title}</Text>
              {ask.message ? <Text style={styles.message}>{ask.message}</Text> : null}
              <View style={styles.buttons}>
                <Btn small title={ask.cancel ?? 'Cancel'} onPress={close} />
                {ask.choices.map((c) => (
                  <Btn
                    key={c.text}
                    small
                    primary={c.primary}
                    title={c.text}
                    onPress={() => {
                      close();
                      c.onPress();
                    }}
                  />
                ))}
              </View>
            </Card>
          </Pressable>
        )}
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 22 },
  title: { color: C.cream, fontSize: 18, fontWeight: '800' },
  message: { color: C.creamDim, fontSize: 14, marginTop: 6 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 10, marginTop: 16 },
});
