import type { GameView, PlayerSlot } from '@slayers-remains/shared';

/** Écran provisoire, remplacé par le plateau à l'étape suivante. N'affiche aucune carte. */
export function StartedScreen({ game, slot }: { game: GameView; slot: PlayerSlot }) {
  const { PLAYER_1, PLAYER_2 } = game.players;
  const [me, opponent] = slot === 'PLAYER_1' ? [PLAYER_1, PLAYER_2] : [PLAYER_2, PLAYER_1];
  return (
    <>
      <p>
        Toi : {me.nickname}. Ton adversaire : {opponent.nickname}.
      </p>
      {game.phase !== 'FINISHED' && (
        <>
          <p>
            Le plateau n'est pas encore construit : tu ne peux pas choisir tes cartes. À la fin de
            chaque minuteur, le serveur en joue une au hasard pour toi.
          </p>
          <p>Temps restant : {game.secondsLeft} s</p>
        </>
      )}
    </>
  );
}
