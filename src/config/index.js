import toPairs from 'lodash/toPairs.js';

import { extractConfigurationFromEnvironment } from './extract-configuration-from-environment.js';

export const configuration = extractConfigurationFromEnvironment();
const parisTimezone = 'Europe/Paris';

export const jobOptions = {
  attempts: configuration.MAX_ATTEMPT_NB,
  backoff: { type: 'exponential', delay: configuration.EXPONENTIAL_RETRY_DELAY },
};

export const repeatableJobOptions = {
  ...jobOptions,
  repeat: { cron: configuration.SCHEDULE, tz: parisTimezone },
};

export const REPLICATION_MODE = {
  INCREMENTAL: 'incremental',
  INCREMENTAL_UPDATED_AT: 'incremental-updated-at',
  TO_EXCLUDE: 'none',
};

export function getTablesWithReplicationModes(configuration, modes = []) {
  const tablePairs = toPairs(configuration.BACKUP_MODE);
  return tablePairs.filter(([_, mode]) => modes.includes(mode)).map(([tableName, _]) => tableName);
}

export function getTablesExcludedFromFullReplication(configuration) {
  return getTablesWithReplicationModes(configuration, [
    REPLICATION_MODE.INCREMENTAL,
    REPLICATION_MODE.INCREMENTAL_UPDATED_AT,
    REPLICATION_MODE.TO_EXCLUDE,
  ]);
}
