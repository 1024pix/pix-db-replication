import fs from 'fs';

import pg from 'pg';
import pgConnectionString from 'pg-connection-string';
const pgUrlParser = pgConnectionString.parse;

import { logger } from '../../../../src/shared/logger.js';
import * as backup from '../../../../src/steps/backup-restore/backup.js';
import * as steps from '../../../../src/steps/backup-restore/index.js';
import * as restore from '../../../../src/steps/backup-restore/restore.js';
import { catchErr, expect, sinon } from '../../../test-helper.js';
import { Database } from '../../../utils/database.js';
import { createBackupAndCreateEmptyDatabase, createAndFillDatabase } from '../../test-helper.js';

// CircleCI set up environment variables to access DB, so we need to read them here
const SOURCE_DATABASE_URL = process.env.SOURCE_DATABASE_URL || 'postgres://pix@localhost:5432/replication_source';
const TARGET_DATABASE_URL = process.env.TARGET_DATABASE_URL || 'postgres://pix@localhost:5432/replication_target';

describe('Integration | Steps | Backup restore | index.js', function () {
  describe('#backupAndRestore', function () {
    let sourceDatabase;
    let targetDatabase;
    let sourceDatabaseConfig;
    let targetDatabaseConfig;

    before(async function () {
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

    beforeEach(async function () {
      sourceDatabase = await Database.create(sourceDatabaseConfig);
      targetDatabase = await Database.create(targetDatabaseConfig);
    });

    afterEach(async function () {
      await sourceDatabase.dropDatabase();
      await targetDatabase.dropDatabase();
    });

    context('when configuration mention tables in incremental backup mode', function () {
      it('should backup and restore the database without answers, knowledge-elements & knowledge-element-snapshots', async function () {
        // given
        const configuration = {
          SOURCE_DATABASE_URL,
          TARGET_DATABASE_URL,
          DATABASE_URL: TARGET_DATABASE_URL,
          BACKUP_MODE: {
            'knowledge-elements': 'incremental',
            'knowledge-element-snapshots': 'incremental',
            answers: 'incremental',
          },
          PG_RESTORE_JOBS: 1,
          PG_DUMP_COMPRESS_MODE: 'gzip',
        };
        await createAndFillDatabase(sourceDatabase, sourceDatabaseConfig, { createTablesNotToBeImported: true });

        // when
        await steps.backupAndRestore(configuration);

        // then
        const restoredRowCount = parseInt(
          await targetDatabase.runSql(`SELECT COUNT(*) FROM ${targetDatabaseConfig.tableName}`),
        );
        expect(restoredRowCount).to.equal(targetDatabaseConfig.tableRowCount);

        const isAnswersRestored = parseInt(
          await targetDatabase.runSql(
            "SELECT  COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'answers'",
          ),
        );
        expect(isAnswersRestored).to.equal(0);

        // then
        const isKnowledgeElementsRestored = parseInt(
          await targetDatabase.runSql(
            "SELECT  COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'knowledge-elements'",
          ),
        );
        expect(isKnowledgeElementsRestored).to.equal(0);

        // then
        const isKnowledgeElementSnapshotsRestored = parseInt(
          await targetDatabase.runSql(
            "SELECT  COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'knowledge-element-snapshots'",
          ),
        );
        expect(isKnowledgeElementSnapshotsRestored).to.equal(0);
      });
    });

    context('when configuration exclude tables', function () {
      it('should backup and restore the database without answers, knowledge-elements & knowledge-element-snapshots', async function () {
        // given
        const configuration = {
          SOURCE_DATABASE_URL,
          TARGET_DATABASE_URL,
          DATABASE_URL: TARGET_DATABASE_URL,
          BACKUP_MODE: {
            'knowledge-elements': 'none',
            'knowledge-element-snapshots': 'none',
            answers: 'none',
          },
          PG_RESTORE_JOBS: 1,
        };
        await createAndFillDatabase(sourceDatabase, sourceDatabaseConfig, { createTablesNotToBeImported: true });

        // when
        await steps.backupAndRestore(configuration);

        // then
        const restoredRowCount = parseInt(
          await targetDatabase.runSql(`SELECT COUNT(*) FROM ${targetDatabaseConfig.tableName}`),
        );
        expect(restoredRowCount).to.equal(targetDatabaseConfig.tableRowCount);

        const isAnswersRestored = parseInt(
          await targetDatabase.runSql(
            "SELECT  COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'answers'",
          ),
        );
        expect(isAnswersRestored).to.equal(0);

        // then
        const isKnowledgeElementsRestored = parseInt(
          await targetDatabase.runSql(
            "SELECT  COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'knowledge-elements'",
          ),
        );
        expect(isKnowledgeElementsRestored).to.equal(0);

        // then
        const isKnowledgeElementSnapshotsRestored = parseInt(
          await targetDatabase.runSql(
            "SELECT  COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'knowledge-element-snapshots'",
          ),
        );
        expect(isKnowledgeElementSnapshotsRestored).to.equal(0);
      });
    });

    context('When backup config table is not present', function () {
      it('should backup and restore the database with answers, knowledge-elements & knowledge-element-snapshots', async function () {
        // given
        const configuration = {
          SOURCE_DATABASE_URL,
          TARGET_DATABASE_URL,
          DATABASE_URL: TARGET_DATABASE_URL,
          BACKUP_MODE: {},
          PG_RESTORE_JOBS: 1,
        };
        await createAndFillDatabase(sourceDatabase, sourceDatabaseConfig, { createTablesNotToBeImported: true });

        // when
        await steps.backupAndRestore(configuration);

        // then
        const restoredRowCount = parseInt(
          await targetDatabase.runSql(`SELECT COUNT(*) FROM ${targetDatabaseConfig.tableName}`),
        );
        expect(restoredRowCount).to.equal(targetDatabaseConfig.tableRowCount);

        const isAnswersRestored = parseInt(
          await targetDatabase.runSql(
            "SELECT  COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'answers'",
          ),
        );
        expect(isAnswersRestored).to.equal(1);

        // then
        const isKnowledgeElementsRestored = parseInt(
          await targetDatabase.runSql(
            "SELECT  COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'knowledge-elements'",
          ),
        );
        expect(isKnowledgeElementsRestored).to.equal(1);

        // then
        const isKnowledgeElementSnapshotsRestored = parseInt(
          await targetDatabase.runSql(
            "SELECT  COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'knowledge-element-snapshots'",
          ),
        );
        expect(isKnowledgeElementSnapshotsRestored).to.equal(1);
      });
    });

    context('On specific tables, when restore is done incrementally (and not by backup)', function () {
      it('should preserve data', async function () {
        // given

        // Day 1
        await createAndFillDatabase(sourceDatabase, sourceDatabaseConfig, { createTablesNotToBeImported: true });
        const firstDayConfiguration = {
          SOURCE_DATABASE_URL,
          DATABASE_URL: targetDatabaseConfig.databaseUrl,
          BACKUP_MODE: {},
          PG_RESTORE_JOBS: 4,
        };
        await steps.backupAndRestore(firstDayConfiguration);

        const answersCountBefore = parseInt(await targetDatabase.runSql('SELECT COUNT(1) FROM answers'));
        expect(answersCountBefore).not.to.equal(0);

        const knowledgeElementsCountBefore = parseInt(
          await targetDatabase.runSql('SELECT COUNT(1) FROM "knowledge-elements"'),
        );
        expect(knowledgeElementsCountBefore).not.to.equal(0);

        const knowledgeElementSnapshotsCountBefore = parseInt(
          await targetDatabase.runSql('SELECT COUNT(1) FROM "knowledge-element-snapshots"'),
        );
        expect(knowledgeElementSnapshotsCountBefore).not.to.equal(0);

        await sourceDatabase.dropDatabase();

        // Day 2
        await sourceDatabase.createDatabase();
        await createAndFillDatabase(sourceDatabase, sourceDatabaseConfig, { createTablesNotToBeImported: true });

        // when
        const secondDayConfiguration = {
          SOURCE_DATABASE_URL,
          BACKUP_MODE: {
            'knowledge-elements': 'incremental',
            'knowledge-element-snapshots': 'incremental',
            answers: 'incremental',
          },
          DATABASE_URL: targetDatabase._databaseUrl,
          PG_RESTORE_JOBS: 4,
        };
        await steps.backupAndRestore(secondDayConfiguration);

        // then
        const answersCountAfter = parseInt(await targetDatabase.runSql('SELECT  COUNT(1) FROM answers'));
        expect(answersCountBefore).to.equal(answersCountAfter);

        // then
        const knowledgeElementsCountAfter = parseInt(
          await targetDatabase.runSql('SELECT COUNT(1) FROM "knowledge-elements"'),
        );
        expect(knowledgeElementsCountBefore).to.equal(knowledgeElementsCountAfter);

        // then
        const knowledgeElementSnapshotsCountAfter = parseInt(
          await targetDatabase.runSql('SELECT COUNT(1) FROM "knowledge-element-snapshots"'),
        );
        expect(knowledgeElementSnapshotsCountBefore).to.equal(knowledgeElementSnapshotsCountAfter);
      });

      it('should restore data on other tables', async function () {
        // Day 1

        // Source: fill database
        await createAndFillDatabase(sourceDatabase, sourceDatabaseConfig, {
          createTablesNotToBeImported: true,
          createForeignKeys: true,
        });

        // Target : backup and restore
        const firstDayTargetConfiguration = {
          SOURCE_DATABASE_URL,
          PG_RESTORE_JOBS: 4,
          DATABASE_URL: targetDatabase._databaseUrl,
          RESTORE_FK_CONSTRAINTS: 'true',
          BACKUP_MODE: {},
        };

        await steps.backupAndRestore(firstDayTargetConfiguration);

        const referencingCountBefore = parseInt(await targetDatabase.runSql('SELECT COUNT(1) FROM referencing'));
        expect(referencingCountBefore).not.to.equal(0);

        // Day 2

        // Source : add data
        await sourceDatabase.runSql(
          `INSERT INTO ${sourceDatabaseConfig.tableName}(id) VALUES(${sourceDatabaseConfig.tableRowCount + 1})`,
        );
        await sourceDatabase.runSql('INSERT INTO referencing (id) VALUES (3)');

        // Target : backup and restore
        const secondDayTargetConfiguration = {
          SOURCE_DATABASE_URL,
          PG_RESTORE_JOBS: 4,
          DATABASE_URL: targetDatabase._databaseUrl,
          RESTORE_FK_CONSTRAINTS: 'false',
          BACKUP_MODE: {
            'knowledge-elements': 'incremental',
            'knowledge-element-snapshots': 'incremental',
            answers: 'incremental',
          },
        };

        // when
        await steps.backupAndRestore(secondDayTargetConfiguration);

        // then
        const countAfter = parseInt(
          await targetDatabase.runSql(`SELECT COUNT(1) FROM ${sourceDatabaseConfig.tableName}`),
        );
        expect(countAfter).to.equal(sourceDatabaseConfig.tableRowCount + 1);

        const referencingCountAfter = parseInt(await targetDatabase.runSql('SELECT COUNT(1) FROM referencing'));
        expect(referencingCountAfter).to.equal(referencingCountBefore + 1);
      });
    });

    context('When tables are excluded from a pattern', function () {
      it('should not drop the tables', async function () {
        // given
        await targetDatabase.runSql('CREATE TABLE "data_test_1" (id int NOT NULL PRIMARY KEY, metric int not null)');
        await targetDatabase.runSql('INSERT INTO "data_test_1" (id, metric) VALUES (1, 123)');
        await targetDatabase.runSql('CREATE TABLE "data_test_2" (id int NOT NULL PRIMARY KEY, metric int not null)');
        await targetDatabase.runSql('INSERT INTO "data_test_2" (id, metric) VALUES (1, 456)');
        await targetDatabase.runSql(
          'CREATE TABLE "table_with_data_inside" (id int NOT NULL PRIMARY KEY, metric int not null)',
        );
        await targetDatabase.runSql('INSERT INTO "table_with_data_inside" (id, metric) VALUES (1, 456)');
        await targetDatabase.runSql('CREATE TABLE "table_with_answers_inside" (id int NOT NULL PRIMARY KEY)');
        await targetDatabase.runSql('INSERT INTO "table_with_answers_inside" (id) VALUES (1)');

        // when
        await createAndFillDatabase(sourceDatabase, sourceDatabaseConfig, { createTablesNotToBeImported: true });
        const configuration = {
          SOURCE_DATABASE_URL,
          BACKUP_MODE: {
            'knowledge-elements': 'incremental',
            'knowledge-element-snapshots': 'incremental',
            answers: 'incremental',
            'data_*': 'none',
          },
          DATABASE_URL: targetDatabase._databaseUrl,
          PG_RESTORE_JOBS: 4,
        };
        await steps.backupAndRestore(configuration);

        // then
        const dataTest1Count = parseInt(await targetDatabase.runSql('SELECT COUNT(1) FROM "data_test_1"'));
        expect(dataTest1Count).to.equal(1);

        const dataTest2Count = parseInt(await targetDatabase.runSql('SELECT COUNT(1) FROM "data_test_2"'));
        expect(dataTest2Count).to.equal(1);

        const tableWithDataInsideCount = parseInt(
          await targetDatabase.runSql(
            "SELECT COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'table_with_data_inside'",
          ),
        );
        expect(tableWithDataInsideCount).to.equal(0);

        const tableWithAnswersInsideCount = parseInt(
          await targetDatabase.runSql(
            "SELECT COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'table_with_answers_inside'",
          ),
        );
        expect(tableWithAnswersInsideCount).to.equal(0);
      });
    });

    it('should not fail when database contains plpgsql source (pg functions)', async function () {
      // given

      // Day 1
      await createAndFillDatabase(sourceDatabase, sourceDatabaseConfig, { createTablesNotToBeImported: true });
      const firstDayTargetConfiguration = {
        SOURCE_DATABASE_URL,
        DATABASE_URL: targetDatabaseConfig.databaseUrl,
        BACKUP_MODE: {},
        PG_RESTORE_JOBS: 4,
      };
      await steps.backupAndRestore(firstDayTargetConfiguration);
      await sourceDatabase.dropDatabase();

      // Day 2
      sourceDatabase = await Database.create(sourceDatabaseConfig);
      await createAndFillDatabase(sourceDatabase, sourceDatabaseConfig, {
        createTablesNotToBeImported: true,
        createFunction: true,
      });
      const secondDayTargetConfiguration = {
        SOURCE_DATABASE_URL,
        BACKUP_MODE: {
          'knowledge-elements': 'incremental',
          'knowledge-element-snapshots': 'incremental',
          answers: 'incremental',
        },
        DATABASE_URL: targetDatabase._databaseUrl,
        PG_RESTORE_JOBS: 4,
      };
      let result;

      try {
        await steps.backupAndRestore(secondDayTargetConfiguration);
      } catch (err) {
        result = err;
      }
      // when
      // then
      expect(result).not.instanceOf(Error);
    });

    it('should not fail when database contains custom views', async function () {
      // given

      // Day 1
      const firstDayTargetConfiguration = {
        SOURCE_DATABASE_URL,
        BACKUP_MODE: {},
        PG_RESTORE_JOBS: 4,
        DATABASE_URL: targetDatabase._databaseUrl,
      };
      await createAndFillDatabase(sourceDatabase, sourceDatabaseConfig, {
        createTablesNotToBeImported: true,
        createViews: true,
      });
      await steps.backupAndRestore(firstDayTargetConfiguration);

      // Day 2
      sourceDatabase = await Database.create(sourceDatabaseConfig);
      await createAndFillDatabase(sourceDatabase, sourceDatabaseConfig, {
        createTablesNotToBeImported: true,
        createViews: true,
      });
      const secondDayTargetConfiguration = {
        SOURCE_DATABASE_URL,
        BACKUP_MODE: {
          'knowledge-elements': 'incremental',
          'knowledge-element-snapshots': 'incremental',
          answers: 'incremental',
        },
        DATABASE_URL: targetDatabase._databaseUrl,
        PG_RESTORE_JOBS: 4,
      };
      let result;

      try {
        await steps.backupAndRestore(secondDayTargetConfiguration);
      } catch (err) {
        result = err;
      }
      // when
      // then
      expect(result).not.instanceOf(Error);
    });

    it('should cancel the drop on the server and release its locks when a lock is held longer than the timeout', async function () {
      // given
      const firstDayTargetConfiguration = {
        SOURCE_DATABASE_URL,
        BACKUP_MODE: {},
        PG_RESTORE_JOBS: 4,
        DATABASE_URL: targetDatabase._databaseUrl,
      };
      await createAndFillDatabase(sourceDatabase, sourceDatabaseConfig, { createTablesNotToBeImported: true });
      await steps.backupAndRestore(firstDayTargetConfiguration);

      sourceDatabase = await Database.create(sourceDatabaseConfig);
      await createAndFillDatabase(sourceDatabase, sourceDatabaseConfig, { createTablesNotToBeImported: true });
      const secondDayTargetConfiguration = {
        SOURCE_DATABASE_URL,
        BACKUP_MODE: { answers: 'incremental' },
        DATABASE_URL: targetDatabase._databaseUrl,
        DROP_TIMEOUT_MS: 1000,
        PG_RESTORE_JOBS: 4,
      };

      const lockHolder = new pg.Client(targetDatabase._databaseUrl);
      await lockHolder.connect();
      await lockHolder.query(`BEGIN; LOCK TABLE ${targetDatabaseConfig.tableName} IN ACCESS SHARE MODE`);

      sinon.stub(logger, 'error');

      try {
        // when
        const error = await catchErr(steps.backupAndRestore)(secondDayTargetConfiguration);

        // then
        expect(error).to.be.instanceOf(Error);
        expect(error.message).not.to.contain('timed out');
        const pendingDrops = await targetDatabase.runSql(
          "SELECT COUNT(*) FROM pg_stat_activity WHERE query ILIKE '%drop table%' AND pid <> pg_backend_pid()",
        );
        expect(pendingDrops).to.equal('0');
        expect(logger.error).to.have.been.calledWithMatch(
          { lock_holders: [sinon.match({ pid: lockHolder.processID, tables: targetDatabaseConfig.tableName })] },
          'Sessions holding locks on tables to drop',
        );
      } finally {
        await lockHolder.query('ROLLBACK');
        await lockHolder.end();
      }
    });
  });

  describe('#restoreBackup', function () {
    let databaseConfig;

    before(function () {
      const config = pgUrlParser(TARGET_DATABASE_URL);

      databaseConfig = {
        serverUrl: `postgres://${config.user}@${config.host}:${config.port}`,
        databaseName: config.database,
        tableName: 'test_table',
        tableRowCount: 100000,
      };

      databaseConfig.databaseUrl = `${databaseConfig.serverUrl}/${databaseConfig.databaseName}`;
    });

    context('according to environment variables', function () {
      context('table restoration', function () {
        context('with incremental mode', function () {
          let database;

          afterEach(function () {
            database.dropDatabase();
          });

          it('should not restore these tables', async function () {
            // given
            database = await Database.create(databaseConfig);
            const backupFile = await createBackupAndCreateEmptyDatabase(database, databaseConfig, {
              createTablesNotToBeImported: true,
            });
            const configuration = {
              BACKUP_MODE: {
                'knowledge-elements': 'incremental',
                'knowledge-element-snapshots': 'incremental',
                answers: 'incremental',
              },
              RESTORE_FK_CONSTRAINTS: 'false',
              PG_RESTORE_JOBS: 4,
            };

            // when
            await restore.restoreBackup({ backupFile, databaseUrl: databaseConfig.databaseUrl, configuration });

            // then
            const isAnswersRestored = parseInt(
              await database.runSql("SELECT  COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'answers'"),
            );
            expect(isAnswersRestored).to.equal(0);

            // then
            const isKnowledgeElementsRestored = parseInt(
              await database.runSql(
                "SELECT  COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'knowledge-elements'",
              ),
            );
            expect(isKnowledgeElementsRestored).to.equal(0);

            // then
            const isKnowledgeElementSnapshotsRestored = parseInt(
              await database.runSql(
                "SELECT  COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'knowledge-element-snapshots'",
              ),
            );
            expect(isKnowledgeElementSnapshotsRestored).to.equal(0);
          });

          it('should preserve data already present in these tables', async function () {
            // given
            database = await Database.create(databaseConfig);
            const backupFile = await createBackupAndCreateEmptyDatabase(database, databaseConfig, {
              createTablesNotToBeImported: true,
            });
            await database.runSql(
              'CREATE TABLE answers (id int NOT NULL PRIMARY KEY, "challengeId" CHARACTER VARYING(255) )',
            );
            await database.runSql('INSERT INTO answers (id, "challengeId") VALUES (42, \'existing\')');
            const configuration = {
              BACKUP_MODE: {
                'knowledge-elements': 'incremental',
                'knowledge-element-snapshots': 'incremental',
                answers: 'incremental',
              },
              RESTORE_FK_CONSTRAINTS: 'false',
              PG_RESTORE_JOBS: 4,
            };

            // when
            await restore.restoreBackup({ backupFile, databaseUrl: databaseConfig.databaseUrl, configuration });

            // then
            const answers = await database.runSql('SELECT id || \':\' || "challengeId" FROM answers');
            expect(answers).to.equal('42:existing');
          });
        });

        context('with none mode', function () {
          let database;

          afterEach(function () {
            database.dropDatabase();
          });

          it('should not restore these tables', async function () {
            // given
            database = await Database.create(databaseConfig);
            const backupFile = await createBackupAndCreateEmptyDatabase(database, databaseConfig, {
              createTablesNotToBeImported: true,
            });
            const configuration = {
              BACKUP_MODE: {
                'knowledge-elements': 'incremental',
                'knowledge-element-snapshots': 'incremental',
                answers: 'incremental',
              },
              RESTORE_FK_CONSTRAINTS: 'false',
              PG_RESTORE_JOBS: 4,
            };

            // when
            await restore.restoreBackup({ backupFile, databaseUrl: databaseConfig.databaseUrl, configuration });

            // then
            const isAnswersRestored = parseInt(
              await database.runSql("SELECT  COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'answers'"),
            );
            expect(isAnswersRestored).to.equal(0);

            // then
            const isKnowledgeElementsRestored = parseInt(
              await database.runSql(
                "SELECT  COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'knowledge-elements'",
              ),
            );
            expect(isKnowledgeElementsRestored).to.equal(0);

            // then
            const isKnowledgeElementSnapshotsRestored = parseInt(
              await database.runSql(
                "SELECT  COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'knowledge-element-snapshots'",
              ),
            );
            expect(isKnowledgeElementSnapshotsRestored).to.equal(0);
          });
        });

        context('with default mode', function () {
          let database;

          afterEach(async function () {
            await database.dropDatabase();
          });

          it('does restore these tables', async function () {
            // given
            database = await Database.create(databaseConfig);
            const backupFile = await createBackupAndCreateEmptyDatabase(database, databaseConfig, {
              createTablesNotToBeImported: true,
            });
            const configuration = {
              BACKUP_MODE: {},
              RESTORE_FK_CONSTRAINTS: 'false',
              PG_RESTORE_JOBS: 4,
            };

            // when
            await restore.restoreBackup({ backupFile, databaseUrl: databaseConfig.databaseUrl, configuration });

            // then
            const isAnswersRestored = parseInt(
              await database.runSql("SELECT  COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'answers'"),
            );
            expect(isAnswersRestored).to.equal(1);

            // then
            const isKnowledgeElementsRestored = parseInt(
              await database.runSql(
                "SELECT  COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'knowledge-elements'",
              ),
            );
            expect(isKnowledgeElementsRestored).to.equal(1);

            // then
            const isKnowledgeElementSnapshotsRestored = parseInt(
              await database.runSql(
                "SELECT  COUNT(1) FROM information_schema.tables t WHERE t.table_name = 'knowledge-element-snapshots'",
              ),
            );
            expect(isKnowledgeElementSnapshotsRestored).to.equal(1);
          });
        });
      });

      context('foreign key constraints', function () {
        context('if enabled', function () {
          let database;

          afterEach(async function () {
            await database.dropDatabase();
          });

          it('should restore these constraints', async function () {
            // given
            database = await Database.create(databaseConfig);
            const backupFile = await createBackupAndCreateEmptyDatabase(database, databaseConfig, {
              createForeignKeys: true,
            });
            const configuration = { RESTORE_FK_CONSTRAINTS: 'true', PG_RESTORE_JOBS: 4 };

            // when
            await restore.restoreBackup({ backupFile, databaseUrl: databaseConfig.databaseUrl, configuration });

            // then
            const areForeignKeysRestored = parseInt(
              await database.runSql("SELECT COUNT(1) FROM pg_constraint pgc  WHERE pgc.contype = 'f'"),
            );
            expect(areForeignKeysRestored).to.equal(1);
          });
        });

        context('if disabled', function () {
          let database;

          afterEach(async function () {
            await database.dropDatabase();
          });

          it('should not restore keys constraints', async function () {
            // given
            database = await Database.create(databaseConfig);
            const backupFile = await createBackupAndCreateEmptyDatabase(database, databaseConfig, {
              createForeignKeys: true,
            });
            const configuration = { RESTORE_FK_CONSTRAINTS: 'false', PG_RESTORE_JOBS: 4 };

            // when
            await restore.restoreBackup({ backupFile, databaseUrl: databaseConfig.databaseUrl, configuration });

            // then
            const areForeignKeysRestored = parseInt(
              await database.runSql("SELECT COUNT(1) FROM pg_constraint pgc  WHERE pgc.contype = 'f'"),
            );
            expect(areForeignKeysRestored).to.equal(0);
          });

          it('should restore referencing table with data', async function () {
            // given
            const configuration = { RESTORE_FK_CONSTRAINTS: 'false', PG_RESTORE_JOBS: 4 };
            database = await Database.create(databaseConfig);
            const backupFile = await createBackupAndCreateEmptyDatabase(database, databaseConfig, {
              createForeignKeys: true,
            });

            // when
            await restore.restoreBackup({ backupFile, databaseUrl: databaseConfig.databaseUrl, configuration });

            // then
            const isAnswersRestored = parseInt(await database.runSql('SELECT COUNT(1) FROM referencing'));
            expect(isAnswersRestored).to.equal(2);
          });

          it('should restore referenced table with data', async function () {
            // given
            const configuration = { RESTORE_FK_CONSTRAINTS: 'false', PG_RESTORE_JOBS: 4 };
            database = await Database.create(databaseConfig);
            const backupFile = await createBackupAndCreateEmptyDatabase(database, databaseConfig, {
              createForeignKeys: true,
            });

            // when
            await restore.restoreBackup({ backupFile, databaseUrl: databaseConfig.databaseUrl, configuration });

            // then
            const isAnswersRestored = parseInt(
              await database.runSql(`SELECT COUNT(1) FROM ${databaseConfig.tableName} `),
            );
            expect(isAnswersRestored).to.equal(databaseConfig.tableRowCount);
          });
        });
      });
    });

    context('authentication-methods password masking', function () {
      let database;

      afterEach(async function () {
        await database.dropDatabase();
      });

      it('should mask PIX passwords during restore', async function () {
        // given
        database = await Database.create(databaseConfig);
        const backupFile = await createBackupAndCreateEmptyDatabase(database, databaseConfig, {
          createTablesNotToBeImported: true,
        });
        const configuration = { BACKUP_MODE: {}, RESTORE_FK_CONSTRAINTS: 'false', PG_RESTORE_JOBS: 4 };

        // when
        await restore.restoreBackup({ backupFile, databaseUrl: databaseConfig.databaseUrl, configuration });

        // then
        const passwords = await database.runSql(
          'SELECT "authenticationComplement" ->> \'password\' FROM "authentication-methods" ORDER BY id',
        );
        expect(passwords).to.equal('$2a$05$\n$2a$05$');
      });

      it('should keep the other authenticationComplement fields unchanged', async function () {
        // given
        database = await Database.create(databaseConfig);
        await createAndFillDatabase(database, databaseConfig, { createTablesNotToBeImported: true });
        await database.runSql(
          'INSERT INTO "authentication-methods"(id, "identityProvider", "authenticationComplement") VALUES (3, \'PIX\', \'{"password":"$2a$05$hHah7.eUI87YP7NrkuZ9YO0/inHOD.JxJoFvaGiZKfffBIdH00000","shouldChangePassword":true}\'::jsonb)',
        );
        const backupFile = await database.createBackup();
        await database.dropDatabase();
        await database.createDatabase();
        const configuration = { BACKUP_MODE: {}, RESTORE_FK_CONSTRAINTS: 'false', PG_RESTORE_JOBS: 4 };

        // when
        await restore.restoreBackup({ backupFile, databaseUrl: databaseConfig.databaseUrl, configuration });

        // then
        const authenticationComplement = await database.runSql(
          'SELECT "authenticationComplement" FROM "authentication-methods" WHERE id = 3',
        );
        expect(JSON.parse(authenticationComplement)).to.deep.equal({ password: '$2a$05$', shouldChangePassword: true });
      });

      it('should not mask passwords of other identity providers', async function () {
        // given
        database = await Database.create(databaseConfig);
        await createAndFillDatabase(database, databaseConfig, { createTablesNotToBeImported: true });
        const otherProviderPassword = '$2a$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW';
        await database.runSql(
          `INSERT INTO "authentication-methods"(id, "identityProvider", "authenticationComplement") VALUES (3, 'OTHER', '{"password":"${otherProviderPassword}"}'::jsonb)`,
        );
        const backupFile = await database.createBackup();
        await database.dropDatabase();
        await database.createDatabase();
        const configuration = { BACKUP_MODE: {}, RESTORE_FK_CONSTRAINTS: 'false', PG_RESTORE_JOBS: 4 };

        // when
        await restore.restoreBackup({ backupFile, databaseUrl: databaseConfig.databaseUrl, configuration });

        // then
        const password = await database.runSql(
          'SELECT "authenticationComplement" ->> \'password\' FROM "authentication-methods" WHERE "identityProvider" = \'OTHER\'',
        );
        expect(password).to.equal(otherProviderPassword);
      });

      it('should not leave the masking trigger nor its function after restore', async function () {
        // given
        database = await Database.create(databaseConfig);
        const backupFile = await createBackupAndCreateEmptyDatabase(database, databaseConfig, {
          createTablesNotToBeImported: true,
        });
        const configuration = { BACKUP_MODE: {}, RESTORE_FK_CONSTRAINTS: 'false', PG_RESTORE_JOBS: 4 };

        // when
        await restore.restoreBackup({ backupFile, databaseUrl: databaseConfig.databaseUrl, configuration });

        // then
        const triggerCount = await database.runSql(
          'SELECT COUNT(*) FROM pg_trigger WHERE tgrelid = \'"authentication-methods"\'::regclass AND NOT tgisinternal',
        );
        const functionCount = await database.runSql(
          "SELECT COUNT(*) FROM pg_proc WHERE proname = 'mask_authentication_methods_password'",
        );
        expect(triggerCount).to.equal('0');
        expect(functionCount).to.equal('0');
      });

      it('should restore without masking when authentication-methods is not restored', async function () {
        // given
        database = await Database.create(databaseConfig);
        const backupFile = await createBackupAndCreateEmptyDatabase(database, databaseConfig, {
          createTablesNotToBeImported: true,
        });
        const configuration = {
          BACKUP_MODE: { 'authentication-methods': 'none' },
          RESTORE_FK_CONSTRAINTS: 'false',
          PG_RESTORE_JOBS: 4,
        };

        // when
        await restore.restoreBackup({ backupFile, databaseUrl: databaseConfig.databaseUrl, configuration });

        // then
        expect(await database.hasTable('authentication-methods')).to.be.false;
        expect(await database.hasTable(databaseConfig.tableName)).to.be.true;
      });
    });
  });

  describe('#createBackup', function () {
    let sourceDatabase;
    let sourceDatabaseConfig;

    before(async function () {
      const rawSourceDataBaseConfig = pgUrlParser(SOURCE_DATABASE_URL);

      sourceDatabaseConfig = {
        serverUrl: `postgres://${rawSourceDataBaseConfig.user}@${rawSourceDataBaseConfig.host}:${rawSourceDataBaseConfig.port}`,
        databaseName: rawSourceDataBaseConfig.database,
        tableName: 'test_table',
        tableRowCount: 100000,
      };

      sourceDatabaseConfig.databaseUrl = `${sourceDatabaseConfig.serverUrl}/${sourceDatabaseConfig.databaseName}`;

      sourceDatabase = await Database.create(sourceDatabaseConfig);
      await createAndFillDatabase(sourceDatabase, sourceDatabaseConfig, { createTablesNotToBeImported: true });
    });

    after(async function () {
      await sourceDatabase.dropDatabase();
    });

    it('should create a file', async function () {
      // given
      const configuration = {
        BACKUP_MODE: {
          'knowledge-elements': 'incremental',
          'knowledge-element-snapshots': 'incremental',
          answers: 'incremental',
        },
        SOURCE_DATABASE_URL,
      };

      // when
      const dumpFile = await backup.createBackup(configuration);
      const result = fs.existsSync(dumpFile);

      // then
      expect(result).to.be.true;
    });
  });
});
