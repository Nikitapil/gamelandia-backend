import { Injectable, Logger } from '@nestjs/common';
import { Namespace } from 'socket.io';
import type { TypedStarfallCommandDto } from './dto/starfall-command.dto';
import { GameEntity } from './entities/game.entity';

export const GAMES_LOBBY = 'games_lobby';
export const gameRoom = (gameId: string) => `game:${gameId}`;

// Only these commands identify a card that was public during the action.
function publicAction(
  game: GameEntity,
  command: TypedStarfallCommandDto,
  playerId: string
) {
  const action = { type: command.type, playerId };
  switch (command.type) {
    case 'play_card':
    case 'buy_card':
    case 'use_ability':
    case 'attack_base': {
      const card = game.allCards.find(
        (item) => item.id === command.payload.cardId
      );
      return { ...action, cardId: card?.id, cardName: card?.card.name };
    }
    case 'attack_player':
      return { ...action, amount: command.payload.amount };
    default:
      return action;
  }
}

@Injectable()
export class StarfallRealtimeService {
  private server?: Namespace;
  private readonly logger = new Logger(StarfallRealtimeService.name);

  bind(server: Namespace) {
    this.server = server;
  }

  publishGameCreated() {
    try {
      this.server?.to(GAMES_LOBBY).emit('game:created');
    } catch (error) {
      this.logger.error('Unable to notify the Starfall games lobby', error);
    }
  }

  async publish(
    game: GameEntity,
    move?: { command: TypedStarfallCommandDto; playerId: string }
  ) {
    if (!this.server) return;
    try {
      const sockets = await this.server.in(gameRoom(game.id)).fetchSockets();
      const views = new Map(
        game.players.map((player) => [player.id, game.getViewFor(player.id)])
      );
      const action = move && publicAction(game, move.command, move.playerId);
      for (const socket of sockets) {
        const view = views.get(socket.data.playerId);
        if (view && socket.data.expiresAt > Date.now()) {
          if (action) socket.emit('game:state', view, action);
          else socket.emit('game:state', view);
        }
      }
    } catch (error) {
      // Delivery failures must not turn a committed command into an HTTP error.
      this.logger.error('Unable to publish Starfall state', error);
      this.server.in(gameRoom(game.id)).disconnectSockets(true);
    }
  }
}
