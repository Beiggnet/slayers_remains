import { type MouseEvent, useRef, useState, useSyncExternalStore } from 'react';
import { ConnectingScreen } from './game/ConnectingScreen';
import type { GameSession, Intent, SessionState } from './game/game-session';
import { HomeScreen } from './game/HomeScreen';
import { LeaveButton } from './game/LeaveButton';
import { readNickname } from './game/nickname-storage';
import { ScreenTitle } from './game/ScreenTitle';
import { StartedScreen } from './game/StartedScreen';
import { WaitingScreen } from './game/WaitingScreen';
import { StatusPanel } from './StatusPanel';

/** Durée d'un double clic, réglage habituel de Windows. */
const DOUBLE_CLICK_MS = 500;

/** Affiche l'écran qui correspond à l'état de la session. */
export function App({ session }: { session: GameSession }) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const [nicknameText, setNicknameText] = useState(readNickname);
  const [codeText, setCodeText] = useState('');
  const lastClickAt = useRef(-Infinity);

  /**
   * L'écran change dès le premier clic d'un double clic. Le second tomberait sur le bouton apparu au
   * même endroit : « Annuler » juste après « Créer une partie », par exemple.
   */
  function ignoreDoubleClick(event: MouseEvent) {
    // Clic fait au clavier : il vise toujours le bouton qui a le focus.
    if (event.detail === 0) return;
    const now = performance.now();
    if (now - lastClickAt.current < DOUBLE_CLICK_MS) {
      event.preventDefault(); // Empêche aussi l'envoi du formulaire.
      event.stopPropagation();
    }
    lastClickAt.current = now;
  }

  return (
    <main onClickCapture={ignoreDoubleClick}>
      <ScreenTitle title={titleOf(state)} />
      {state.status === 'HOME' ? (
        <>
          <HomeScreen
            state={state}
            session={session}
            nicknameText={nicknameText}
            onNicknameTextChange={setNicknameText}
            codeText={codeText}
            onCodeTextChange={setCodeText}
          />
          {import.meta.env.DEV && <StatusPanel />}
        </>
      ) : (
        <>
          {state.status === 'CONNECTING' ? (
            <ConnectingScreen isRetrying={state.isRetrying} />
          ) : (
            <RoomScreen state={state} />
          )}
          <LeaveButton state={state} onLeave={session.leave} />
        </>
      )}
    </main>
  );
}

function RoomScreen({ state }: { state: Extract<SessionState, { status: 'IN_ROOM' }> }) {
  const { code, game, mine, isOnline, isSaved } = state;
  return (
    <>
      <p role="status">{!isOnline && 'Connexion perdue. Nouvel essai en cours…'}</p>
      {!isSaved && game.phase !== 'FINISHED' && (
        <p>
          Ton navigateur bloque l'enregistrement. Si tu fermes ou rafraîchis cette page, tu perdras
          ta place.
        </p>
      )}
      {game.phase === 'WAITING' ? (
        <WaitingScreen code={code} game={game} slot={mine.slot} />
      ) : (
        <StartedScreen game={game} slot={mine.slot} />
      )}
    </>
  );
}

const CONNECTING_TITLES: Record<Intent, string> = {
  CREATE: 'Création de la partie…',
  JOIN: 'Connexion à la partie…',
  RESUME: 'Retour dans ta partie…',
};

function titleOf(state: SessionState): string {
  if (state.status === 'HOME') return 'Slayers Remains';
  if (state.status === 'CONNECTING') return CONNECTING_TITLES[state.intent];
  if (state.game.phase === 'FINISHED') return 'La partie est terminée.';
  if (state.game.phase !== 'WAITING') return 'La partie a commencé';
  return state.mine.slot === 'PLAYER_1'
    ? 'Ta partie est prête'
    : 'En attente du retour du créateur';
}
