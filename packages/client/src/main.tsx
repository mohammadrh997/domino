import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { TileDefs } from './board/TileFace';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TileDefs />
    <App />
  </StrictMode>,
);
