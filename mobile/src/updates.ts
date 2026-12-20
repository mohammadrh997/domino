import * as Updates from 'expo-updates';

/**
 * Fixes reach the app without a reinstall (published with `npx eas-cli update`). The app checks
 * when it opens; a new one downloads in the background. If you're still on the main menu by then it
 * restarts into it straight away, otherwise it's used the next time the app opens.
 */
export async function getUpdate(canRestart: () => boolean): Promise<void> {
  if (__DEV__ || !Updates.isEnabled) return;
  try {
    const check = await Updates.checkForUpdateAsync();
    if (!check.isAvailable) return;
    const got = await Updates.fetchUpdateAsync();
    if (got.isNew && canRestart()) await Updates.reloadAsync();
  } catch {
    /* no connection, or the update server is down: try again next time */
  }
}
