import { useId, useLayoutEffect, useRef } from 'react';
import type { SessionState } from './game-session';

interface Props {
  state: Exclude<SessionState, { status: 'HOME' }>;
  onLeave: () => void;
}

/** Bouton de départ. Il demande une confirmation quand le joueur a quelque chose à perdre. */
export function LeaveButton({ state, onLeave }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stayButton = useRef<HTMLButtonElement>(null);
  const questionId = useId();
  const { label, confirmation } = leaveTexts(state);
  const moment = state.status === 'IN_ROOM' ? state.game.phase : state.status;

  // « Fermer la partie ? » ne doit pas devenir « Quitter et perdre » sous le doigt du joueur. Avant
  // l'affichage, donc useLayoutEffect.
  useLayoutEffect(() => {
    dialog.current?.close();
  }, [moment]);

  function askConfirmation() {
    dialog.current?.showModal();
    stayButton.current?.focus();
  }

  return (
    <>
      <button type="button" onClick={confirmation ? askConfirmation : onLeave}>
        {label}
      </button>
      {confirmation && (
        <dialog ref={dialog} aria-labelledby={questionId}>
          <p id={questionId}>{confirmation.question}</p>
          <div className="actions">
            <button type="button" onClick={onLeave}>
              {confirmation.accept}
            </button>
            <button type="button" ref={stayButton} onClick={() => dialog.current?.close()}>
              Rester
            </button>
          </div>
        </dialog>
      )}
    </>
  );
}

interface LeaveTexts {
  label: string;
  confirmation?: { question: string; accept: string };
}

function leaveTexts(state: Props['state']): LeaveTexts {
  if (state.status === 'CONNECTING') {
    if (state.intent !== 'RESUME') return { label: 'Annuler' };
    return {
      label: 'Quitter la partie',
      confirmation: {
        // On ne sait pas encore si la partie a commencé.
        question: 'Quitter la partie ? Si elle a commencé, tu la perdras.',
        accept: 'Quitter la partie',
      },
    };
  }
  if (state.game.phase === 'FINISHED') return { label: "Retour à l'accueil" };
  if (state.game.phase !== 'WAITING') {
    return {
      label: 'Quitter la partie',
      confirmation: {
        question: 'Quitter la partie ? Tu perdras immédiatement.',
        accept: 'Quitter et perdre',
      },
    };
  }
  // L'invité ne perd rien : il peut revenir avec le même code.
  if (state.mine.slot === 'PLAYER_2') return { label: 'Quitter' };
  return {
    label: 'Fermer la partie',
    confirmation: {
      question: 'Fermer la partie ? Le code ne marchera plus.',
      accept: 'Fermer la partie',
    },
  };
}
