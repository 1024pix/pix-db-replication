import * as bunyan from 'bunyan';
const repositoryName = 'pix-db-replication';
// oxlint-disable-next-line node/no-process-env
const loggedApplicationName = process.env.APP || repositoryName;
// oxlint-disable-next-line node/no-process-env
const isTest = process.env.NODE_ENV;

export const logger = bunyan.createLogger({
  name: loggedApplicationName,
  stream: process.stdout,
  level: isTest === 'test' ? 'fatal' : 'info',
});
