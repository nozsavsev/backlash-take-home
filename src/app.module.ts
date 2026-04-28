import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentsModule } from './Agents/agents.module';
import viewConfig from './config/view.config';
import { createAppDataSource } from './database/typeorm-data-source.factory';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [viewConfig] }),
    EventEmitterModule.forRoot(),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const synchronize = process.env.NODE_ENV !== 'production';
        const database = config.get<string>('DATABASE')?.trim() || 'inMemory';
        if (database === 'inMemory') {
          return {
            type: 'postgres' as const,
            autoLoadEntities: true,
            synchronize,
          };
        }
        return {
          type: 'postgres' as const,
          url: database,
          autoLoadEntities: true,
          synchronize,
        };
      },
      dataSourceFactory: createAppDataSource,
    }),
    AgentsModule,
  ],
})
export class AppModule {}
