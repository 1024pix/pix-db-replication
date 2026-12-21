import { execStdOut } from '../../shared/exec.js';
import { logger } from '../../shared/logger.js';

// Any lock held on a table to drop blocks the DROP: log who holds them to find the culprit after a failure
export async function logLockHoldersOnTablesToDrop(databaseUrl, tableNamesForQuery) {
  const lockHolders = await execStdOut('psql', [
    databaseUrl,
    '--tuples-only',
    '--no-align',
    '--command',
    `
    select json_agg(holders) from (
      select l.pid, a.usename, a.application_name, a.backend_type, a.state, now() - a.xact_start as xact_age,
        string_agg(distinct l.mode, ', ') as modes, string_agg(distinct c.relname, ', ') as tables
      from pg_locks l
      join pg_class c on c.oid = l.relation
      join pg_namespace n on n.oid = c.relnamespace
      left join pg_stat_activity a on a.pid = l.pid
      where l.granted and l.pid <> pg_backend_pid() and n.nspname = 'public'
        and c.relkind in ('r', 'p') and c.relname !~ '^(${tableNamesForQuery})$'
      group by l.pid, a.usename, a.application_name, a.backend_type, a.state, a.xact_start
    ) holders;`,
  ]);
  logger.error({ lock_holders: JSON.parse(lockHolders || 'null') }, 'Sessions holding locks on tables to drop');
}
