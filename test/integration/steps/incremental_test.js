import * as chai from 'chai';
const expect = chai.expect;
import chaiAsPromised from 'chai-as-promised';
chai.use(chaiAsPromised);
import pgConnectionString from 'pg-connection-string';
const pgUrlParser = pgConnectionString.parse;

import { Database } from '../../utils/database.js';
import { createAndFillDatabase, createBackup } from '../test-helper.js';

import { restoreBackup } from '../../../src/steps/backup-restore/index.js';
import { run } from '../../../src/steps/incremental.js';

// CircleCI set up environment variables to access DB, so we need to read them here
// eslint-disable-next-line n/no-process-env
const SOURCE_DATABASE_URL = process.env.SOURCE_DATABASE_URL || 'postgres://pix@localhost:5432/replication_source';
// eslint-disable-next-line n/no-process-env
const TARGET_DATABASE_URL = process.env.TARGET_DATABASE_URL || 'postgres://pix@localhost:5432/replication_target';

describe('Integration | Steps | incremental.js', function() {

  describe('run', function() {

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

    context('when incremental restore is disabled', function() {

      it('should not copy any values', async function() {

        // given
        const targetDatabase = await Database.create(targetDatabaseConfig);
        await createAndFillDatabase(targetDatabase, targetDatabaseConfig, { createTablesNotToBeImported: true });
        const knowledgeElementsCountBefore = parseInt(await targetDatabase.runSql('SELECT COUNT(1) FROM "knowledge-elements"'));
        expect(knowledgeElementsCountBefore).not.to.equal(0);

        const configuration = { SOURCE_DATABASE_URL: SOURCE_DATABASE_URL, TARGET_DATABASE_URL: TARGET_DATABASE_URL, PG_RESTORE_JOBS: 4 };

        // when
        await run(configuration);

        // then
        const knowledgeElementsCountAfter = parseInt(await targetDatabase.runSql('SELECT COUNT(1) FROM "knowledge-elements"'));
        expect(knowledgeElementsCountAfter).to.equal(knowledgeElementsCountBefore);

      });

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

          const configuration = { SOURCE_DATABASE_URL: SOURCE_DATABASE_URL,
            TARGET_DATABASE_URL: TARGET_DATABASE_URL,
            BACKUP_MODE: { [name]: 'incremental' },
            PG_RESTORE_JOBS: 4 };

          // when
          const promise = run(configuration);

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
        const configuration = {
          BACKUP_MODE: { 'knowledge-elements': 'incremental', 'knowledge-element-snapshots': 'incremental', 'answers': 'incremental' },
          SOURCE_DATABASE_URL: SOURCE_DATABASE_URL, TARGET_DATABASE_URL: TARGET_DATABASE_URL, PG_RESTORE_JOBS: 4,
        };

        // when
        await run(configuration);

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

    });

    context('when incremental-updated-at restore is enabled', function() {

      const configuration = {
        BACKUP_MODE: { items: 'incremental-updated-at' },
        SOURCE_DATABASE_URL, TARGET_DATABASE_URL,
      };
      const createItemsTable = 'CREATE TABLE items (id int NOT NULL PRIMARY KEY, label varchar(255), updated_at TIMESTAMP WITH TIME ZONE NOT NULL)';

      let sourceDatabase;
      let targetDatabase;

      beforeEach(async function() {
        sourceDatabase = await Database.create(sourceDatabaseConfig);
        targetDatabase = await Database.create(targetDatabaseConfig);
        await sourceDatabase.runSql(createItemsTable);
        await targetDatabase.runSql(createItemsTable);
      });

      it('should insert rows created in source since last replication', async function() {
        // given
        await sourceDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\'), (2, \'b\', \'2026-01-02\')');
        await targetDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\')');

        // when
        await run(configuration);

        // then
        const rows = await targetDatabase.runSql('SELECT id, label FROM items ORDER BY id');
        expect(rows).to.equal('1|a\n2|b');
      });

      it('should update rows modified in source since last replication', async function() {
        // given
        await sourceDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\'), (2, \'b-modified\', \'2026-01-03\')');
        await targetDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\'), (2, \'b\', \'2026-01-02\')');

        // when
        await run(configuration);

        // then
        const rows = await targetDatabase.runSql('SELECT id, label, updated_at = \'2026-01-03\' FROM items ORDER BY id');
        expect(rows).to.equal('1|a|f\n2|b-modified|t');
      });

      it('should not copy rows updated before last replication minus safety margin', async function() {
        // given
        await sourceDatabase.runSql('INSERT INTO items VALUES (1, \'a-not-replicated\', \'2026-01-01 22:59\'), (2, \'b-replicated\', \'2026-01-01 23:00\'), (3, \'c\', \'2026-01-02\')');
        await targetDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01 22:59\'), (2, \'b\', \'2026-01-01 23:00\'), (3, \'c\', \'2026-01-02\')');

        // when
        await run(configuration);

        // then
        const rows = await targetDatabase.runSql('SELECT id, label FROM items ORDER BY id');
        expect(rows).to.equal('1|a\n2|b-replicated\n3|c');
      });

      it('should still copy recent rows when target contains a row updated in the future', async function() {
        // given
        await sourceDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2099-01-01\'), (2, \'b-modified\', now())');
        await targetDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2099-01-01\'), (2, \'b\', \'2026-01-01\')');

        // when
        await run(configuration);

        // then
        const rows = await targetDatabase.runSql('SELECT id, label FROM items ORDER BY id');
        expect(rows).to.equal('1|a\n2|b-modified');
      });

      it('should throw if table is empty on target', async function() {
        // given
        await sourceDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\')');

        // when
        const promise = run(configuration);

        // then
        return expect(promise).to.be.rejectedWith('items table must not be empty on target database');
      });

      it('should throw if columns differ between source and target', async function() {
        // given
        await sourceDatabase.runSql('DROP TABLE items', 'CREATE TABLE items (id int NOT NULL PRIMARY KEY, updated_at TIMESTAMP WITH TIME ZONE NOT NULL, label varchar(255))');
        await sourceDatabase.runSql('INSERT INTO items VALUES (1, \'2026-01-01\', \'a\')');
        await targetDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\')');

        // when
        const promise = run(configuration);

        // then
        return expect(promise).to.be.rejectedWith('items columns differ between source and target');
      });

      it('should throw and leave target untouched if table has no primary key on target', async function() {
        // given
        await targetDatabase.runSql('ALTER TABLE items DROP CONSTRAINT items_pkey');
        await sourceDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\'), (2, \'b\', \'2026-01-02\')');
        await targetDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\')');

        // when
        const promise = run(configuration);

        // then
        await expect(promise).to.be.rejected;
        const rows = await targetDatabase.runSql('SELECT id, label FROM items ORDER BY id');
        expect(rows).to.equal('1|a');
      });

    });

  });
});
