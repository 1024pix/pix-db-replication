'use strict';

import { getTablesWithReplicationModes, REPLICATION_MODE } from '../../config/index.js';
import { logger } from '../../shared/logger.js';
import * as incrementalMaxId from './incremental-max-id.js';
import * as incrementalUpdatedAt from './incremental-updated-at.js';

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

  for (const table of incrementalTables) {
    await incrementalMaxId.replicate(configuration, table);
  }

  for (const table of incrementalUpdatedAtTables) {
    await incrementalUpdatedAt.replicate(configuration, table);
  }

  logger.info('Incremental replication done');
}

export {
  run,
};
