import { requireOptionalNativeModule } from 'expo';

/** Sends voice chat to the loudspeaker (or headphones) on Android. Missing in Expo Go: does nothing there. */
const native = requireOptionalNativeModule<{ start(): void; stop(): void }>('CallAudio');

export const callAudio = {
  start: () => native?.start(),
  stop: () => native?.stop(),
};
