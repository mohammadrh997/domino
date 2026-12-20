/** The same colours as the website: walnut, green felt, brass and cream. */
export const C = {
  walnut0: '#1a0f08',
  walnut1: '#2b190d',
  walnut2: '#3f2614',
  walnut3: '#5b391e',
  felt1: '#1d6a4a',
  felt2: '#134d35',
  felt3: '#0b3424',
  brass: '#d8b46a',
  brassHi: '#f1d79a',
  brassLo: '#9c7a3a',
  cream: '#f4ead3',
  creamDim: '#c9b896',
  danger: '#ff7b6b',
  ok: '#8fdc9c',
  tileFace: '#f3ead6',
  tileEdge: '#c3b48f',
  pip: '#1c1f1e',
  back: '#74202f',
};

/** The website's serif (Playfair Display), loaded when the app starts. Use it with fontWeight left alone. */
export const F = {
  serif: 'PlayfairDisplay_700Bold',
  serifItalic: 'PlayfairDisplay_700Bold_Italic',
};

/**
 * The website's wood and felt, painted from its own styles into pictures: drawing a picture costs
 * the phone far less than layering gradients and noise on every frame.
 */
export const TEX = {
  /** The dark walnut tabletop behind everything, with the lamp light and the dark corners. */
  backdrop: require('../assets/textures/backdrop.jpg'),
  /** A varnished walnut board: cards, panels, the top bar, the table's rim. */
  walnut: require('../assets/textures/walnut.jpg'),
  /** Green felt with the star lattice. */
  felt: require('../assets/textures/felt.jpg'),
};
