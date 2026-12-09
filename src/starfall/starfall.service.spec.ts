import { StarfallService } from './starfall.service';
import { cards } from './domain/constants';
import { StarfallSnapshot } from './domain/dbTypes';
import { CardEntity } from './entities/card.entity';
import { GameEntity } from './entities/game.entity';

describe('StarfallService', () => {
  type GameListRecord = {
    id: string;
    createdAt: Date;
    status: StarfallSnapshot['status'];
    winner: { username: string } | null;
    players: { username: string }[];
  };

  const realtime = {
    publishGameCreated: jest.fn(),
    publish: jest.fn<Promise<void>, [{ id: string; version: number }]>()
  };
  const users = new Map<number, string>();
  const records = new Map<
    string,
    { id: string; version: number; state: unknown; playerIds: number[] }
  >();
  const relatedPlayers = (ids: number[]) =>
    ids.map((id) => ({ id, username: users.get(id)! }));
  const prisma = {
    user: {
      findMany: jest.fn(() => {
        throw new Error('Unexpected standalone user query');
      })
    },
    starfallGame: {
      create: jest.fn(async ({ data }) => {
        const record = { ...data, playerIds: [data.players.connect.id] };
        records.set(data.id, record);
        return { ...record, players: relatedPlayers(record.playerIds) };
      }),
      findMany: jest.fn(async (): Promise<GameListRecord[]> => []),
      findUnique: jest.fn(async ({ where }) => {
        const record = records.get(where.id);
        return record
          ? { ...record, players: relatedPlayers(record.playerIds).reverse() }
          : null;
      }),
      update: jest.fn(async ({ where, data, select }) => {
        const key = where.id_version;
        const record = records.get(key.id);
        if (!record || record.version !== key.version) {
          throw Object.assign(new Error('Record not found'), { code: 'P2025' });
        }
        const updated = {
          ...record,
          ...data,
          playerIds: data.players
            ? [...record.playerIds, data.players.connect.id]
            : record.playerIds
        };
        records.set(key.id, updated);
        return select.players
          ? { id: key.id, players: relatedPlayers(updated.playerIds) }
          : { id: key.id };
      })
    }
  };

  beforeEach(() => {
    records.clear();
    users.clear();
    users.set(1, 'Alice');
    users.set(2, 'Bob');
    users.set(3, 'Charlie');
    jest.clearAllMocks();
    realtime.publish.mockReset().mockResolvedValue(undefined);
  });

  it('builds the chosen deck and accepts both simultaneous responses to one reveal', async () => {
    const service = new StarfallService(prisma as never, realtime as never);
    const create = await service.createGame(
      { startingHp: 12, expansions: ['crisis_events'] },
      '1'
    );
    const record = records.get(create.id)!;
    const snapshot = record.state as StarfallSnapshot;
    const eventCounts = {
      'Black Hole': 1,
      Bombardment: 1,
      Comet: 2,
      'Galactic Summit': 1,
      Quasar: 2,
      Supernova: 1,
      'Trade Mission': 2,
      'Warp Jump': 2
    };
    for (const [name, count] of Object.entries(eventCounts)) {
      expect(
        snapshot.cards.filter(
          (card) => card.name === name && card.deck === 'unused-deck'
        )
      ).toHaveLength(count);
    }
    const first = snapshot.cards.find(
      (card) => card.name === 'Galactic Summit'
    )!;
    first.position = -1;
    const joined = await service.joinGame({
      gameId: create.id,
      playerId: '2',
      dto: { expectedVersion: 0 }
    });
    expect(joined.players.map((p) => p.hp)).toEqual([19, 19]);
    expect(joined.pendingEvent?.id).toBe(first.id);
    const responses = ['1', '2'].map((playerId) => ({
      gameId: create.id,
      playerId,
      dto: {
        type: 'respond_event' as const,
        commandId: 'ack-' + playerId,
        expectedVersion: joined.version,
        payload: { eventId: first.id, cardIds: [] }
      }
    }));
    await Promise.all(responses.map((request) => service.execute(request)));
    const after = await service.getGameView(create.id, '1');
    expect(after.version).toBe(joined.version + 2);
    expect(
      after.scrappedCards.filter((card) => card.id === first.id)
    ).toHaveLength(1);
    expect(after.pendingEvent?.id).not.toBe(first.id);
    expect(await service.execute(responses[0])).toEqual(after);
  });

  it('publishes only persisted mutations, not conflicts or duplicate requests', async () => {
    const service = new StarfallService(prisma as never, realtime as never);
    const created = await service.createGame({ startingHp: 50 }, '1');
    realtime.publish.mockImplementation(async (game) => {
      expect(records.get(game.id)?.version).toBe(game.version);
    });
    const joined = await service.joinGame({
      gameId: created.id,
      dto: { expectedVersion: 0 },
      playerId: '2'
    });
    expect(realtime.publish).toHaveBeenCalledTimes(1);
    await service.joinGame({
      gameId: created.id,
      dto: { expectedVersion: 0 },
      playerId: '2'
    });
    const command = {
      commandId: 'end-once',
      expectedVersion: joined.version,
      type: 'end_turn' as const,
      payload: {}
    };
    await service.execute({
      gameId: created.id,
      dto: command,
      playerId: String(joined.currentPlayerId)
    });
    expect(realtime.publish).toHaveBeenCalledTimes(2);
    await service.execute({
      gameId: created.id,
      dto: command,
      playerId: String(joined.currentPlayerId)
    });
    await expect(
      service.execute({
        gameId: created.id,
        dto: { ...command, commandId: 'stale' },
        playerId: String(joined.currentPlayerId)
      })
    ).rejects.toThrow();
    expect(realtime.publish).toHaveBeenCalledTimes(2);
  });

  it('saves and publishes automatic ally effects within the play command exactly once', async () => {
    const service = new StarfallService(prisma as never, realtime as never);
    const created = await service.createGame({ startingHp: 50 }, '1');
    await service.joinGame({
      gameId: created.id,
      dto: { expectedVersion: 0 },
      playerId: '2'
    });
    const record = records.get(created.id);
    if (!record) throw new Error('Game record not found');
    const game = GameEntity.fromSnapshot(record.state as StarfallSnapshot);
    const actor = game.currentPlayer;
    const definition = cards.find((card) => card.name === 'Ram');
    if (!actor || !definition) throw new Error('Invalid game setup');
    const first = new CardEntity({ id: 'ally-first', card: definition });
    const second = new CardEntity({ id: 'ally-second', card: definition });
    actor.hand.addMany([first, second]);
    game.playCard(actor.id, first.id);
    record.state = game.toSnapshot();
    realtime.publish.mockClear();
    prisma.starfallGame.update.mockClear();
    realtime.publish.mockImplementation(async (published) => {
      expect(records.get(published.id)?.state).toMatchObject({
        players: expect.arrayContaining([
          expect.objectContaining({ id: actor.id, attack: 14 })
        ])
      });
    });
    const request = {
      gameId: game.id,
      playerId: actor.id,
      dto: {
        commandId: 'auto-ally',
        expectedVersion: game.version,
        type: 'play_card' as const,
        payload: { cardId: second.id }
      }
    };
    const result = await service.execute(request);
    const current = result.players.find((player) => player.id === actor.id);
    if (!current) throw new Error('Actor not found in game view');
    expect(current.attack).toBe(14);
    expect(
      current.playedShips.map((card) =>
        card.abilityStates.find((ability) => ability.id === 'ally:0')
      )
    ).toEqual([
      expect.objectContaining({ isUsed: true, isAvailable: false }),
      expect.objectContaining({ isUsed: true, isAvailable: false })
    ]);
    expect(result.version).toBe(game.version + 1);
    expect(await service.getGameView(game.id, actor.id)).toEqual(result);
    expect(await service.execute(request)).toEqual(result);
    expect(prisma.starfallGame.update).toHaveBeenCalledTimes(1);
    expect(realtime.publish).toHaveBeenCalledTimes(1);
    const published = realtime.publish.mock.calls[0][0] as GameEntity;
    expect(published.getViewFor(actor.id)).toEqual(result);
  });

  it('persists commands with optimistic locking and idempotency', async () => {
    const service = new StarfallService(prisma as never, realtime as never);
    const created = await service.createGame({ startingHp: 50 }, '1');
    const joined = await service.joinGame({
      gameId: created.id,
      dto: { expectedVersion: 0 },
      playerId: '2'
    });
    const actorId = joined.currentPlayerId;

    if (!actorId) {
      throw new Error('Actor not found');
    }

    const started = await service.getGameView(created.id, actorId);
    const cardId = started.players.find((player) => player.id === actorId)
      ?.hand?.[0].id;
    const gameId = created.id;

    const command = {
      commandId: 'play-once',
      expectedVersion: 1,
      type: 'play_card' as const,
      payload: { cardId }
    };
    const after = await service.execute({
      gameId,
      dto: command,
      playerId: actorId
    });
    const duplicate = await service.execute({
      gameId,
      dto: command,
      playerId: actorId
    });

    expect(after.players.map((player) => player.username)).toEqual([
      'Alice',
      'Bob'
    ]);
    expect(duplicate.players).toEqual(after.players);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(prisma.starfallGame.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        select: { id: true }
      })
    );
    expect(after.version).toBe(2);
    expect(duplicate.version).toBe(2);
    expect(prisma.starfallGame.update).toHaveBeenCalledTimes(2);
  });

  it('loads current related names with the game, without persisting them in the snapshot', async () => {
    const service = new StarfallService(prisma as never, realtime as never);
    const created = await service.createGame({ startingHp: 50 }, '1');
    users.set(1, 'Renamed Alice');
    const view = await service.getGameView(created.id, '1');
    const lobby = await service.getLobby(created.id);
    expect(view.players[0].username).toBe('Renamed Alice');
    expect(lobby.players).toEqual([{ id: '1', username: 'Renamed Alice' }]);
    expect(prisma.starfallGame.findUnique).toHaveBeenCalledWith({
      where: { id: created.id },
      select: { state: true, players: { select: { id: true, username: true } } }
    });
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(JSON.stringify(records.get(created.id)!.state)).not.toContain(
      'username'
    );
  });

  it('rejects a stale state version', async () => {
    const service = new StarfallService(prisma as never, realtime as never);
    const created = await service.createGame({ startingHp: 50 }, '1');

    await expect(
      service.execute({
        gameId: created.id,
        dto: {
          commandId: 'stale',
          expectedVersion: 10,
          type: 'end_turn',
          payload: {}
        },
        playerId: '1'
      })
    ).rejects.toThrow(/version conflict/i);
  });

  it('connects a joined player to the persisted game', async () => {
    const service = new StarfallService(prisma as never, realtime as never);
    const created = await service.createGame({ startingHp: 77 }, '1');

    const joined = await service.joinGame({
      gameId: created.id,
      dto: { expectedVersion: 0 },
      playerId: '2'
    });

    expect(created.players[0].username).toBe('Alice');
    expect(joined.players.map((player) => player.username)).toEqual([
      'Alice',
      'Bob'
    ]);
    expect(joined.players.find((player) => player.id === '2')?.hp).toBe(77);

    expect(prisma.starfallGame.update).toHaveBeenCalledWith({
      where: { id_version: { id: created.id, version: 0 } },
      data: {
        version: 1,
        status: 'active',
        winnerId: null,
        state: expect.any(Object),
        players: { connect: { id: 2 } }
      },
      select: { id: true, players: { select: { id: true, username: true } } }
    });
  });

  it('returns all games ordered from newest to oldest', async () => {
    const service = new StarfallService(prisma as never, realtime as never);
    const newestCreatedAt = new Date('2026-08-29T12:00:00.000Z');
    const oldestCreatedAt = new Date('2026-08-28T12:00:00.000Z');
    prisma.starfallGame.findMany.mockResolvedValueOnce([
      {
        id: 'newest',
        createdAt: newestCreatedAt,
        status: 'finished',
        winner: { username: 'bob' },
        players: [{ username: 'alice' }, { username: 'bob' }]
      },
      {
        id: 'oldest',
        createdAt: oldestCreatedAt,
        status: 'waiting',
        winner: null,
        players: [{ username: 'charlie' }]
      }
    ]);

    const games = await service.getGames({}, '1');

    expect(prisma.starfallGame.findMany).toHaveBeenCalledWith({
      where: {},
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        createdAt: true,
        status: true,
        winner: { select: { username: true } },
        players: { select: { username: true } }
      }
    });
    expect(games).toEqual([
      {
        id: 'newest',
        createdAt: newestCreatedAt,
        status: 'finished',
        winner: 'bob',
        players: ['alice', 'bob']
      },
      {
        id: 'oldest',
        createdAt: oldestCreatedAt,
        status: 'waiting',
        winner: null,
        players: ['charlie']
      }
    ]);
  });

  it('persists the winner with the finishing command', async () => {
    const service = new StarfallService(prisma as never, realtime as never);
    const created = await service.createGame({ startingHp: 1 }, '1');
    const joined = await service.joinGame({
      gameId: created.id,
      dto: { expectedVersion: 0 },
      playerId: '2'
    });
    const record = records.get(created.id)!;
    const snapshot = record.state as StarfallSnapshot;
    const actor = snapshot.players.find(
      (player) => player.id === joined.currentPlayerId
    )!;
    actor.attack = 1;
    const view = await service.execute({
      gameId: created.id,
      playerId: actor.id,
      dto: {
        commandId: 'win',
        expectedVersion: joined.version,
        type: 'attack_player',
        payload: { amount: 1 }
      }
    });
    expect(view.winnerId).toBe(actor.id);
    expect(records.get(created.id)).toMatchObject({
      status: 'finished',
      winnerId: Number(actor.id)
    });
  });

  it('includes games in every state when filtering by participant', async () => {
    const service = new StarfallService(prisma as never, realtime as never);
    await service.getGames({ my: 'true' }, '2');
    expect(prisma.starfallGame.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { players: { some: { id: 2 } } } })
    );
  });

  it('filters games that have not started', async () => {
    const service = new StarfallService(prisma as never, realtime as never);

    await service.getGames({ notStarted: 'true' }, '1');

    expect(prisma.starfallGame.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: 'waiting' } })
    );
  });
  it('exposes lobby metadata before join, then starts and returns private hands', async () => {
    const service = new StarfallService(prisma as never, realtime as never);
    const created = await service.createGame({ startingHp: 50 }, '1');
    const lobby = await service.getLobby(created.id);
    expect(lobby).toEqual({
      id: created.id,
      status: 'waiting',
      version: 0,
      expansions: [],
      startingHp: 50,
      players: [{ id: '1', username: 'Alice' }]
    });
    await expect(service.getGameView(created.id, '2')).rejects.toMatchObject({
      status: 403
    });
    const joined = await service.joinGame({
      gameId: created.id,
      dto: { expectedVersion: lobby.version },
      playerId: '2'
    });
    expect(joined.status).toBe('active');
    expect(joined.turnNumber).toBe(1);
    expect(joined.players.map((p) => p.id)).toContain(joined.currentPlayerId);
    expect(
      joined.players.find((p) => p.id === joined.currentPlayerId)?.handCount
    ).toBe(3);
    expect(
      joined.players.find((p) => p.id !== joined.currentPlayerId)?.handCount
    ).toBe(5);
    expect(joined.players.find((p) => p.id === '1')?.hand).toBeUndefined();
    expect(joined.players.find((p) => p.id === '2')?.hand).toBeDefined();
    const repeated = await service.joinGame({
      gameId: created.id,
      dto: { expectedVersion: 0 },
      playerId: '2'
    });
    expect(repeated).toEqual(joined);
    expect(prisma.starfallGame.update).toHaveBeenCalledTimes(1);
  });

  it('rejects concurrent joins using the persisted version', async () => {
    const service = new StarfallService(prisma as never, realtime as never);
    const created = await service.createGame({ startingHp: 50 }, '1');
    const results = await Promise.allSettled(
      ['2', '3'].map((playerId) =>
        service.joinGame({
          gameId: created.id,
          dto: { expectedVersion: 0 },
          playerId
        })
      )
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failure = results.find(
      (r) => r.status === 'rejected'
    ) as PromiseRejectedResult;
    expect(failure.reason.status).toBe(409);
    expect((await service.getLobby(created.id)).players).toHaveLength(2);
  });

  it('does not accept commands from a nonparticipant', async () => {
    const service = new StarfallService(prisma as never, realtime as never);
    const created = await service.createGame({ startingHp: 50 }, '1');
    await expect(
      service.execute({
        gameId: created.id,
        playerId: '3',
        dto: {
          commandId: 'outsider',
          expectedVersion: 0,
          type: 'end_turn',
          payload: {}
        }
      })
    ).rejects.toMatchObject({ status: 403 });
    expect(prisma.starfallGame.update).not.toHaveBeenCalled();
  });
});
