import { logger } from '../../shared/logger.js';
import { BACKUP_FILENAME, createBackup } from './backup.js';
import { createViewForMissingTables } from './create-views-for-missing-tables.js';
import { dropCurrentObjects } from './drop-objects.js';
import { addEnrichment } from './enrichment.js';
import { startDroppingPageCache } from './page-cache.js';
import { restoreBackup } from './restore.js';

export async function run(configuration) {

  logger.info('Start import and enrichment');

  logger.info('Import data from API database');
  await backupAndRestore(configuration);

  logger.info('Enrich imported data');
  await addEnrichment(configuration);

}

export async function backupAndRestore(configuration) {
  const stopDroppingPageCache = startDroppingPageCache(BACKUP_FILENAME, configuration.PAGE_CACHE_DROP_INTERVAL_MS);
  try {
    const backup = await createBackup(configuration);
    await dropObjectAndRestoreBackup(backup, configuration);
  } finally {
    stopDroppingPageCache();
  }
}

export async function dropObjectAndRestoreBackup(backupFile, configuration) {
  logger.info('Start drop Objects AndRestoreBackup');
  await dropCurrentObjects(configuration);
  logger.info('End drop Objects AndRestoreBackup');

  logger.info('Start restore Backup');
  await restoreBackup({ backupFile, databaseUrl: configuration.DATABASE_URL, configuration });
  logger.info('End restore Backup');

  logger.info('Start create view');
  await createViewForMissingTables(configuration);
  logger.info('End create view');

}
