import { CrisisEventName } from '../domain/constants';
import { EventResponse } from '../domain/dbTypes';
import { CardEntity } from './card.entity';
import { DeckEntity } from './deck.entity';
import { PlayerEntity } from './player.entity';

function loseAuthority(player: PlayerEntity, amount: number) {
  player.reduceHp(Math.min(amount, Math.max(0, player.hp - 1)));
}

export function revealEventForPlayer(
  name: CrisisEventName,
  player: PlayerEntity,
  active: PlayerEntity
): EventResponse {
  let eligible: CardEntity[] = [];
  let min = 0;
  let max = 0;
  switch (name) {
    case 'Black Hole':
      eligible = player.hand.cards;
      max = Math.min(2, eligible.length);
      if (!max) loseAuthority(player, 8);
      break;
    case 'Bombardment':
      eligible = player.bases.cards;
      max = Math.min(1, eligible.length);
      if (!max) loseAuthority(player, 6);
      break;
    case 'Comet':
      eligible = [...player.hand.cards, ...player.pileDeck.cards];
      max = Math.min(2, eligible.length);
      break;
    case 'Galactic Summit':
      player.addHp(7);
      break;
    case 'Quasar':
      player.getCardsFromDeck(2);
      break;
    case 'Supernova':
      loseAuthority(player, 5);
      break;
    case 'Trade Mission':
      if (player === active) {
        player.addMoney(4);
        player.mayTopNextShip = true;
      } else {
        player.getCardsFromDeck(2);
      }
      break;
    case 'Warp Jump':
      eligible = player.getCardsFromDeck(3);
      min = max = Math.min(2, eligible.length);
      break;
  }
  return {
    playerId: player.id,
    eligibleCardIds: eligible.map((card) => card.id),
    min,
    max,
    confirmed: false
  };
}

export function applyEventResponse(
  name: CrisisEventName,
  player: PlayerEntity,
  response: EventResponse,
  ids: string[],
  scrapped: DeckEntity
) {
  if (
    ids.length < response.min ||
    ids.length > response.max ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !response.eligibleCardIds.includes(id))
  ) {
    throw new Error('Invalid event card selection');
  }
  if (!response.max) return;
  switch (name) {
    case 'Black Hole':
      ids.forEach((id) => player.pileDeck.add(player.hand.removeById(id)));
      loseAuthority(player, (2 - ids.length) * 4);
      break;
    case 'Bombardment':
      if (ids.length) {
        const base = player.bases.removeById(ids[0]);
        base.leavePlay();
        player.pileDeck.add(base);
      } else {
        loseAuthority(player, 6);
      }
      break;
    case 'Comet':
      ids.forEach((id) => {
        const zone = player.hand.has(id) ? player.hand : player.pileDeck;
        scrapped.add(zone.removeById(id));
      });
      break;
    case 'Warp Jump':
      // The first selected card must be the next card drawn.
      [...ids]
        .reverse()
        .forEach((id) => player.deck.putOnTop(player.hand.removeById(id)));
      break;
  }
}
