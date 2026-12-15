import {
  IsInt,
  Max,
  Min,
  IsArray,
  IsIn,
  ArrayUnique,
  ValidateIf
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { EXPANSIONS, Expansion } from '../domain/constants';

export class CreateStarfallGameDto {
  @ApiPropertyOptional({ enum: EXPANSIONS, isArray: true })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayUnique()
  @IsIn(EXPANSIONS, { each: true })
  expansions?: Expansion[];

  @ApiProperty({
    type: Number,
    description: 'Initial authority assigned to both players',
    example: 50,
    minimum: 1,
    maximum: 500,
    default: 50
  })
  @IsInt()
  @Min(1)
  @Max(500)
  startingHp = 50;
}
