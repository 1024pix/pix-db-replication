import { stat } from 'node:fs/promises';

import { getTablesWithReplicationModes, REPLICATION_MODE } from '../../config/index.js';
import { exec } from '../../shared/exec.js';
import { logger } from '../../shared/logger.js';

export const BACKUP_FILENAME = './dump.pgsql';

export async function createBackup(configuration, dependencies = { exec: exec }) {
  logger.info('Start create Backup');
  let excludeOptions = [];
  const tablesToExcludeFromBackup = getTablesWithReplicationModes(configuration, [REPLICATION_MODE.INCREMENTAL, REPLICATION_MODE.INCREMENTAL_UPDATED_AT, REPLICATION_MODE.TO_EXCLUDE]);
  if (tablesToExcludeFromBackup.length > 0) {
    excludeOptions = tablesToExcludeFromBackup.reduce((excludeTablesOptions, tableName) => [...excludeTablesOptions, '--exclude-table', tableName], []);
  }

  // eslint-disable-next-line n/no-process-env
  const verboseOptions = process.env.NODE_ENV === 'test' ? [] : ['--verbose'];
  const compressOptions = configuration.PG_DUMP_COMPRESS_MODE ? ['--compress', configuration.PG_DUMP_COMPRESS_MODE] : [];

  const dumpOptions = [
    '--format', 'c',
    '--dbname', configuration.SOURCE_DATABASE_URL,
    '--no-owner',
    '--no-privileges',
    '--exclude-schema',
    'information_schema',
    '--exclude-schema', '\'^pg_*\'',
    '--file', BACKUP_FILENAME,
    ...compressOptions,
    ...verboseOptions,
    ...excludeOptions,
  ];
  logger.info('Backup will be created');

  await dependencies.exec('pg_dump', dumpOptions);
  const stats = await stat(BACKUP_FILENAME);

  logger.info(`End create Backup. Dump size : ${stats.size}`);
  return BACKUP_FILENAME;
}
