'use strict';

import toPairs from 'lodash/toPairs.js';

import { runDBOperation } from '../../shared/database-helper.js';
import { logger } from '../../shared/logger.js';

async function createIndexes(configuration) {
  await runDBOperation(async (client) => {
    const tablesToNotBeEnriched = _getTablesToNotBeEnriched(configuration);
    if (!tablesToNotBeEnriched.includes('knowledge-elements')) {
      logger.info('CREATE INDEX "knowledge-elements_createdAt_idx" - Started');
      await client.query('CREATE INDEX "knowledge-elements_createdAt_idx" on "knowledge-elements" (cast("createdAt" AT TIME ZONE \'UTC+1\' as date) DESC)');
      logger.info('CREATE INDEX "knowledge-elements_createdAt_idx" - Ended');

    }
    if (!tablesToNotBeEnriched.includes('answers')) {
      logger.info('CREATE INDEX "answers_challengeId_idx" - Started');
      await client.query('CREATE INDEX "answers_challengeId_idx" on "answers" ("challengeId")');
      logger.info('CREATE INDEX "answers_challengeId_idx" - Ended');
    }
    if (!tablesToNotBeEnriched.includes('users')) {
      logger.info('CREATE INDEX "users_createdAt_idx" - Started');
      await client.query('CREATE INDEX "users_createdAt_idx" on "users" (cast("createdAt" AT TIME ZONE \'UTC+1\' as date) DESC)');
      logger.info('CREATE INDEX "users_createdAt_idx" - Ended');
    }
  }, configuration);
}

async function addEnrichment(configuration) {
  try {
    logger.info('enrichment.add - Started');
    await createIndexes(configuration);
    logger.info('enrichment.add - Ended');
  } catch (error) {
    logger.error(error);
    throw error;
  }
}

function _getTablesToNotBeEnriched(configuration) {
  const tablePairs = toPairs(configuration.BACKUP_MODE);
  return tablePairs
    .filter(([_, mode]) => mode === 'incremental' || mode === 'incremental-updated-at' || mode === 'none')
    .map(([tableName, _]) => tableName);
}

export {
  addEnrichment,
  createIndexes,
};
