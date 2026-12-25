import { CARDS, type Card } from '@slayers-remains/shared';
import { describe, expect, it } from 'vitest';
import { initGame, playRound, type RoundReason, type RoundResult } from '../src/index.js';

type Duel = Pick<RoundResult, 'winner' | 'points'>;

const TIE: Duel = { winner: null, points: 0 };
const P1: Duel = { winner: 'PLAYER_1', points: 1 };
const P2: Duel = { winner: 'PLAYER_2', points: 1 };
const P1_DOUBLE: Duel = { winner: 'PLAYER_1', points: 2 };
const P2_DOUBLE: Duel = { winner: 'PLAYER_2', points: 2 };
/** Victoire de REMOVAL : la partie s'arrête sans marquer de point. */
const P1_GAME: Duel = { winner: 'PLAYER_1', points: 0 };
const P2_GAME: Duel = { winner: 'PLAYER_2', points: 0 };

/**
 * Résultats écrits à la main d'après les règles, pour ne pas recopier le calcul du moteur.
 * Ligne : carte de PLAYER_1. Colonne : carte de PLAYER_2, dans l'ordre de CARDS.
 */
// prettier-ignore
const EXPECTED: Record<Card, readonly Duel[]> = {
  //         REMOVAL    REVEAL     REVERSE  DOUBLE     CANCEL  BOOST  BEATER
  REMOVAL: [ TIE,       P2,        P1,      P2_DOUBLE, P2,     P2,    P1_GAME ],
  REVEAL:  [ P1,        TIE,       P1,      P2_DOUBLE, P2,     P2,    P2      ],
  REVERSE: [ P2,        P2,        TIE,     P1,        P2,     P1,    P1      ],
  DOUBLE:  [ P1_DOUBLE, P1_DOUBLE, P2,      TIE,       P2,     P2,    P2      ],
  CANCEL:  [ P1,        P1,        P1,      P1,        TIE,    P2,    P2      ],
  BOOST:   [ P1,        P1,        P2,      P1,        P1,     TIE,   P2      ],
  BEATER:  [ P2_GAME,   P1,        P2,      P1,        P1,     P1,    TIE     ],
};

const TIED: RoundReason = 'TIE';
const HIGH: RoundReason = 'HIGHEST_VALUE';
const LOW: RoundReason = 'LOWEST_VALUE';
const GAME: RoundReason = 'REMOVAL';

/** Raison de chaque résultat, écrite à la main elle aussi. Mêmes lignes et mêmes colonnes. */
// prettier-ignore
const EXPECTED_REASONS: Record<Card, readonly RoundReason[]> = {
  //         REMOVAL REVEAL REVERSE DOUBLE CANCEL BOOST BEATER
  REMOVAL: [ TIED,   HIGH,  LOW,    HIGH,  HIGH,  HIGH, GAME ],
  REVEAL:  [ HIGH,   TIED,  LOW,    HIGH,  HIGH,  HIGH, HIGH ],
  REVERSE: [ LOW,    LOW,   TIED,   LOW,   HIGH,  LOW,  LOW  ],
  DOUBLE:  [ HIGH,   HIGH,  LOW,    TIED,  HIGH,  HIGH, HIGH ],
  CANCEL:  [ HIGH,   HIGH,  HIGH,   HIGH,  TIED,  HIGH, HIGH ],
  BOOST:   [ HIGH,   HIGH,  LOW,    HIGH,  HIGH,  TIED, HIGH ],
  BEATER:  [ GAME,   HIGH,  LOW,    HIGH,  HIGH,  HIGH, TIED ],
};

const DUELS = CARDS.flatMap((card1) =>
  CARDS.map((card2, column) => ({
    card1,
    card2,
    expected: EXPECTED[card1][column],
    reason: EXPECTED_REASONS[card1][column],
  })),
);

describe('les 49 duels de la première manche', () => {
  it.each(DUELS)('$card1 contre $card2', ({ card1, card2, expected, reason }) => {
    const { game, round } = playRound(initGame(), card1, card2);
    expect({ winner: round.winner, points: round.points }).toEqual(expected);
    expect(round.reason).toBe(reason);

    const endsGame = expected === P1_GAME || expected === P2_GAME;
    expect(game.outcome !== null).toBe(endsGame);
  });
});
