import { execa } from 'execa';
import { execStdOut, withSanitizedCredentials } from '../../shared/exec.js';
import { logger } from '../../shared/logger.js';
import { escapeSQLIdentifier } from './utils.js';

const UPDATED_AT_SAFETY_MARGIN = '1 hour';

async function getMaxUpdatedAt(databaseUrl, table, updatedAtColumn) {
  const tableIdentifier = escapeSQLIdentifier(table);
  const output = await execStdOut('psql', [
    databaseUrl,
    '--quiet',
    '--tuples-only',
    '--no-align',
    '--command', 'SET datestyle = ISO',
    '--command', `SELECT (SELECT MAX(${updatedAtColumn}) FROM ${tableIdentifier}), (SELECT MAX(${updatedAtColumn}) FROM ${tableIdentifier} WHERE ${updatedAtColumn} <= now()) - interval '${UPDATED_AT_SAFETY_MARGIN}'`,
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

export async function replicate(configuration, table) {
  const targetColumns = await getColumns(configuration.TARGET_DATABASE_URL, table);
  if (!targetColumns) {
    throw new Error(`${table} table not found on target database`);
  }
  const sourceColumns = await getColumns(configuration.SOURCE_DATABASE_URL, table);
  if (targetColumns !== sourceColumns) {
    throw new Error(`${table} columns differ between source and target`);
  }
  const columnNames = targetColumns.split('\n');
  const updatedAtColumnNames = ['updatedAt', 'updated_at'].filter((name) => columnNames.includes(name));
  if (updatedAtColumnNames.length === 0) {
    throw new Error(`${table} has no updatedAt or updated_at column`);
  }
  if (updatedAtColumnNames.length > 1) {
    throw new Error(`${table} has both updatedAt and updated_at columns`);
  }
  const updatedAtColumn = escapeSQLIdentifier(updatedAtColumnNames[0]);
  const columns = columnNames.map(escapeSQLIdentifier);
  const tableIdentifier = escapeSQLIdentifier(table);

  logger.info(
    { table_name: table },
    `Start incremental by ${updatedAtColumn} for ${table}`,
  );

  const { lastUpdatedAt: lastUpdatedAtBeforeReplication, threshold } = await getMaxUpdatedAt(configuration.TARGET_DATABASE_URL, table, updatedAtColumn);
  if (!lastUpdatedAtBeforeReplication) {
    throw new Error(`${table} table must not be empty on target database`);
  }

  const copyToStdOutArgs = [
    configuration.SOURCE_DATABASE_URL,
    '--command',
    `\\copy (SELECT * FROM ${tableIdentifier} WHERE ${updatedAtColumn} >= '${threshold}') to stdout`,
  ];
  const upsertFromStdInArgs = [
    configuration.TARGET_DATABASE_URL,
    '--single-transaction',
    '--set', 'ON_ERROR_STOP=on',
    '--command', `CREATE TEMP TABLE incremental_staging (LIKE ${tableIdentifier}) ON COMMIT DROP`,
    '--command', '\\copy incremental_staging from stdin',
    '--command', `INSERT INTO ${tableIdentifier} SELECT * FROM incremental_staging ON CONFLICT (id) DO UPDATE SET ${columns.map((column) => `${column} = EXCLUDED.${column}`).join(', ')}`,
  ];

  const { stdout: upsertStdout } = await withSanitizedCredentials(() => {
    const subprocess = execa({ all: true })`psql ${upsertFromStdInArgs}`;
    return execa({
      stdin: 'ignore', stderr: 'inherit',
      buffer: false,
    })`psql ${copyToStdOutArgs}`
      .pipe(subprocess);
  });

  const totalRecordsUpserted = parseInt(upsertStdout.match(/INSERT 0 (\d+)/)[1]);
  const { lastUpdatedAt: lastUpdatedAtAfterReplication } = await getMaxUpdatedAt(configuration.TARGET_DATABASE_URL, table, updatedAtColumn);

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
