import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import type { TelemetryEventKind } from './Telemetry.entity';

export class IngestTelemetryEntryDto {
  @IsIn(['config_discovered', 'config_updated', 'config_deleted'])
  type!: TelemetryEventKind;

  @IsString()
  path!: string;

  @ValidateIf((o: IngestTelemetryEntryDto) => o.type !== 'config_deleted')
  @IsString()
  hash?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  servers?: string[];
}

export class IngestTelemetryDto {
  @IsISO8601()
  timestamp!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => IngestTelemetryEntryDto)
  telemetry!: IngestTelemetryEntryDto[];
}
