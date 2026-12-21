import fs from 'node:fs';

import { getTablesWithReplicationModes, REPLICATION_MODE } from '../../config/index.js';
import { exec, execStdOut } from '../../shared/exec.js';
import { logger } from '../../shared/logger.js';
import { createPasswordMaskingTrigger, dropPasswordMaskingTrigger } from './password-masking.js';

const RESTORE_LIST_FILENAME = 'restore.list';

export async function restoreBackup({ backupFile, databaseUrl, configuration }) {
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
        await dropPasswordMaskingTrigger(databaseUrl);
      }
    }

  } finally {
    fs.unlinkSync(backupFile);
  }

  logger.info('Restore done');
}

async function writeListFileForReplication({ backupFile, configuration }) {
  const backupObjectList = await execStdOut('pg_restore', [backupFile, '-l']);
  const backupObjectLines = backupObjectList.split('\n');
  const filteredObjectLines = filterObjectLines(backupObjectLines, configuration);
  logger.info(`Writing list file for replication: ${filteredObjectLines.length} objects kept out of ${backupObjectLines.length}`);
  fs.writeFileSync(RESTORE_LIST_FILENAME, filteredObjectLines.join('\n'));
  return filteredObjectLines;
}

export function filterObjectLines(objectLines, configuration) {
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
