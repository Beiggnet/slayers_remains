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
import {
  checkNickname,
  type JoinGameOptions,
  PLAY_CARD,
  type PlayerSlot,
  PRIVATE_VIEW,
  ROOM_CLOSED_CODE,
  SEAT_REPLACED_CODE,
  THEME_COUNT,
} from '@slayers-remains/shared';
import { copyGameView, GameState } from './game.state.js';
import { createInviteCode } from './invite-code.js';
import { Match } from './match.js';
import { parsePlayCardMessage } from './play-card-message.js';

const SEAT_KEY = /^[0-9a-f]{32}$/i;

/** Durée pendant laquelle un salon est gardé sans joueur, avant la fin de la partie. */
const UNATTENDED_MS = 6 * 60_000;
/** Même durée après la fin, pour qu'un joueur coupé puisse voir le résultat. */
const FINISHED_UNATTENDED_MS = 75_000;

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
 *
 * Un joueur coupé revient avec la clé de sa place, comme un nouveau client. La reconnexion de Colyseus
 * n'est pas utilisée : une coupure pendant le retour y ferait perdre la place.
 */
export class GameRoom extends Room<{ state: GameState }> {
  override state = new GameState();
  override maxMessagesPerSecond = 20;
  /** Pas d'envoi automatique : l'état ne part que par publish(). */
  override patchRate = null;

  private readonly logger = new Logger(GameRoom.name);
  private readonly match = new Match((max) => this.randomInt(max));
  /** Places prises, par clé. Les clés sont secrètes : ne jamais les envoyer ni les journaliser. */
  private readonly seats = new Map<string, PlayerSlot>();
  /** Joueurs connectés. */
  private readonly players = new Map<PlayerSlot, Player>();
  private updatedAt = 0;
  /** Temps passé sans joueur pour garder le salon ouvert. */
  private unattendedMs = 0;
  private isClosed = false;

  /**
   * Colyseus l'appelle avant de créer un salon ou de réserver une place : une entrée mal formée ne
   * laisse donc ni salon vide ni place bloquée. takeSeat() vérifie ensuite si une place est libre.
   */
  static override onAuth(_token: string, options: unknown): Promise<boolean> {
    return readEntry(options) === null ? Promise.reject(entryRefused()) : Promise.resolve(true);
  }

  // Les options viennent du client : elles sont ignorées ici, et relues dans onJoin.
  override async onCreate(): Promise<void> {
    this.roomId = await createInviteCode((code) => matchMaker.driver.has(code));
    await this.setPrivate();
    this.updatedAt = this.now();
    // Place encore libre : l'écran d'attente se fie à cette information.
    this.match.setConnected('PLAYER_2', false);

    this.onMessage(PLAY_CARD, (client, message: unknown) => this.playCard(client, message));
    // Sans ce repli, Colyseus déconnecte l'auteur d'un message de type inconnu.
    this.onMessage('*', () => undefined);
    // Pas de clock.setInterval : broadcastPatch() peut relancer cette horloge et boucler.
    // 250 ms : un joueur qui entre reçoit sa main au battement suivant.
    this.setTimestep(() => this.update(), 250);
  }

  override onJoin(client: Client, options: unknown): void {
    this.update(() => this.takeSeat(client, options));
  }

  override onLeave(client: Client, code?: number): void {
    const slot = this.slotOf(client);
    // Connexion refusée ou remplacée, ou fermeture du salon : Colyseus rappelle ici chaque client.
    if (this.isClosed || slot === undefined) {
      return;
    }
    try {
      this.update(() => this.leaveSeat(slot, code === CloseCode.CONSENTED));
    } finally {
      // Même si Match est en erreur : sinon le salon croirait ce joueur présent et resterait ouvert.
      this.players.delete(slot);
    }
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
    this.passTime(elapsedMs);
    try {
      action?.();
    } finally {
      this.publish();
    }
  }

  /** Fait avancer la partie, et ferme le salon resté trop longtemps sans joueur. */
  private passTime(elapsedMs: number): void {
    const { phase } = this.match.publicView();
    // Avant le début, seul le créateur garde le salon ouvert.
    const isAttended = phase === 'WAITING' ? this.players.has('PLAYER_1') : this.players.size > 0;
    this.unattendedMs = isAttended ? 0 : this.unattendedMs + elapsedMs;

    try {
      this.match.advance(elapsedMs);
    } finally {
      // Dans le finally : le salon doit pouvoir se fermer même si Match est en erreur.
      const isFinished = this.match.publicView().phase === 'FINISHED';
      if (isFinished && phase !== 'FINISHED') {
        // L'absence d'avant la fin ne réduit pas le temps laissé pour voir le résultat.
        this.unattendedMs = 0;
      }
      if (this.unattendedMs >= (isFinished ? FINISHED_UNATTENDED_MS : UNATTENDED_MS)) {
        this.close();
      }
    }
  }

