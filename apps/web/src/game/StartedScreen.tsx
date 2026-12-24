import type { GameView } from '@slayers-remains/shared';

/** Écran provisoire, remplacé par le plateau à l'étape suivante. N'affiche aucune carte. */
export function StartedScreen({ game }: { game: GameView }) {
  if (game.phase === 'FINISHED') return null;
  return (
    <>
      <p>
        Le plateau n'est pas encore construit : tu ne peux pas choisir tes cartes. À la fin de
        chaque minuteur, le serveur en joue une au hasard pour toi.
      </p>
      <p>Temps restant : {game.secondsLeft} s</p>
    </>
  );
}
