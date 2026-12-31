import * as chai from 'chai';
const expect = chai.expect;
import chaiAsPromised from 'chai-as-promised';
chai.use(chaiAsPromised);
import pgConnectionString from 'pg-connection-string';
const pgUrlParser = pgConnectionString.parse;

import { Database } from '../../../utils/database.js';
import { createAndFillDatabase, createBackup } from '../../test-helper.js';

import { restoreBackup } from '../../../../src/steps/backup-restore/restore.js';
import { replicate } from '../../../../src/steps/incremental/incremental-max-id.js';

// CircleCI set up environment variables to access DB, so we need to read them here
// eslint-disable-next-line n/no-process-env
const SOURCE_DATABASE_URL = process.env.SOURCE_DATABASE_URL || 'postgres://pix@localhost:5432/replication_source';
// eslint-disable-next-line n/no-process-env
const TARGET_DATABASE_URL = process.env.TARGET_DATABASE_URL || 'postgres://pix@localhost:5432/replication_target';

describe('Integration | Steps | incremental | incremental-max-id.js', function() {

  describe('replicate', function() {

    let sourceDatabaseConfig;
    let targetDatabaseConfig;

    before(async function() {

      const rawSourceDataBaseConfig = pgUrlParser(SOURCE_DATABASE_URL);

      sourceDatabaseConfig = {
        serverUrl: `postgres://${rawSourceDataBaseConfig.user}@${rawSourceDataBaseConfig.host}:${rawSourceDataBaseConfig.port}`,
        databaseName: rawSourceDataBaseConfig.database,
        tableName: 'test_table',
        tableRowCount: 100000,
      };

      sourceDatabaseConfig.databaseUrl = `${sourceDatabaseConfig.serverUrl}/${sourceDatabaseConfig.databaseName}`;

      const rawTargetDataBaseConfig = pgUrlParser(TARGET_DATABASE_URL);

      targetDatabaseConfig = {
        serverUrl: `postgres://${rawSourceDataBaseConfig.user}@${rawTargetDataBaseConfig.host}:${rawTargetDataBaseConfig.port}`,
        databaseName: rawTargetDataBaseConfig.database,
        tableName: 'test_table',
        tableRowCount: 100000,
      };

      targetDatabaseConfig.databaseUrl = `${targetDatabaseConfig.serverUrl}/${targetDatabaseConfig.databaseName}`;

    });

    context('when incremental restore is enabled', function() {

      [
        {
          name: 'answers',
          errorMessage: 'answers table must not be empty on target database',
        },
        {
          name: 'knowledge-elements',
          errorMessage: 'knowledge-elements table must not be empty on target database',
        },
        {
          name: 'knowledge-element-snapshots',
          errorMessage: 'knowledge-element-snapshots table must not be empty on target database',
        },
      ].forEach(({ name, errorMessage }) => {
        it(`should throw if table ${name} is empty`, async function() {

          // given
          let sourceDatabase = await Database.create(sourceDatabaseConfig);
          const backupFile = await createBackup(sourceDatabase, sourceDatabaseConfig, { createTablesNotToBeImported: true });

          await Database.create(targetDatabaseConfig);

          // TODO: do not use production code to setup environment
          const firstDayConfiguration = { BACKUP_MODE: { [name]: 'none' }, RESTORE_FK_CONSTRAINTS: 'false', PG_RESTORE_JOBS: 4 };
          await restoreBackup({ backupFile, databaseUrl: targetDatabaseConfig.databaseUrl, configuration: firstDayConfiguration });

          // Day 2

          // given
          sourceDatabase = await Database.create(sourceDatabaseConfig);
          await createAndFillDatabase(sourceDatabase, sourceDatabaseConfig, { createTablesNotToBeImported: true });

          const targetDatabase = await Database.create(targetDatabaseConfig);
          await createAndFillDatabase(targetDatabase, targetDatabaseConfig, { createTablesNotToBeImported: true });
          await targetDatabase.runSql(`DELETE FROM "${name}"`);

          const configuration = { SOURCE_DATABASE_URL: SOURCE_DATABASE_URL, TARGET_DATABASE_URL: TARGET_DATABASE_URL };

          // when
          const promise = replicate(configuration, name);

          // then
          return expect(promise).to.be.rejectedWith(errorMessage);
        });
      });

      it('should copy all missing values', async function() {

        // given

        // Day 1
        let sourceDatabase = await Database.create(sourceDatabaseConfig);
        const backupFile = await createBackup(sourceDatabase, sourceDatabaseConfig, { createTablesNotToBeImported: true });

        const targetDatabase = await Database.create(targetDatabaseConfig);

        // TODO: do not use production code to setup environment
        const firstDayConfiguration = { BACKUP_MODE: {}, RESTORE_FK_CONSTRAINTS: 'false', PG_RESTORE_JOBS: 4 };
        await restoreBackup({ backupFile, databaseUrl: targetDatabaseConfig.databaseUrl, configuration: firstDayConfiguration });

        const answersCountBefore = parseInt(await targetDatabase.runSql('SELECT COUNT(1) FROM answers'));
        expect(answersCountBefore).not.to.equal(0);

        const knowledgeElementsCountBefore = parseInt(await targetDatabase.runSql('SELECT COUNT(1) FROM "knowledge-elements"'));
        expect(knowledgeElementsCountBefore).not.to.equal(0);

        const knowledgeElementSnapshotCountBefore = parseInt(await targetDatabase.runSql('SELECT COUNT(1) FROM "knowledge-element-snapshots"'));
        expect(knowledgeElementSnapshotCountBefore).not.to.equal(0);

        // Day 2

        // given
        sourceDatabase = await Database.create(sourceDatabaseConfig);
        await createAndFillDatabase(sourceDatabase, sourceDatabaseConfig, { createTablesNotToBeImported: true });
        await sourceDatabase.runSql('INSERT INTO answers (id, "challengeId") VALUES (2,2)');
        await sourceDatabase.runSql('INSERT INTO answers (id, "challengeId") VALUES (3,2)');
        await sourceDatabase.runSql('INSERT INTO "knowledge-elements"  (id, "userId", "createdAt") VALUES (2, 2, CURRENT_TIMESTAMP)');
        await sourceDatabase.runSql('INSERT INTO "knowledge-elements"  (id, "userId", "createdAt") VALUES (3, 2, CURRENT_TIMESTAMP)');
        await sourceDatabase.runSql('INSERT INTO "knowledge-element-snapshots"  (id, "userId", "snappedAt", "snapshot") VALUES (2, 2, CURRENT_TIMESTAMP, \'{"id": "3"}\'::jsonb)');
        await sourceDatabase.runSql('INSERT INTO "knowledge-element-snapshots"  (id, "userId", "snappedAt", "snapshot") VALUES (3, 2, CURRENT_TIMESTAMP, \'{"id": "3"}\'::jsonb)');

        // given
        const configuration = { SOURCE_DATABASE_URL: SOURCE_DATABASE_URL, TARGET_DATABASE_URL: TARGET_DATABASE_URL };

        // when
        for (const table of ['knowledge-elements', 'knowledge-element-snapshots', 'answers']) {
          await replicate(configuration, table);
        }

        // then
        const answersCount = await targetDatabase.runSql('SELECT  COUNT(1) FROM answers');
        const answersCountAfter = parseInt(answersCount);
        expect(answersCountAfter).to.equal(answersCountBefore + 2);

        // then
        const knowledgeElementsCount = await targetDatabase.runSql('SELECT COUNT(1) FROM "knowledge-elements"');
        const knowledgeElementsCountAfter = parseInt(knowledgeElementsCount);
        expect(knowledgeElementsCountAfter).to.equal(knowledgeElementsCountBefore + 2);

        // then
        const knowledgeElementSnpashotCount = await targetDatabase.runSql('SELECT COUNT(1) FROM "knowledge-element-snapshots"');
        const knowledgeElementSnpashotCountfter = parseInt(knowledgeElementSnpashotCount);
        expect(knowledgeElementSnpashotCountfter).to.equal(knowledgeElementSnapshotCountBefore + 2);
        // TODO: check the rows copied have matching IDs

      });

      it('should not expose database credentials when the copy fails', async function() {
        // given
        await Database.create(sourceDatabaseConfig);
        const targetDatabase = await Database.create(targetDatabaseConfig);
        await targetDatabase.runSql('CREATE TABLE items (id int NOT NULL PRIMARY KEY, label text)', 'INSERT INTO items VALUES (1, \'a\')');
        const sourceDatabaseUrlWithPassword = new URL(SOURCE_DATABASE_URL);
        sourceDatabaseUrlWithPassword.password = 'secret-password';

        // when
        const error = await replicate({ SOURCE_DATABASE_URL: sourceDatabaseUrlWithPassword.toString(), TARGET_DATABASE_URL }, 'items').catch((error) => error);

        // then
        expect(error.message).to.include('Command failed with exit code 1: psql \'postgres://*:*@');
        expect(error.message).not.to.include('secret-password');
      });

      it('should copy values unchanged even if they look like database credentials', async function() {
        // given
        const sourceDatabase = await Database.create(sourceDatabaseConfig);
        const targetDatabase = await Database.create(targetDatabaseConfig);
        for (const database of [sourceDatabase, targetDatabase]) {
          await database.runSql('CREATE TABLE items (id int NOT NULL PRIMARY KEY, label text)');
        }
        await sourceDatabase.runSql('INSERT INTO items VALUES (1, \'a\'), (2, \'postgres://alice:secret@host/db\')');
        await targetDatabase.runSql('INSERT INTO items VALUES (1, \'a\')');

        // when
        await replicate({ SOURCE_DATABASE_URL, TARGET_DATABASE_URL }, 'items');

        // then
        const isUnchanged = await targetDatabase.runSql('SELECT label = \'postgres://alice:secret@host/db\' FROM items WHERE id = 2');
        expect(isUnchanged).to.equal('t');
      });

    });

  });
});
