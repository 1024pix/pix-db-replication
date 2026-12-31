import * as chai from 'chai';
const expect = chai.expect;
import chaiAsPromised from 'chai-as-promised';
chai.use(chaiAsPromised);
import pgConnectionString from 'pg-connection-string';
const pgUrlParser = pgConnectionString.parse;

import { Database } from '../../../utils/database.js';

import { replicate } from '../../../../src/steps/incremental/incremental-updated-at.js';

// eslint-disable-next-line n/no-process-env
const SOURCE_DATABASE_URL = process.env.SOURCE_DATABASE_URL || 'postgres://pix@localhost:5432/replication_source';
// eslint-disable-next-line n/no-process-env
const TARGET_DATABASE_URL = process.env.TARGET_DATABASE_URL || 'postgres://pix@localhost:5432/replication_target';

function toDatabaseConfig(databaseUrl) {
  const { user, host, port, database } = pgUrlParser(databaseUrl);
  return { serverUrl: `postgres://${user}@${host}:${port}`, databaseName: database };
}

const sourceDatabaseConfig = toDatabaseConfig(SOURCE_DATABASE_URL);
const targetDatabaseConfig = toDatabaseConfig(TARGET_DATABASE_URL);

describe('Integration | Steps | incremental | incremental-updated-at.js', function() {

  describe('replicate', function() {

    const configuration = { SOURCE_DATABASE_URL, TARGET_DATABASE_URL };
    const createItemsTable = 'CREATE TABLE items (id int NOT NULL PRIMARY KEY, label varchar(255), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL)';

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
      await replicate(configuration, 'items');

      // then
      const rows = await targetDatabase.runSql('SELECT id, label FROM items ORDER BY id');
      expect(rows).to.equal('1|a\n2|b');
    });

    it('should replicate using updated_at column when table has no updatedAt column', async function() {
      // given
      for (const database of [sourceDatabase, targetDatabase]) {
        await database.runSql('ALTER TABLE items RENAME COLUMN "updatedAt" TO updated_at');
      }
      await sourceDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\'), (2, \'b-modified\', \'2026-01-03\'), (3, \'c\', \'2026-01-03\')');
      await targetDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\'), (2, \'b\', \'2026-01-02\')');

      // when
      await replicate(configuration, 'items');

      // then
      const rows = await targetDatabase.runSql('SELECT id, label FROM items ORDER BY id');
      expect(rows).to.equal('1|a\n2|b-modified\n3|c');
    });

    it('should throw if table has both updatedAt and updated_at columns', async function() {
      // given
      for (const database of [sourceDatabase, targetDatabase]) {
        await database.runSql('ALTER TABLE items ADD COLUMN updated_at TIMESTAMP WITH TIME ZONE');
      }

      // when
      const promise = replicate(configuration, 'items');

      // then
      return expect(promise).to.be.rejectedWith('items has both updatedAt and updated_at columns');
    });

    it('should throw if table does not exist on target', async function() {
      // when
      const promise = replicate(configuration, 'unknown');

      // then
      return expect(promise).to.be.rejectedWith('unknown table not found on target database');
    });

    it('should throw if table has neither updatedAt nor updated_at column', async function() {
      // given
      for (const database of [sourceDatabase, targetDatabase]) {
        await database.runSql('ALTER TABLE items DROP COLUMN "updatedAt"');
      }

      // when
      const promise = replicate(configuration, 'items');

      // then
      return expect(promise).to.be.rejectedWith('items has no updatedAt or updated_at column');
    });

    it('should copy values unchanged even if they look like database credentials', async function() {
      // given
      await sourceDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\'), (2, \'postgres://alice:secret@host/db\', \'2026-01-02\')');
      await targetDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\')');

      // when
      await replicate(configuration, 'items');

      // then
      const isUnchanged = await targetDatabase.runSql('SELECT label = \'postgres://alice:secret@host/db\' FROM items WHERE id = 2');
      expect(isUnchanged).to.equal('t');
    });

    it('should update rows modified in source since last replication', async function() {
      // given
      await sourceDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\'), (2, \'b-modified\', \'2026-01-03\')');
      await targetDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\'), (2, \'b\', \'2026-01-02\')');

      // when
      await replicate(configuration, 'items');

      // then
      const rows = await targetDatabase.runSql('SELECT id, label, "updatedAt" = \'2026-01-03\' FROM items ORDER BY id');
      expect(rows).to.equal('1|a|f\n2|b-modified|t');
    });

    it('should not copy rows updated before last replication minus safety margin', async function() {
      // given
      await sourceDatabase.runSql('INSERT INTO items VALUES (1, \'a-not-replicated\', \'2026-01-01 22:59\'), (2, \'b-replicated\', \'2026-01-01 23:00\'), (3, \'c\', \'2026-01-02\')');
      await targetDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01 22:59\'), (2, \'b\', \'2026-01-01 23:00\'), (3, \'c\', \'2026-01-02\')');

      // when
      await replicate(configuration, 'items');

      // then
      const rows = await targetDatabase.runSql('SELECT id, label FROM items ORDER BY id');
      expect(rows).to.equal('1|a\n2|b-replicated\n3|c');
    });

    it('should ignore rows updated in the future when computing last replication', async function() {
      // given
      await sourceDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2099-01-01\'), (2, \'b-modified\', now() - interval \'1 day\')');
      await targetDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2099-01-01\'), (2, \'b\', now() - interval \'2 days\')');

      // when
      await replicate(configuration, 'items');

      // then
      const rows = await targetDatabase.runSql('SELECT id, label FROM items ORDER BY id');
      expect(rows).to.equal('1|a\n2|b-modified');
    });

    it('should throw if table is empty on target', async function() {
      // given
      await sourceDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\')');

      // when
      const promise = replicate(configuration, 'items');

      // then
      return expect(promise).to.be.rejectedWith('items table must not be empty on target database');
    });

    it('should throw if columns differ between source and target', async function() {
      // given
      await sourceDatabase.runSql('DROP TABLE items', 'CREATE TABLE items (id int NOT NULL PRIMARY KEY, "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL, label varchar(255))');
      await sourceDatabase.runSql('INSERT INTO items VALUES (1, \'2026-01-01\', \'a\')');
      await targetDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\')');

      // when
      const promise = replicate(configuration, 'items');

      // then
      return expect(promise).to.be.rejectedWith('items columns differ between source and target');
    });

    it('should not expose database credentials when the upsert fails', async function() {
      // given
      await targetDatabase.runSql('ALTER TABLE items DROP CONSTRAINT items_pkey');
      await sourceDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\')');
      await targetDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\')');
      const targetDatabaseUrlWithPassword = new URL(TARGET_DATABASE_URL);
      targetDatabaseUrlWithPassword.password = 'secret-password';

      // when
      const error = await replicate({ SOURCE_DATABASE_URL, TARGET_DATABASE_URL: targetDatabaseUrlWithPassword.toString() }, 'items').catch((error) => error);

      // then
      expect(error.message).to.include('Command failed with exit code');
      expect(error.message).not.to.include('secret-password');
    });

    it('should throw and leave target untouched if table has no primary key on target', async function() {
      // given
      await targetDatabase.runSql('ALTER TABLE items DROP CONSTRAINT items_pkey');
      await sourceDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\'), (2, \'b\', \'2026-01-02\')');
      await targetDatabase.runSql('INSERT INTO items VALUES (1, \'a\', \'2026-01-01\')');

      // when
      const promise = replicate(configuration, 'items');

      // then
      await expect(promise).to.be.rejected;
      const rows = await targetDatabase.runSql('SELECT id, label FROM items ORDER BY id');
      expect(rows).to.equal('1|a');
    });

  });
});
