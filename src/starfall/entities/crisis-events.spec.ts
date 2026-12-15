import {
  cardCatalog,
  CrisisEventCode,
  TCardAbilitiesNames
} from '../domain/constants';
import { GameEntity } from './game.entity';
import { CardEntity } from './card.entity';

const card = (name: string, id: string) =>
  new CardEntity({
    card: cardCatalog.find((item) => (item.eventCode ?? item.name) === name)!,
    id
  });

function beforeReveal(...codes: CrisisEventCode[]) {
  const match = new GameEntity({
    status: 'active',
    currentPlayerId: 'one',
    turnNumber: 3,
    expansions: ['crisis_events'],
    gameCards: [],
    players: ['one', 'two'].map((id) => ({
      id,
      cards: [],
      hp: 5,
      money: 20,
      attack: 0,
      discardCardsCount: 0,
      isWinner: false
    }))
  });
  for (const player of match.players) {
    for (let i = 0; i < 4; i++)
      player.deck.add(card('Scout', player.id + '-deck-' + i));
    player.hand.add(card('Trooper', player.id + '-hand'));
    player.pileDeck.add(card('Scout', player.id + '-discard'));
  }
  for (let i = 0; i < 5; i++) match.tradeRow.add(card('Cutter', 'market-' + i));
  codes.forEach((code, i) => match.unusedDeck.add(card(code, 'event-' + i)));
  for (let i = 0; i < 5; i++)
    match.unusedDeck.add(card('Cutter', 'refill-' + i));
  return match;
}

