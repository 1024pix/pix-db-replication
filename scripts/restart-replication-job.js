import Queue from 'bull';

import { configuration, jobOptions } from '../src/config/index.js';

async function main() {
  const QUEUE_NAME = process.argv[2];
  const queue = new Queue(QUEUE_NAME, configuration.REDIS_URL);
  await queue.add({}, jobOptions);

  // oxlint-disable-next-line unicorn/no-process-exit
  process.exit(0);
}

main();
