import { Logger } from '@nestjs/common';
import { newDb } from 'pg-mem';
import { DataSource, DataSourceOptions } from 'typeorm';

const logger = new Logger('TypeOrm');

export async function createAppDataSource(
  options?: DataSourceOptions,
): Promise<DataSource> {
  const useInMemory =
    process.env.DATABASE === 'inMemory' ||
    (!process.env.DATABASE?.trim() &&
      options?.type === 'postgres' &&
      !(options as { url?: string }).url);

  if (useInMemory) {
    logger.warn(
      'DATABASE=inMemory: using ephemeral in-memory PostgreSQL (pg-mem). Data is lost on restart. Do not use in production.',
    );
    logger.verbose('Initializing pg-mem adapter');

    const mem = newDb({ autoCreateForeignKeyIndices: true });
    mem.public.registerFunction({
      name: 'current_database',
      implementation: () => 'mem',
    });
    mem.public.registerFunction({
      name: 'version',
      implementation: () => 'PostgreSQL 16.0',
    });
    mem.public.interceptQueries((sql) => {
      if (sql.includes('obj_description')) {
        return [];
      }
      return null;
    });

    const ds = mem.adapters.createTypeormDataSource({
      type: 'postgres',
      entities: options?.entities,
      synchronize: options?.synchronize ?? true,
    }) as DataSource;
    await ds.initialize();
    logger.debug('pg-mem DataSource initialized');
    return ds;
  }

  const url = (options as { url?: string })?.url;
  logger.log(
    url
      ? `Connecting TypeORM to PostgreSQL (${maskDatabaseUrl(url)})`
      : 'Connecting TypeORM to PostgreSQL (options without masked url)',
  );
  logger.verbose('Using file-backed PostgreSQL DataSource factory');
  return new DataSource(options as DataSourceOptions);
}

function maskDatabaseUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.password) u.password = '***';
    if (u.username) u.username = '***';
    return u.toString();
  } catch {
    return '[invalid-url]';
  }
}