describe('Crisis events', () => {
  it('stops row replacement, blocks actions and restores a chain after reconnect', () => {
    let game = beforeReveal('supernova', 'quasar');
    game.buyCard({ playerId: 'one', cardId: 'market-0' });
    expect(game.tradeRow.size).toBe(0);
    expect(game.scrappedCards.size).toBe(4);
    expect(game.players.map((p) => p.hp)).toEqual([1, 1]);
    expect(() => game.endTurn('one')).toThrow();
    expect(() => game.playCard('one', 'one-hand')).toThrow();
    expect(() =>
      game.buyCard({ playerId: 'one', cardId: 'refill-0' })
    ).toThrow();
    game.respondToEvent({ playerId: 'two', eventId: 'event-0', cardIds: [] });
    game = GameEntity.fromSnapshot(game.toSnapshot());
    expect(game.getViewFor('two').pendingEvent?.confirmed).toBe(true);
    expect(() =>
      game.respondToEvent({ playerId: 'two', eventId: 'event-0', cardIds: [] })
    ).toThrow();
    expect(game.getViewFor('one').pendingEvent?.confirmed).toBe(false);
    game.respondToEvent({ playerId: 'one', eventId: 'event-0', cardIds: [] });
    expect(game.players.map((p) => p.hand.size)).toEqual([3, 3]);
    expect(() =>
      game.respondToEvent({ playerId: 'one', eventId: 'event-0', cardIds: [] })
    ).toThrow();
    expect(game.tradeRow.size).toBe(0);
    game.respondToEvent({ playerId: 'one', eventId: 'event-1', cardIds: [] });
    game.respondToEvent({ playerId: 'two', eventId: 'event-1', cardIds: [] });
    expect(game.tradeRow.size).toBe(5);
    expect(game.scrappedCards.size).toBe(6);
    expect(game.currentPlayer?.id).toBe('one');
    expect(game.turnNumber).toBe(3);
  });

  it('restores a confirmed event response without replaying its effect', () => {
    const game = beforeReveal('galacticSummit', 'tradeMission');
    game.buyCard({ playerId: 'one', cardId: 'market-0' });
    game.respondToEvent({ playerId: 'one', eventId: 'event-0', cardIds: [] });
    const snapshot = game.toSnapshot();
    expect(snapshot.pendingEvent?.eventCode).toBe('galacticSummit');
    const restored = GameEntity.fromSnapshot(snapshot);
    expect(restored.getViewFor('one').pendingEvent).toMatchObject({
      eventCode: 'galacticSummit',
      name: 'Galactic Summit',
      confirmed: true
    });
    expect(restored.players.map((player) => player.hp)).toEqual([12, 12]);
    restored.respondToEvent({
      playerId: 'two',
      eventId: 'event-0',
      cardIds: []
    });
    expect(restored.getViewFor('two').pendingEvent?.eventCode).toBe(
      'tradeMission'
    );
    expect(restored.getViewFor('two').scrappedCards).toContainEqual(
      expect.objectContaining({
        id: 'event-0',
        eventCode: 'galacticSummit',
        name: 'Galactic Summit'
      })
    );
    expect(
      restored.toSnapshot().cards.find((card) => card.id === 'event-0')?.name
    ).toBe('galacticSummit');
  });

  it('lets each player discard or lose authority to Black Hole', () => {
    const game = beforeReveal('blackHole');
    game.players[1].hp = 10;
    game.buyCard({ playerId: 'one', cardId: 'market-0' });
    game.respondToEvent({
      playerId: 'two',
      eventId: 'event-0',
      cardIds: ['two-hand']
    });
    game.respondToEvent({ playerId: 'one', eventId: 'event-0', cardIds: [] });
    expect(game.players.map((p) => p.hp)).toEqual([1, 6]);
    expect(game.players[1].pileDeck.has('two-hand')).toBe(true);
  });

  it('lets each owner destroy their own base or take damage', () => {
    const game = beforeReveal('bombardment');
    game.players[1].bases.add(card('Mech World', 'base'));
    game.buyCard({ playerId: 'one', cardId: 'market-0' });
    expect(game.players[0].hp).toBe(1);
    expect(() =>
      game.respondToEvent({
        playerId: 'one',
        eventId: 'event-0',
        cardIds: ['base']
      })
    ).toThrow();
    game.respondToEvent({ playerId: 'one', eventId: 'event-0', cardIds: [] });
    game.respondToEvent({
      playerId: 'two',
      eventId: 'event-0',
      cardIds: ['base']
    });
    expect(game.players[1].hp).toBe(5);
    expect(game.players[1].pileDeck.has('base')).toBe(true);
  });

  it('allows Comet to scrap from both personal zones and protects the other hand', () => {
    const game = beforeReveal('comet');
    game.buyCard({ playerId: 'one', cardId: 'market-0' });
    const view = game.getViewFor('one');
    expect(JSON.stringify(view)).not.toContain('two-hand');
    expect(() =>
      game.respondToEvent({
        playerId: 'one',
        eventId: 'event-0',
        cardIds: ['two-hand']
      })
    ).toThrow();
    expect(() =>
      game.respondToEvent({
        playerId: 'one',
        eventId: 'event-0',
        cardIds: ['one-hand', 'one-hand']
      })
    ).toThrow();
    game.respondToEvent({
      playerId: 'one',
      eventId: 'event-0',
      cardIds: ['one-hand', 'one-discard']
    });
    game.respondToEvent({ playerId: 'two', eventId: 'event-0', cardIds: [] });
    expect(game.scrappedCards.cards.map((c) => c.id)).toEqual([
      'one-hand',
      'one-discard',
      'event-0'
    ]);
  });

  it('preserves Warp Jump eligibility and return order, including a short deck', () => {
    let game = beforeReveal('warpJump');
    game.players[1].deck.clear();
    game.buyCard({ playerId: 'one', cardId: 'market-0' });
    game = GameEntity.fromSnapshot(game.toSnapshot());
    const mine = game.getViewFor('one').pendingEvent!;
    expect(mine.eligibleCardIds).toEqual([
      'one-deck-0',
      'one-deck-1',
      'one-deck-2'
    ]);
    expect(game.getViewFor('two').pendingEvent?.min).toBe(1);
    expect(() =>
      game.respondToEvent({
        playerId: 'one',
        eventId: 'event-0',
        cardIds: ['one-hand', 'one-deck-1']
      })
    ).toThrow();
    game.respondToEvent({
      playerId: 'two',
      eventId: 'event-0',
      cardIds: ['two-discard']
    });
    game.respondToEvent({
      playerId: 'one',
      eventId: 'event-0',
      cardIds: ['one-deck-2', 'one-deck-0']
    });
    expect(game.players[0].deck.cards.slice(0, 2).map((c) => c.id)).toEqual([
      'one-deck-2',
      'one-deck-0'
    ]);
  });

  it.each([true, false])(
    'applies Trade Mission and allows the next ship destination (%s)',
    (onTop) => {
      let game = beforeReveal('tradeMission');
      game.buyCard({ playerId: 'one', cardId: 'market-0' });
      expect(game.players[0].money).toBe(22);
      expect(game.players[1].hand.size).toBe(3);
      game.respondToEvent({ playerId: 'one', eventId: 'event-0', cardIds: [] });
      game.respondToEvent({ playerId: 'two', eventId: 'event-0', cardIds: [] });
      game = GameEntity.fromSnapshot(game.toSnapshot());
      game.buyCard({ playerId: 'one', cardId: 'market-1', onTop });
      const owner = game.players[0];
      expect(
        onTop ? owner.deck.cards[0].id : owner.pileDeck.cards.slice(-1)[0].id
      ).toBe('market-1');
      expect(owner.mayTopNextShip).toBe(false);
      expect(() =>
        game.buyCard({ playerId: 'one', cardId: 'market-2', onTop: true })
      ).toThrow();
    }
  );

  it('resumes the suspended ability after the last event from a market scrap', () => {
    const game = beforeReveal('quasar', 'galacticSummit');
    const source = card('Trade Pod', 'source');
    game.players[0].currentPlayedCards.add(source);
    game.pendingAction = {
      type: 'choose_trade_card_to_scrap',
      playerId: 'one',
      sourceCardId: source.id,
      abilityId: 'ally:0',
      optional: true,
      continuation: [{ name: TCardAbilitiesNames.PLUS_MONEY, value: 3 }]
    };
    game.resolvePendingAction('one', { cardId: 'market-1' });
    for (const index of [0, 1]) {
      expect(game.players[0].money).toBe(20);
      game.respondToEvent({
        playerId: 'two',
        eventId: 'event-' + index,
        cardIds: []
      });
      game.respondToEvent({
        playerId: 'one',
        eventId: 'event-' + index,
        cardIds: []
      });
    }
    expect(game.players[0].money).toBe(23);
  });
});
