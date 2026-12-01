'use strict';

import { execa } from 'execa';
import { execStdOut, transform } from '../../exec.js';
import { logger } from '../../logger.js';
import { escapeSQLIdentifier } from './utils.js';

async function replicate(configuration, table) {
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

  const copyToStdOutArgs = [
    configuration.SOURCE_DATABASE_URL,
    '--command',
    `\\copy (SELECT * FROM ${escapeSQLIdentifier(table)} WHERE id > ${lastRecordIndexTargetBeforeReplication}) to stdout`,
  ];
  const copyFromStdInArgs = [
    configuration.TARGET_DATABASE_URL,
    '--command',
    `\\copy ${escapeSQLIdentifier(table)} from stdin`,
  ];

  const subprocess = execa({
    all: true, // join stdout and stderr
  }) `psql ${copyFromStdInArgs}`;
  const { stdout: copyStdout } = await execa({
    stdin: 'ignore', stdout: [transform], stderr: 'inherit',
    buffer: false, // disable execa's buffering otherwise it interferes with the transfer
  }) `psql ${copyToStdOutArgs}`
    .pipe(subprocess);

  logger.info(`${table} table copy returned: ` + copyStdout);

  const maxIdStrAfterReplication = await execStdOut('psql', [
    configuration.TARGET_DATABASE_URL,
    '--tuples-only',
    '--command',
    `SELECT MAX(id) FROM ${escapeSQLIdentifier(table)}`,
  ]);
  const lastRecordIndexTargetAfterReplication = parseInt(maxIdStrAfterReplication);

  logger.info(
    {
      last_record_index_after_replication: lastRecordIndexTargetAfterReplication,
      table_name: `${table}`,
    },
    `${table} last record index target after replication ` + lastRecordIndexTargetAfterReplication,
  );

  const totalRecordsReplicated = (lastRecordIndexTargetAfterReplication - lastRecordIndexTargetBeforeReplication);
  logger.info(
    {
      last_record_index_before_replication: lastRecordIndexTargetBeforeReplication,
      last_record_index_after_replication: lastRecordIndexTargetAfterReplication,
      total_records_replicated: totalRecordsReplicated,
      table_name: `${table}`,
    },
    `Total of ${table} imported ` + totalRecordsReplicated,
  );
}

export {
  replicate,
};
