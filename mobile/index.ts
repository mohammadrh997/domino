import { registerRootComponent } from 'expo';
import { Platform } from 'react-native';

import App from './src/App';

// In the browser copy only, while testing: the drawing library hands the page some phone-only
// touch settings, and the page complains about each one ("Unknown event handler property").
// Taps still work, so leave those complaints out and keep every other one.
if (__DEV__ && Platform.OS === 'web') {
  const error = console.error;
  console.error = (...args: unknown[]) => {
    if (typeof args[0] === 'string' && args[0].startsWith('Unknown event handler property')) return;
    error(...args);
  };
}

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
