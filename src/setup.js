import { execShell, exec } from './shared/exec.js';

// dbclient-fetch assumes $HOME/bin is in the PATH
async function setupPath() {
  await execShell('mkdir -p "$HOME/bin"');
  // oxlint-disable-next-line node/no-process-env
  process.env.PATH = process.env.HOME + '/bin:' + process.env.PATH;
}

function installPostgresClient(configuration) {
  return exec('dbclient-fetcher', [ 'pgsql', configuration.PG_CLIENT_VERSION ]);
}

export async function pgclientSetup(configuration) {
  // oxlint-disable-next-line node/no-process-env
  if (process.env.NODE_ENV === 'production') {
    await setupPath();
    await installPostgresClient(configuration);
  }
}
