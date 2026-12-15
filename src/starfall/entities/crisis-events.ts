import { CrisisEventCode } from '../domain/constants';
import { EventResponse } from '../domain/dbTypes';
import { CardEntity } from './card.entity';
import { DeckEntity } from './deck.entity';
import { PlayerEntity } from './player.entity';

const loseAuthority = (player: PlayerEntity, amount: number) => {
  player.reduceHp(Math.min(amount, Math.max(0, player.hp - 1)));
};

interface RevealEventForPlayerParams {
  eventCode: CrisisEventCode;
  player: PlayerEntity;
  activePlayer: PlayerEntity;
}

export const revealEventForPlayer = ({
  eventCode,
  player,
  activePlayer
}: RevealEventForPlayerParams): EventResponse => {
  let eligible: CardEntity[] = [];
  let min = 0;
  let max = 0;
  switch (eventCode) {
    case 'blackHole':
      eligible = player.hand.cards;
      max = Math.min(2, eligible.length);
      if (!max) loseAuthority(player, 8);
      break;
    case 'bombardment':
      eligible = player.bases.cards;
      max = Math.min(1, eligible.length);
      if (!max) loseAuthority(player, 6);
      break;
    case 'comet':
      eligible = [...player.hand.cards, ...player.pileDeck.cards];
      max = Math.min(2, eligible.length);
      break;
    case 'galacticSummit':
      player.addHp(7);
      break;
    case 'quasar':
      player.getCardsFromDeck(2);
      break;
    case 'supernova':
      loseAuthority(player, 5);
      break;
    case 'tradeMission':
      if (player === activePlayer) {
        player.addMoney(4);
        player.mayTopNextShip = true;
      } else {
        player.getCardsFromDeck(2);
      }
      break;
    case 'warpJump':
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
};

interface ApplyEventResponseParams {
  eventCode: CrisisEventCode;
  player: PlayerEntity;
  response: EventResponse;
  cardIds: string[];
  scrappedCards: DeckEntity;
}

export const applyEventResponse = ({
  eventCode,
  player,
  response,
  cardIds,
  scrappedCards
}: ApplyEventResponseParams) => {
  if (
    cardIds.length < response.min ||
    cardIds.length > response.max ||
    new Set(cardIds).size !== cardIds.length ||
    cardIds.some((id) => !response.eligibleCardIds.includes(id))
  ) {
    throw new Error('Invalid event card selection');
  }
  if (!response.max) return;
  switch (eventCode) {
    case 'blackHole':
      cardIds.forEach((id) => player.pileDeck.add(player.hand.removeById(id)));
      loseAuthority(player, (2 - cardIds.length) * 4);
      break;
    case 'bombardment':
      if (cardIds.length) {
        const base = player.bases.removeById(cardIds[0]);
        base.leavePlay();
        player.pileDeck.add(base);
      } else {
        loseAuthority(player, 6);
      }
      break;
    case 'comet':
      cardIds.forEach((id) => {
        const zone = player.hand.has(id) ? player.hand : player.pileDeck;
        scrappedCards.add(zone.removeById(id));
      });
      break;
    case 'warpJump':
      // The first selected card must be the next card drawn.
      [...cardIds]
        .reverse()
        .forEach((id) => player.deck.putOnTop(player.hand.removeById(id)));
      break;
  }
};
