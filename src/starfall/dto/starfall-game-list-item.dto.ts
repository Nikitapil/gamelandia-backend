import { StarfallGameStatus } from '@prisma/client';
import { ApiProperty } from '@nestjs/swagger';

export class StarfallGameListItemDto {
  @ApiProperty({ type: String, description: 'Starfall game id' })
  id: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Game creation date'
  })
  createdAt: Date;

  @ApiProperty({
    type: [String],
    description: 'Usernames of players connected to the game'
  })
  players: string[];

  @ApiProperty({ enum: StarfallGameStatus })
  status: StarfallGameStatus;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Username of the winner'
  })
  winner: string | null;
}
