import { logger } from '../../shared/logger.js';
import { NoLearningContentError } from './errors.js';
import * as lcmsClient from './lcms-client.js';
import { getLearningContentChunks } from './learning-content-chunks.js';
import * as learningContentRepository from './learning-content-repository.js';
import { getTableForType, tables } from './tables-mapping.js';

export async function run(
  configuration,
  dependencies = { learningContentRepository: learningContentRepository, lcmsClient: lcmsClient },
) {
  logger.info(`Learning content replication : tables ${tables.map((table) => table.name).join([', '])}`);

  try {
    for (const table of tables) {
      await dependencies.learningContentRepository.dropTable(table.name, configuration);
      await dependencies.learningContentRepository.createTable(table, configuration);
    }

    const learningContentStream = dependencies.lcmsClient.streamLearningContent(configuration);

    for await (const { type, values } of getLearningContentChunks(learningContentStream)) {
      const table = getTableForType(type);
      if (table === undefined) continue;

      await dependencies.learningContentRepository.saveLearningContent(table, values, configuration);
    }
  } catch (err) {
    logger.error({ err }, 'Error in learning content replication');
    throw new NoLearningContentError({ cause: err });
  }
}
