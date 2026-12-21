import { getTablesExcludedFromFullReplication } from '../../config/index.js';
import { exec, execStdOut } from '../../shared/exec.js';
import { logger } from '../../shared/logger.js';
import { logLockHoldersOnTablesToDrop } from './lock-holders.js';

const DROP_CLIENT_TIMEOUT_MARGIN_MS = 30 * 1000;

export async function dropCurrentObjects(configuration) {
  const tablesToKeep = getTablesExcludedFromFullReplication(configuration);
  if (tablesToKeep.length > 0) {
    return dropCurrentObjectsExceptTables(configuration.DATABASE_URL, tablesToKeep, configuration.DROP_TIMEOUT_MS);
  } else
    return exec('psql', [
      configuration.DATABASE_URL,
      ' --echo-all',
      '--set',
      'ON_ERROR_STOP=on',
      '--command',
      'DROP OWNED BY CURRENT_USER CASCADE',
    ]);
}

async function execDropWithTimeout(databaseUrl, dropQuery, timeout) {
  return exec(
    'psql',
    [
      databaseUrl,
      '--set',
      'ON_ERROR_STOP=on',
      '--echo-all',
      '--command',
      `SET statement_timeout = ${timeout ?? 0}`,
      '--command',
      dropQuery,
    ],
    timeout && timeout + DROP_CLIENT_TIMEOUT_MARGIN_MS,
  );
}

async function dropCurrentObjectsExceptTables(databaseUrl, tableNames, timeout) {
  const tableNamesForQuery = tableNames
    .map((tableName) => (tableName.includes('*') ? `(${tableName.replace('*', '.*')})` : `(${tableName})`))
    .join('|');
  const dropTableQuery = await execStdOut('psql', [
    databaseUrl,
    '--tuples-only',
    '--command',
    `select string_agg('drop table "' || tablename || '" CASCADE', '; ') from pg_tables where schemaname = 'public' and tablename !~ '^(${tableNamesForQuery})$';`,
  ]);
  try {
    await execDropWithTimeout(databaseUrl, dropTableQuery, timeout);
  } catch (error) {
    await logLockHoldersOnTablesToDrop(databaseUrl, tableNamesForQuery).catch((logError) => logger.error(logError));
    throw error;
  }
  const dropEnumQuery = await execStdOut('psql', [
    databaseUrl,
    '--tuples-only',
    '--command',
    "select string_agg('drop type \"' || typname || '\"', '; ') from (select distinct t.typname from pg_type t join pg_enum e on t.oid = e.enumtypid join pg_namespace as n on t.typnamespace = n.oid where n.nspname = 'public') as typenames;",
  ]);
  await execDropWithTimeout(databaseUrl, dropEnumQuery, timeout);
  const dropViews = await execStdOut('psql', [
    databaseUrl,
    '--tuples-only',
    '--command',
    "select string_agg('drop view \"' || viewname || '\"', '; ') FROM pg_views where viewowner=current_user",
  ]);
  await execDropWithTimeout(databaseUrl, dropViews, timeout);
  const dropFunction = await execStdOut('psql', [
    databaseUrl,
    '--tuples-only',
    '--command',
    "select string_agg('drop function \"' || proname || '\"', '; ') FROM pg_proc pp INNER JOIN pg_roles pr ON pp.proowner = pr.oid WHERE pr.rolname = current_user ",
  ]);
  return execDropWithTimeout(databaseUrl, dropFunction, timeout);
}
