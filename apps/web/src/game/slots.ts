import type { PlayerSlot } from '@slayers-remains/shared';

export function opponentOf(slot: PlayerSlot): PlayerSlot {
  return slot === 'PLAYER_1' ? 'PLAYER_2' : 'PLAYER_1';
}
