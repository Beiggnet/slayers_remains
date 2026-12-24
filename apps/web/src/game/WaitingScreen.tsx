import type { PlayerSlot } from '@slayers-remains/shared';
import { useRef, useState } from 'react';

/** Le créateur attend un adversaire. L'invité, lui, n'attend que si le créateur s'est absenté. */
export function WaitingScreen({ code, slot }: { code: string; slot: PlayerSlot }) {
  if (slot === 'PLAYER_1') return <InviteCode code={code} />;
  return (
    <p>La partie commencera dès son retour. S'il ne revient pas, elle se fermera toute seule.</p>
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
