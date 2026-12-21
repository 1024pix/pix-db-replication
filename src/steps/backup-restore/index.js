'use strict';

import fs from 'node:fs';
import { stat } from 'node:fs/promises';

import { getTablesWithReplicationModes, REPLICATION_MODE } from '../../config/index.js';
import { exec, execStdOut } from '../../shared/exec.js';
import { logger } from '../../shared/logger.js';
import { startDroppingPageCache } from '../../page-cache.js';
import * as enrichment from './enrichment.js';

import { createViewForMissingTables } from './create-views-for-missing-tables.js';
import { logLockHoldersOnTablesToDrop } from './lock-holders.js';

const RESTORE_LIST_FILENAME = 'restore.list';
const BACKUP_FILENAME = './dump.pgsql';
const DROP_CLIENT_TIMEOUT_MARGIN_MS = 30 * 1000;

async function dropCurrentObjects(configuration) {
  const tablesToKeep = getTablesWithReplicationModes(configuration, [REPLICATION_MODE.INCREMENTAL, REPLICATION_MODE.INCREMENTAL_UPDATED_AT, REPLICATION_MODE.TO_EXCLUDE]);
  if (tablesToKeep.length > 0) {
    return dropCurrentObjectsExceptTables(configuration.DATABASE_URL, tablesToKeep, configuration.DROP_TIMEOUT_MS);
  }
  else return exec('psql', [configuration.DATABASE_URL, ' --echo-all', '--set', 'ON_ERROR_STOP=on', '--command', 'DROP OWNED BY CURRENT_USER CASCADE']);
}

async function execDropWithTimeout(databaseUrl, dropQuery, timeout) {
  return exec('psql', [
    databaseUrl,
    '--set', 'ON_ERROR_STOP=on',
    '--echo-all',
    '--command', `SET statement_timeout = ${timeout ?? 0}`,
    '--command', dropQuery,
  ], timeout && timeout + DROP_CLIENT_TIMEOUT_MARGIN_MS);
}

async function dropCurrentObjectsExceptTables(databaseUrl, tableNames, timeout) {
  const tableNamesForQuery = tableNames.map((tableName) => tableName.includes('*') ? `(${tableName.replace('*', '.*')})` : `(${tableName})`).join('|');
  const dropTableQuery = await execStdOut('psql', [databaseUrl, '--tuples-only', '--command', `select string_agg('drop table "' || tablename || '" CASCADE', '; ') from pg_tables where schemaname = 'public' and tablename !~ '^(${tableNamesForQuery})$';`]);
  try {
    await execDropWithTimeout(databaseUrl, dropTableQuery, timeout);
  } catch (error) {
    await logLockHoldersOnTablesToDrop(databaseUrl, tableNamesForQuery).catch((logError) => logger.error(logError));
    throw error;
  }
  const dropEnumQuery = await execStdOut('psql', [databaseUrl, '--tuples-only', '--command', 'select string_agg(\'drop type "\' || typname || \'"\', \'; \') from (select distinct t.typname from pg_type t join pg_enum e on t.oid = e.enumtypid join pg_namespace as n on t.typnamespace = n.oid where n.nspname = \'public\') as typenames;']);
  await execDropWithTimeout(databaseUrl, dropEnumQuery, timeout);
  const dropViews = await execStdOut('psql', [databaseUrl, '--tuples-only', '--command', 'select string_agg(\'drop view "\' || viewname || \'"\', \'; \') FROM pg_views where viewowner=current_user']);
  await execDropWithTimeout(databaseUrl, dropViews, timeout);
  const dropFunction = await execStdOut('psql', [databaseUrl, '--tuples-only', '--command', 'select string_agg(\'drop function "\' || proname || \'"\', \'; \') FROM pg_proc pp INNER JOIN pg_roles pr ON pp.proowner = pr.oid WHERE pr.rolname = current_user ']);
  return execDropWithTimeout(databaseUrl, dropFunction, timeout);
}

async function writeListFileForReplication({ backupFile, configuration }) {
  const backupObjectList = await execStdOut('pg_restore', [backupFile, '-l']);
  const backupObjectLines = backupObjectList.split('\n');
  const filteredObjectLines = filterObjectLines(backupObjectLines, configuration);
  logger.info(`Writing list file for replication: ${filteredObjectLines.length} objects kept out of ${backupObjectLines.length}`);
  fs.writeFileSync(RESTORE_LIST_FILENAME, filteredObjectLines.join('\n'));
  return filteredObjectLines;
}

