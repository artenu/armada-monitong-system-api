import { ApiProperty } from '@nestjs/swagger';

export class HealthResponseDto {
  @ApiProperty({ type: String, example: 'ok' })
  status!: string;

  @ApiProperty({ type: String, example: 'ok' })
  database!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  time!: string;
}