  private close(): void {
    if (this.isClosed) {
      return;
    }
    // Avant disconnect(), qui appelle aussitôt onLeave() pour chaque client.
    this.isClosed = true;
    // Ne pas l'attendre : dans onLeave(), chacun attendrait la fin de l'autre.
    void this.disconnect(ROOM_CLOSED_CODE);
  }

  /** Donne une place libre, ou rend la sienne au joueur qui revient avec sa clé. */
  private takeSeat(client: Client, options: unknown): void {
    if (this.isClosed) {
      // Une place réservée juste avant la fermeture peut encore arriver ici.
      throw new ServerError(ErrorCode.MATCHMAKE_EXPIRED, 'Partie fermée.');
    }
    const entry = readEntry(options);
    if (entry === null) {
      throw entryRefused();
    }
    const { seatKey, nickname, theme } = entry;
    const knownSlot = this.seats.get(seatKey);
    if (knownSlot === undefined && this.seats.size >= 2) {
      throw entryRefused();
    }

    const slot = knownSlot ?? (this.seats.size === 0 ? 'PLAYER_1' : 'PLAYER_2');
    const replaced = this.players.get(slot);
    this.seats.set(seatKey, slot);
    this.players.set(slot, { client, sentView: null });
    // Dès la première place prise, seul close() ferme le salon : un joueur coupé doit le retrouver.
    this.autoDispose = false;

    if (knownSlot === undefined) {
      // Au retour, le pseudo et l'univers envoyés sont ignorés : ils ne changent pas pendant une partie.
      this.match.setNickname(slot, nickname);
      this.match.setTheme(slot, theme);
    }
    this.match.setConnected(slot, true);
    if (this.players.size === 2) {
      // Sans effet si la partie a déjà commencé.
      this.match.start();
    }
    replaced?.client.leave(SEAT_REPLACED_CODE);
  }

  private leaveSeat(slot: PlayerSlot, isConsented: boolean): void {
    if (this.match.publicView().phase === 'WAITING') {
      if (slot === 'PLAYER_1' && isConsented) {
        this.close();
        return;
      }
      if (slot === 'PLAYER_2') {
        this.freeSeat(slot);
      }
    }
    if (isConsented) {
      this.match.leave(slot);
    }
    this.match.setConnected(slot, false);
  }

  /** Avant le début, un invité absent ne doit pas bloquer le code d'invitation. */
  private freeSeat(slot: PlayerSlot): void {
    for (const [seatKey, takenSlot] of this.seats) {
      if (takenSlot === slot) {
        this.seats.delete(seatKey);
      }
    }
    this.match.setNickname(slot, '');
    this.match.setTheme(slot, 0);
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
      // Colyseus garde les messages d'un client qui n'a pas confirmé son entrée, et les envoie plus
      // tard : ils nommeraient des cartes recachées entre-temps. Sa vue attend donc le battement
      // qui suit sa confirmation.
      if (player.client.state !== ClientState.JOINED) {
        continue;
      }
      const view = this.match.privateView(slot);
      const json = JSON.stringify(view);
      if (json !== player.sentView) {
        player.client.send(PRIVATE_VIEW, view);
        player.sentView = json;
      }
    }
  }

  private slotOf(client: Client): PlayerSlot | undefined {
    return [...this.players].find(([, player]) => player.client === client)?.[0];
  }
}

/** Même réponse dans tous les cas, pour ne pas dire ce qui est faux. */
function entryRefused(): ServerError {
  return new ServerError(ErrorCode.AUTH_FAILED, 'Entrée refusée.');
}

/** Rend la clé, le pseudo nettoyé et l'univers, ou `null` si l'un d'eux est absent ou refusé. */
function readEntry(options: unknown): JoinGameOptions | null {
  if (
    typeof options !== 'object' ||
    options === null ||
    !('seatKey' in options && 'nickname' in options && 'theme' in options)
  ) {
    return null;
  }
  const { seatKey, nickname, theme } = options;
  if (typeof seatKey !== 'string' || !SEAT_KEY.test(seatKey) || typeof nickname !== 'string') {
    return null;
  }
  const check = checkNickname(nickname);
  if ('error' in check || !isTheme(theme)) {
    return null;
  }
  return { seatKey, nickname: check.nickname, theme };
}

function isTheme(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < THEME_COUNT;
}
