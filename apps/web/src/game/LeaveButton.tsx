import type { GameView } from '@slayers-remains/shared';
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

  // Le texte ne doit jamais changer sous le doigt du joueur : nouvelle phase, connexion perdue ou
  // retrouvée. Avant l'affichage, donc useLayoutEffect.
  useLayoutEffect(() => {
    dialog.current?.close();
  }, [confirmation?.question]);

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

interface Confirmation {
  question: string;
  accept: string;
}

interface LeaveTexts {
  label: string;
  confirmation?: Confirmation;
}

function leaveTexts(state: Props['state']): LeaveTexts {
  if (state.status === 'CONNECTING') {
    if (state.intent !== 'RESUME') return { label: 'Annuler' };
    return {
      label: 'Quitter la partie',
      confirmation: {
        // On ne sait pas encore si la partie a commencé.
        question:
          'Quitter la partie ? Tu ne pourras plus y revenir. Si elle a commencé, tu la perdras.',
        accept: 'Quitter la partie',
      },
    };
  }
  const { game, mine, isOnline } = state;
  if (game.phase === 'FINISHED') return { label: "Retour à l'accueil" };
  if (game.phase !== 'WAITING') {
    return { label: 'Quitter la partie', confirmation: inGameConfirmation(game, isOnline) };
  }
  // L'invité ne perd rien : il peut revenir avec le même code.
  if (mine.slot === 'PLAYER_2') return { label: 'Quitter' };
  return {
    label: 'Fermer la partie',
    confirmation: isOnline
      ? {
          question: 'Fermer la partie ? Le code ne marchera plus.',
          accept: 'Fermer la partie',
        }
      : {
          // Le serveur ne reçoit pas ce départ : il garde le salon.
          question:
            'Quitter la partie ? Tu ne pourras plus y revenir, mais le code peut encore marcher pendant 6 minutes.',
          accept: 'Quitter quand même',
        },
  };
}

function inGameConfirmation(game: GameView, isOnline: boolean): Confirmation {
  if (!isOnline) {
    return {
      question:
        "Quitter la partie ? Tu ne pourras plus y revenir. Ton adversaire ne sera pas prévenu tout de suite. Si elle n'est pas déjà terminée, tu la perdras quand ton temps d'absence sera épuisé.",
      accept: 'Quitter quand même',
    };
  }
  if (game.phase === 'REVEALING') {
    return {
      question: "Quitter la partie ? Si elle n'est pas déjà décidée, tu perdras immédiatement.",
      accept: 'Quitter quand même',
    };
  }
  // Le serveur seul mesure les 3 secondes. Dès la manche 2, elles sont toujours passées.
  if (game.rounds.length === 0) {
    return {
      question:
        'Quitter la partie ? Tu perdras immédiatement, sauf si elle a commencé il y a moins de 3 secondes.',
      accept: 'Quitter quand même',
    };
  }
  return {
    question: 'Quitter la partie ? Tu perdras immédiatement.',
    accept: 'Quitter et perdre',
  };
}
