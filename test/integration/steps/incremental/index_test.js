import * as chai from 'chai';
const expect = chai.expect;
import pgConnectionString from 'pg-connection-string';
const pgUrlParser = pgConnectionString.parse;

import { run } from '../../../../src/steps/incremental/index.js';
import { Database } from '../../../utils/database.js';
import { createAndFillDatabase } from '../../test-helper.js';

const SOURCE_DATABASE_URL = process.env.SOURCE_DATABASE_URL || 'postgres://pix@localhost:5432/replication_source';
const TARGET_DATABASE_URL = process.env.TARGET_DATABASE_URL || 'postgres://pix@localhost:5432/replication_target';

function toDatabaseConfig(databaseUrl) {
  const { user, host, port, database } = pgUrlParser(databaseUrl);
  return {
    serverUrl: `postgres://${user}@${host}:${port}`,
    databaseName: database,
    tableName: 'test_table',
    tableRowCount: 100000,
  };
}

const sourceDatabaseConfig = toDatabaseConfig(SOURCE_DATABASE_URL);
const targetDatabaseConfig = toDatabaseConfig(TARGET_DATABASE_URL);

describe('Integration | Steps | incremental | index.js', function () {
  describe('run', function () {
    context('when incremental restore is disabled', function () {
      it('should not copy any values', async function () {
        // given
        const targetDatabase = await Database.create(targetDatabaseConfig);
        await createAndFillDatabase(targetDatabase, targetDatabaseConfig, { createTablesNotToBeImported: true });
        const knowledgeElementsCountBefore = parseInt(
          await targetDatabase.runSql('SELECT COUNT(1) FROM "knowledge-elements"'),
        );
        expect(knowledgeElementsCountBefore).not.to.equal(0);

        const configuration = {
          SOURCE_DATABASE_URL: SOURCE_DATABASE_URL,
          TARGET_DATABASE_URL: TARGET_DATABASE_URL,
          PG_RESTORE_JOBS: 4,
        };

        // when
        await run(configuration);

        // then
        const knowledgeElementsCountAfter = parseInt(
          await targetDatabase.runSql('SELECT COUNT(1) FROM "knowledge-elements"'),
        );
        expect(knowledgeElementsCountAfter).to.equal(knowledgeElementsCountBefore);
      });
    });

    context('when incremental and incremental-updated-at restores are enabled', function () {
      it('should replicate each table with its own mode', async function () {
        // given
        const sourceDatabase = await Database.create(sourceDatabaseConfig);
        const targetDatabase = await Database.create(targetDatabaseConfig);
        for (const database of [sourceDatabase, targetDatabase]) {
          await database.runSql(
            'CREATE TABLE logs (id int NOT NULL PRIMARY KEY)',
            'CREATE TABLE items (id int NOT NULL PRIMARY KEY, label varchar(255), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL)',
          );
        }
        await sourceDatabase.runSql(
          'INSERT INTO logs VALUES (1), (2)',
          "INSERT INTO items VALUES (1, 'a-modified', '2026-01-02')",
        );
        await targetDatabase.runSql('INSERT INTO logs VALUES (1)', "INSERT INTO items VALUES (1, 'a', '2026-01-01')");

        const configuration = {
          BACKUP_MODE: { logs: 'incremental', items: 'incremental-updated-at' },
          SOURCE_DATABASE_URL,
          TARGET_DATABASE_URL,
        };

        // when
        await run(configuration);

        // then
        expect(await targetDatabase.runSql('SELECT id FROM logs ORDER BY id')).to.equal('1\n2');
        expect(await targetDatabase.runSql('SELECT label FROM items')).to.equal('a-modified');
      });
    });
  });
});
