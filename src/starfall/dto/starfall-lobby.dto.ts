import { ApiProperty } from '@nestjs/swagger';

import { Expansion, EXPANSIONS } from '../domain/constants';

export class StarfallLobbyPlayerDto {
  @ApiProperty({ type: String })
  id: string;

  @ApiProperty({ type: String })
  username: string;
}

export class StarfallLobbyDto {
  @ApiProperty({ enum: EXPANSIONS, isArray: true })
  expansions: Expansion[];

  @ApiProperty({ type: String })
  id: string;

  @ApiProperty({ type: String, enum: ['waiting', 'active', 'finished'] })
  status: 'waiting' | 'active' | 'finished';

  @ApiProperty({ type: Number })
  version: number;

  @ApiProperty({ type: Number })
  startingHp: number;

  @ApiProperty({ type: [StarfallLobbyPlayerDto] })
  players: StarfallLobbyPlayerDto[];
}
