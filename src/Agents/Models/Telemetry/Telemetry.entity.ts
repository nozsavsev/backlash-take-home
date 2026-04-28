import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'telemetry' })
export class TelemetryEntity {
  @PrimaryGeneratedColumn()
  public id!: number;

  @Column()
  public agentId!: string;

  @Column({ type: 'timestamptz' })
  public timestamp: Date = new Date();

  @Column('jsonb', { nullable: true, default: [] })
  public telemetry!: TelemetryEntryEntity[];
}

export type TelemetryEventKind =
  | 'config_updated'
  | 'config_deleted'
  | 'config_discovered';

export class TelemetryEntryEntity {
  public type!: TelemetryEventKind;
  public path!: string;
  public hash!: string;
  public servers?: string[];
}