async function createPasswordMaskingTrigger(databaseUrl) {
  await exec('psql', [databaseUrl, '--set', 'ON_ERROR_STOP=on',
    '--command', `CREATE FUNCTION mask_authentication_methods_password() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        NEW."authenticationComplement" := jsonb_set(NEW."authenticationComplement", '{password}', to_jsonb(substring((NEW."authenticationComplement" -> 'password')::text, 2, 7)));
        RETURN NEW;
      END
    $$`,
    '--command', 'CREATE TRIGGER mask_authentication_methods_password BEFORE INSERT ON "authentication-methods" FOR EACH ROW WHEN (NEW."identityProvider" = \'PIX\') EXECUTE FUNCTION mask_authentication_methods_password()',
  ]);
}

async function restoreBackup({ backupFile, databaseUrl, configuration }) {
  logger.info('Start restore');

  try {
    // eslint-disable-next-line n/no-process-env
    const verboseOptions = process.env.NODE_ENV === 'test' ? [] : ['--verbose'];
    const restoredObjectLines = await writeListFileForReplication({ backupFile, configuration });
    const restoreOptions = [
      ...verboseOptions,
      '--jobs', configuration.PG_RESTORE_JOBS,
      '--no-owner',
      '--use-list', RESTORE_LIST_FILENAME,
      `--dbname=${databaseUrl}`,
    ];
    await exec('pg_restore', [...restoreOptions, '--section=pre-data', backupFile]);
    const maskPasswords = restoredObjectLines.some((line) => line.includes(' TABLE DATA public authentication-methods '));
    if (maskPasswords) {
      await createPasswordMaskingTrigger(databaseUrl);
    }
    try {
      await exec('pg_restore', [...restoreOptions, '--section=data', '--section=post-data', backupFile]);
    } finally {
      if (maskPasswords) {
        await exec('psql', [databaseUrl, '--set', 'ON_ERROR_STOP=on', '--command', 'DROP FUNCTION IF EXISTS mask_authentication_methods_password() CASCADE']);
      }
    }

  } finally {
    fs.unlinkSync(backupFile);
  }

  logger.info('Restore done');
}

async function createBackup(configuration, dependencies = { exec: exec }) {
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

async function dropObjectAndRestoreBackup(backupFile, configuration) {
  logger.info('Start drop Objects AndRestoreBackup');
  await dropCurrentObjects(configuration);
  logger.info('End drop Objects AndRestoreBackup');

  logger.info('Start restore Backup');
  await restoreBackup({ backupFile, databaseUrl: configuration.DATABASE_URL, configuration });
  logger.info('End restore Backup');

  logger.info('Start create view');
  await createViewForMissingTables(configuration);
  logger.info('End create view');

}

async function addEnrichment(configuration) {
  try {
    logger.info('enrichment.add - Started');
    await enrichment.createIndexes(configuration);
    logger.info('enrichment.add - Ended');
  } catch (error) {
    logger.error(error);
    throw error;
  }
}

async function backupAndRestore(configuration) {
  const stopDroppingPageCache = startDroppingPageCache(BACKUP_FILENAME, configuration.PAGE_CACHE_DROP_INTERVAL_MS);
  try {
    const backup = await createBackup(configuration);
    await dropObjectAndRestoreBackup(backup, configuration);
  } finally {
    stopDroppingPageCache();
  }
}

async function fullReplicationAndEnrichment(configuration) {

  logger.info('Start import and enrichment');

  logger.info('Import data from API database');
  await backupAndRestore(configuration);

  logger.info('Enrich imported data');
  await addEnrichment(configuration);

}

function filterObjectLines(objectLines, configuration) {
  const patternsToFilter = [''];

  const restoreFkConstraints = configuration.RESTORE_FK_CONSTRAINTS === 'true';

  if (!restoreFkConstraints) {
    patternsToFilter.push('FK CONSTRAINT');
  }

  const tablesToFilterFromBackupRestore = getTablesWithReplicationModes(configuration, [REPLICATION_MODE.INCREMENTAL, REPLICATION_MODE.INCREMENTAL_UPDATED_AT, REPLICATION_MODE.TO_EXCLUDE]);

  // getFullObjectListMatchForTableName
  if (tablesToFilterFromBackupRestore.length > 0) {
    // matches objects that use - instead of _ in table name
    const prepareTableNameForRegex = (tableName) => tableName.split(/[-_]/).join('[-_]');
    const tableNamesForRegex = tablesToFilterFromBackupRestore.map(prepareTableNameForRegex);
    patternsToFilter.push(...tableNamesForRegex);
  }

  const patternToRegexMatcher = (pattern) => ` ${pattern} | ${pattern}_.*_seq | ${pattern}_.*_index `;
  const regexp = new RegExp(patternsToFilter.map(patternToRegexMatcher).join('|'));
  return objectLines.filter((line) => !regexp.test(line));
}

const run = fullReplicationAndEnrichment;

export {
  addEnrichment,
  backupAndRestore,
  createBackup,
  dropObjectAndRestoreBackup,
  run,
  getTablesWithReplicationModes,
  restoreBackup,
  filterObjectLines,
};
