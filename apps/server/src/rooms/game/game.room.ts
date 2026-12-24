import { randomInt } from 'node:crypto';
import {
  type Client,
  ClientState,
  CloseCode,
  ErrorCode,
  matchMaker,
  Room,
  type RoomException,
  type RoomMethodName,
  ServerError,
} from '@colyseus/core';
import { Logger } from '@nestjs/common';
import { PLAY_CARD, type PlayerSlot, PRIVATE_VIEW } from '@slayers-remains/shared';
import { copyGameView, GameState } from './game.state.js';
import { createInviteCode } from './invite-code.js';
import { Match } from './match.js';
import { parsePlayCardMessage } from './play-card-message.js';

const SEAT_KEY = /^[0-9a-f]{32}$/i;

interface Player {
  client: Client;
  /** Dernière vue privée envoyée à cette connexion, en JSON. */
  sentView: string | null;
}

/**
 * Salon d'une partie : relie les connexions à Match, qui décide de tout. L'identifiant du salon est
 * le code d'invitation.
 *
 * Chaque événement passe par `update()` : le temps écoulé, puis l'action, puis `publish()`.
 */
export class GameRoom extends Room<{ state: GameState }> {
  override state = new GameState();
  override maxMessagesPerSecond = 20;
  /** Pas d'envoi automatique : l'état ne part que par publish(). */
  override patchRate = null;

  private readonly logger = new Logger(GameRoom.name);
  private readonly match = new Match((max) => this.randomInt(max));
  /** Places déjà prises. Les clés sont secrètes : ne jamais les envoyer ni les journaliser. */
  private readonly seats = new Map<string, PlayerSlot>();
  /** Joueurs connectés. */
  private readonly players = new Map<PlayerSlot, Player>();
  private updatedAt = 0;

  // Les options viennent du client : elles sont ignorées ici, et relues dans onJoin.
  override async onCreate(): Promise<void> {
    this.roomId = await createInviteCode((code) => matchMaker.driver.has(code));
    await this.setPrivate();
    this.updatedAt = this.now();

    this.onMessage(PLAY_CARD, (client, message: unknown) => this.playCard(client, message));
    // Sans ce repli, Colyseus déconnecte l'auteur d'un message de type inconnu.
    this.onMessage('*', () => undefined);
    // Pas de clock.setInterval : broadcastPatch() peut relancer cette horloge et boucler.
    this.setTimestep(() => this.update(), 1000);
  }

  override onJoin(client: Client, options: unknown): void {
    this.update(() => this.takeSeat(client, options));
  }

  override onLeave(client: Client, code?: number): void {
    const slot = this.slotOf(client);
    // Une connexion refusée par onJoin passe aussi par ici.
    if (slot === undefined) {
      return;
    }
    this.update(() => {
      this.players.delete(slot);
      if (code === CloseCode.CONSENTED) {
        this.match.leave(slot);
      }
      this.match.setConnected(slot, false);
    });
  }

  /** Sans cette méthode, une erreur dans le battement arrêterait tout le serveur. */
  override onUncaughtException(error: RoomException, methodName: RoomMethodName): void {
    // Le message seulement : l'exception contient les options du client, donc sa clé, ou sa carte.
    this.logger.error(`${methodName} : ${error.message}`);
  }

  /** Horloge monotone, en millisecondes. Remplacée dans les tests. */
  protected now(): number {
    return performance.now();
  }

  /** Entier au hasard, de 0 à `max - 1`. Remplacé dans les tests. */
  protected randomInt(max: number): number {
    return randomInt(max);
  }

  /**
   * Fait passer le temps avant l'action : une carte arrivée trop tard trouve la manche déjà jouée.
   * L'état est publié même si l'action est refusée, car le temps a pu le changer.
   */
  protected update(action?: () => void): void {
    const now = this.now();
    const elapsedMs = now - this.updatedAt;
    this.updatedAt = now;
    this.match.advance(elapsedMs);
    try {
      action?.();
    } finally {
      this.publish();
    }
  }

  private takeSeat(client: Client, options: unknown): void {
    const seatKey = readSeatKey(options);
    if (seatKey === null || this.seats.has(seatKey) || this.seats.size >= 2) {
      // Même réponse dans tous les cas, pour ne pas dire si la clé existe.
      throw new ServerError(ErrorCode.AUTH_FAILED, 'Entrée refusée.');
    }

    const slot = this.seats.size === 0 ? 'PLAYER_1' : 'PLAYER_2';
    this.seats.set(seatKey, slot);
    this.players.set(slot, { client, sentView: null });
    if (this.seats.size === 2) {
      this.match.start();
    }
  }

  /** Ne renvoie rien au client, que la carte soit acceptée ou non. */
  private playCard(client: Client, message: unknown): void {
    const slot = this.slotOf(client);
    const play = parsePlayCardMessage(message);
    this.update(() => {
      if (slot !== undefined && play !== null) {
        this.match.playCard(slot, play.round, play.card);
      }
    });
  }

  /** Seul endroit d'où partent des données de jeu. N'envoie que ce qui a changé. */
  private publish(): void {
    copyGameView(this.match.publicView(), this.state);
    this.broadcastPatch();

    for (const [slot, player] of this.players) {
      // Colyseus garde les messages d'un client qui n'a pas fini d'entrer. N'en garder qu'un évite
      // de lui envoyer plus tard des cartes recachées entre-temps.
      const isQueued = player.sentView !== null && player.client.state !== ClientState.JOINED;
      const view = this.match.privateView(slot);
      const json = JSON.stringify(view);
      if (!isQueued && json !== player.sentView) {
        player.client.send(PRIVATE_VIEW, view);
        player.sentView = json;
      }
    }
  }

  private slotOf(client: Client): PlayerSlot | undefined {
    return [...this.players].find(([, player]) => player.client === client)?.[0];
  }
}

function readSeatKey(options: unknown): string | null {
  if (typeof options !== 'object' || options === null || !('seatKey' in options)) {
    return null;
  }
  const { seatKey } = options;
  return typeof seatKey === 'string' && SEAT_KEY.test(seatKey) ? seatKey : null;
}
