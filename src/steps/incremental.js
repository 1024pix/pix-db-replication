'use strict';

import { execa } from 'execa';
import { execStdOut, transform } from '../exec.js';
import { getTablesWithReplicationModes, REPLICATION_MODE } from '../config/index.js';

import { logger } from '../logger.js';

const UPDATED_AT_SAFETY_MARGIN = '1 hour';

function escapeSQLIdentifier(identifier) {
  return `"${identifier.replace(/"/g, '""')}"`;
}

function _hasIncrementalTables(incrementalTables) {
  return incrementalTables.length > 0;
}

async function run(configuration) {
  const incrementalTables = getTablesWithReplicationModes(configuration, [REPLICATION_MODE.INCREMENTAL]);
  const incrementalUpdatedAtTables = getTablesWithReplicationModes(configuration, [REPLICATION_MODE.INCREMENTAL_UPDATED_AT]);
  if (!_hasIncrementalTables(incrementalTables) && !_hasIncrementalTables(incrementalUpdatedAtTables)) {
    logger.info('No incremental tables configured');
    return;
  }

  logger.info('Start incremental replication');

  // incremental by max(id)
  const tablesAndLastRecordIndex = [];
  for (const table of incrementalTables) {
    const req = `SELECT MAX(id) FROM "${table}"`;
    const maxIdStr = await execStdOut('psql', [configuration.TARGET_DATABASE_URL, '--tuples-only', '--command', req]);
    const lastRecordIndexTargetBeforeReplication = parseInt(maxIdStr);
    logger.info(
      {
        last_record_index_before_replication: lastRecordIndexTargetBeforeReplication,
        table_name: table,
      },
      `${table} last record index target ${lastRecordIndexTargetBeforeReplication}`,
    );

    if (isNaN(lastRecordIndexTargetBeforeReplication)) {
      throw new Error(`${table} table must not be empty on target database`);
    }

    tablesAndLastRecordIndex.push({
      name: table,
      lastRecordIndex: lastRecordIndexTargetBeforeReplication,
    });

  }

  logger.info('Start COPY FROM/TO through STDIN/OUT');

  for (const table of tablesAndLastRecordIndex) {
    const copyToStdOutArgs = [
      configuration.SOURCE_DATABASE_URL,
      '--command',
      `\\copy (SELECT * FROM ${escapeSQLIdentifier(table.name)} WHERE id > ${table.lastRecordIndex}) to stdout`,
    ];
    const copyFromStdInArgs = [
      configuration.TARGET_DATABASE_URL,
      '--command',
      `\\copy ${escapeSQLIdentifier(table.name)} from stdin`,
    ];

    const subprocess = execa({
      all: true, // join stdout and stderr
    }) `psql ${copyFromStdInArgs}`;
    const { stdout: copyStdout } = await execa({
      stdin: 'ignore', stdout: [transform], stderr: 'inherit',
      buffer: false, // disable execa's buffering otherwise it interferes with the transfer
    }) `psql ${copyToStdOutArgs}`
      .pipe(subprocess);

    logger.info(`${table.name} table copy returned: ` + copyStdout);

    const maxIdStrAfterReplication = await execStdOut('psql', [
      configuration.TARGET_DATABASE_URL,
      '--tuples-only',
      '--command',
      `SELECT MAX(id) FROM ${escapeSQLIdentifier(table.name)}`,
    ]);
    const lastRecordIndexTargetAfterReplication = parseInt(maxIdStrAfterReplication);

    logger.info(
      {
        last_record_index_after_replication: lastRecordIndexTargetAfterReplication,
        table_name: `${table.name}`,
      },
      `${table.name} last record index target after replication ` + lastRecordIndexTargetAfterReplication,
    );

    const totalRecordsReplicated = (lastRecordIndexTargetAfterReplication - table.lastRecordIndex);
    logger.info(
      {
        last_record_index_before_replication: table.lastRecordIndex,
        last_record_index_after_replication: lastRecordIndexTargetAfterReplication,
        total_records_replicated: totalRecordsReplicated,
        table_name: `${table.name}`,
      },
      `Total of ${table.name} imported ` + totalRecordsReplicated,
    );
  }

  // incremental by updated_at
  for (const table of incrementalUpdatedAtTables) {
    await replicateByUpdatedAt(configuration, table);
  }

  logger.info('Incremental replication done');
}

async function getMaxUpdatedAt(databaseUrl, table) {
  const output = await execStdOut('psql', [
    databaseUrl,
    '--quiet',
    '--tuples-only',
    '--no-align',
    '--command', 'SET datestyle = ISO',
    '--command', `SELECT MAX(updated_at), LEAST(MAX(updated_at), now()) - interval '${UPDATED_AT_SAFETY_MARGIN}' FROM ${escapeSQLIdentifier(table)}`,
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

async function replicateByUpdatedAt(configuration, table) {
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
    `\\copy (SELECT * FROM ${tableIdentifier} WHERE updated_at >= '${threshold}') to stdout`,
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
  run,
};
