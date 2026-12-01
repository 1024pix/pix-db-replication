'use strict';

import { execa } from 'execa';
import { execStdOut, transform } from '../../exec.js';
import { logger } from '../../logger.js';
import { escapeSQLIdentifier } from './utils.js';

const UPDATED_AT_SAFETY_MARGIN = '1 hour';

async function getMaxUpdatedAt(databaseUrl, table) {
  const output = await execStdOut('psql', [
    databaseUrl,
    '--quiet',
    '--tuples-only',
    '--no-align',
    '--command', 'SET datestyle = ISO',
    '--command', `SELECT MAX("updatedAt"), MAX("updatedAt") FILTER (WHERE "updatedAt" <= now()) - interval '${UPDATED_AT_SAFETY_MARGIN}' FROM ${escapeSQLIdentifier(table)}`,
  ]);
  const [lastUpdatedAt, threshold] = output.split('|');
  return { lastUpdatedAt, threshold };
}

async function getColumns(databaseUrl, table) {
  return execStdOut('psql', [
    databaseUrl,
    '--tuples-only',
    '--no-align',
    '--command',
    `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${table.replace(/'/g, '\'\'')}' ORDER BY ordinal_position`,
  ]);
}

async function replicate(configuration, table) {
  const { lastUpdatedAt: lastUpdatedAtBeforeReplication, threshold } = await getMaxUpdatedAt(configuration.TARGET_DATABASE_URL, table);
  if (!lastUpdatedAtBeforeReplication) {
    throw new Error(`${table} table must not be empty on target database`);
  }

  const targetColumns = await getColumns(configuration.TARGET_DATABASE_URL, table);
  const sourceColumns = await getColumns(configuration.SOURCE_DATABASE_URL, table);
  if (targetColumns !== sourceColumns) {
    throw new Error(`${table} columns differ between source and target`);
  }
  const columns = targetColumns.split('\n').map(escapeSQLIdentifier);
  const tableIdentifier = escapeSQLIdentifier(table);

  const copyToStdOutArgs = [
    configuration.SOURCE_DATABASE_URL,
    '--command',
    `\\copy (SELECT * FROM ${tableIdentifier} WHERE "updatedAt" >= '${threshold}') to stdout`,
  ];
  const upsertFromStdInArgs = [
    configuration.TARGET_DATABASE_URL,
    '--single-transaction',
    '--set', 'ON_ERROR_STOP=on',
    '--command', `CREATE TEMP TABLE incremental_staging (LIKE ${tableIdentifier}) ON COMMIT DROP`,
    '--command', '\\copy incremental_staging from stdin',
    '--command', `INSERT INTO ${tableIdentifier} SELECT * FROM incremental_staging ON CONFLICT (id) DO UPDATE SET ${columns.map((column) => `${column} = EXCLUDED.${column}`).join(', ')}`,
  ];

  const subprocess = execa({ all: true })`psql ${upsertFromStdInArgs}`;
  const { stdout: upsertStdout } = await execa({
    stdin: 'ignore', stdout: [transform], stderr: 'inherit',
    buffer: false,
  })`psql ${copyToStdOutArgs}`
    .pipe(subprocess);

  const totalRecordsUpserted = parseInt(upsertStdout.match(/INSERT 0 (\d+)/)[1]);
  const { lastUpdatedAt: lastUpdatedAtAfterReplication } = await getMaxUpdatedAt(configuration.TARGET_DATABASE_URL, table);

  logger.info(
    {
      last_updated_at_before_replication: lastUpdatedAtBeforeReplication,
      last_updated_at_after_replication: lastUpdatedAtAfterReplication,
      total_records_upserted: totalRecordsUpserted,
      table_name: table,
    },
    `Total of ${table} upserted ` + totalRecordsUpserted,
  );
}

export {
  replicate,
};
