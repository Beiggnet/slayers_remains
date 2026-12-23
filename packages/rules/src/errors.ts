export type IllegalPlayReason = 'GAME_OVER' | 'CARD_NOT_IN_HAND';

/** Coup refusé par les règles. La partie reçue par `playRound()` reste inchangée. */
export class IllegalPlayError extends Error {
  override readonly name = 'IllegalPlayError';

  constructor(readonly reason: IllegalPlayReason) {
    super(`Coup refusé : ${reason}`);
  }
}
