import type { GameView, PlayerSlot } from '@slayers-remains/shared';
import { type ReactNode, useRef, useState } from 'react';
import emptyPortal from '../assets/portals/empty.svg';
import { themeByNumber } from '../theme/themes';

interface Props {
  code: string;
  game: GameView;
  slot: PlayerSlot;
}

/** Le créateur attend un adversaire. L'invité, lui, n'attend que si le créateur s'est absenté. */
export function WaitingScreen({ code, game, slot }: Props) {
  const theme = themeByNumber(game.players[slot].theme);
  return (
    <div className="waiting">
      <div className="panel">
        {slot === 'PLAYER_1' ? (
          <InviteCode code={code} />
        ) : (
          <p>
            Ton adversaire, {game.players.PLAYER_1.nickname}, a créé cette partie. Elle commencera
            dès son retour. S'il ne revient pas, elle se fermera dans 6 minutes au plus.
          </p>
        )}
        <p>Tu joues sous le pseudo {game.players[slot].nickname}.</p>
      </div>
      <Portal image={theme.portal} name="Toi">
        {theme.name}
      </Portal>
      <Portal image={emptyPortal} name="Ton adversaire">
        En attente
      </Portal>
    </div>
  );
}

function Portal({ image, name, children }: { image: string; name: string; children: ReactNode }) {
  return (
    <figure className="portal">
      <img src={image} alt="" />
      <figcaption>
        <strong>{name}</strong>
        <br />
        {children}
      </figcaption>
    </figure>
  );
}

function InviteCode({ code }: { code: string }) {
  const codeElement = useRef<HTMLSpanElement>(null);
  const [copyMessage, setCopyMessage] = useState('');

  async function copy() {
    try {
      // Absent hors HTTPS et localhost : l'appel lève alors une erreur, comme un refus.
      await navigator.clipboard.writeText(code);
      setCopyMessage('Code copié');
    } catch {
      if (codeElement.current) window.getSelection()?.selectAllChildren(codeElement.current);
      setCopyMessage('Copie impossible ici. Le code est sélectionné : copie-le toi-même.');
    }
  }

  return (
    <>
      <p>Envoie ce code à ton adversaire. La partie commencera dès son arrivée.</p>
      <p className="invite-code">
        <span ref={codeElement} aria-hidden="true">
          {code}
        </span>
        {/* Avec des virgules, un lecteur d'écran épelle le code au lieu de lire un mot. */}
        <span className="visually-hidden">{[...code].join(', ')}</span>
      </p>
      <button type="button" className="primary" onClick={() => void copy()}>
        Copier le code
      </button>
      <p role="status">{copyMessage}</p>
    </>
  );
}
