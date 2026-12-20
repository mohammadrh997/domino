import type { Mode } from '@domino/engine';

export const MODE_INFO: Record<Mode, { title: string; detail: string }> = {
  draw2: { title: '2 players', detail: 'Draw · 8 tiles · first to 100' },
  block4: { title: '4 players', detail: 'Block · partners · first to 150' },
};
