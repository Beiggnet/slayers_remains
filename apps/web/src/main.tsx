import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { createGameConnector } from './game/game-connector';
import { createGameSession } from './game/game-session';
import { createSeatStorage } from './game/seat-storage';
import './theme/fonts.css';
import './theme/themes.css';
import './index.css';

const root = document.getElementById('root');
if (!root) throw new Error('Élément #root introuvable');

// Hors de React : StrictMode exécute les effets deux fois et doublerait la connexion.
const session = createGameSession(createGameConnector(), createSeatStorage());
session.resumeTab();

createRoot(root).render(
  <StrictMode>
    <App session={session} />
  </StrictMode>,
);
