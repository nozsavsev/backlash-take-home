import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity({ name: 'views' })
export class ViewEntity {
  @PrimaryColumn()
  public agentId!: string;

  /** Part of composite PK — each snapshot is a distinct row. */
  @PrimaryColumn({ type: 'integer' })
  public version!: number;

  @Column({ type: 'timestamp with time zone', nullable: true })
  public updatedAt: Date | null = null;

  @Column('jsonb', { nullable: true, default: [] })
  public configs!: ViewConfigEntity[];
}

export class ViewConfigEntity {
  public path: string = '';
  public hash: string = '';
  public servers: string[] = [];
  public lastSeenAt!: Date;
}
