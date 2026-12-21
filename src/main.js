import 'dotenv/config';
import Queue from 'bull';

import { configuration, jobOptions, repeatableJobOptions } from './config/index.js';
import { pgclientSetup } from './setup.js';
import { logger } from './shared/logger.js';
import * as steps from './steps/index.js';

const replicationQueue = _createQueue('Replication queue');
const learningContentReplicationQueue = _createQueue('Learning Content replication queue');
const incrementalReplicationQueue = _createQueue('Incremental replication queue');
const notificationQueue = _createQueue('Notification queue');

main().catch(async (error) => {
  logger.error(error);
  // oxlint-disable-next-line unicorn/no-process-exit
  process.exit(1);
});

async function main() {
  await pgclientSetup(configuration);

  replicationQueue.process(async function () {
    const results = await Promise.allSettled([steps.backupRestore(configuration), steps.incremental(configuration)]);

    const errors = results.filter(({ status }) => status === 'rejected').map(({ reason }) => reason);
    for (const error of errors) {
      logger.error(error);
    }
    if (errors.length > 0) throw errors[0];

    learningContentReplicationQueue.add({}, jobOptions);
  });

  learningContentReplicationQueue.process(async function () {
    logger.info('learningContent.run - Started');
    await steps.learningContent(configuration);
    logger.info('learningContent.run - Ended');
    notificationQueue.add({}, jobOptions);
  });

  notificationQueue.process(async function () {
    await steps.notification(configuration);
    logger.info('Import and enrichment done');
  });

  replicationQueue.add({}, repeatableJobOptions);

  await _setInterruptedJobsAsFailed();
}

async function _setInterruptedJobsAsFailed() {
  const promises = [
    replicationQueue,
    learningContentReplicationQueue,
    incrementalReplicationQueue,
    notificationQueue,
  ].map(async (queue) => {
    const activeJobs = await queue.getActive();

    for (const job of activeJobs) {
      await job.moveToFailed({ message: 'Move interrupted job in failed queue' }, true);
    }

    if (activeJobs.length === 0) {
      logger.info(`No active jobs to be marked as failed for queue ${queue.name}`);
    }
  });
  return Promise.all(promises);
}

async function _exitOnSignal(signal) {
  logger.info(`Received signal ${signal}.`);
  // oxlint-disable-next-line unicorn/no-process-exit
  process.exit(1);
}

process.on('uncaughtException', () => {
  _exitOnSignal('uncaughtException');
});
process.on('unhandledRejection', (reason, promise) => {
  logger.info('Unhandled Rejection at:', promise, 'reason:', reason);
  _exitOnSignal('unhandledRejection');
});
process.on('SIGTERM', () => {
  _exitOnSignal('SIGTERM');
});
process.on('SIGINT', () => {
  _exitOnSignal('SIGINT');
});

function _createQueue(name) {
  const queue = new Queue(name, configuration.REDIS_URL);
  _addQueueEventsListeners(queue);
  return queue;
}

function _addQueueEventsListeners(queue) {
  return queue
    .on('error', function (error) {
      logger.error(`Error in ${queue.name}: ${error}`);
    })
    .on('active', function (job) {
      logger.info(`Starting job in ${queue.name}: ${job.id}`);
    })
    .on('stalled', function (job) {
      logger.error(`Stalled job in ${queue.name}: ${job.id}`);
    })
    .on('completed', function (job) {
      const duration = job.finishedOn - job.processedOn;
      logger.info(`Completed job in ${queue.name}: ${job.id}. Duration:${duration}`);
    })
    .on('failed', function (job, err) {
      logger.error(
        `Failed job in ${queue.name}: ${job.id} ${err} (Number of attempts: ${job.attemptsMade}/${job.opts.attempts})`,
      );
    });
}
