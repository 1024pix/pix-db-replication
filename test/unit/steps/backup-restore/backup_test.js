import { createBackup } from '../../../../src/steps/backup-restore/backup.js';
import { expect, sinon } from '../../../test-helper.js';

describe('Unit | steps | Backup restore | backup.js', function () {
  describe('#createBackup', function () {
    let execStub;

    beforeEach(function () {
      execStub = sinon.stub();
    });

    it('should use pg_dump to create a full backup', async function () {
      // given
      const configuration = {
        SOURCE_DATABASE_URL: 'postgresql://source.url',
        BACKUP_MODE: {},
      };

      // when
      const backupFilename = await createBackup(configuration, { exec: execStub });

      // then
      expect(execStub).to.have.been.calledWith('pg_dump', [
        '--format',
        'c',
        '--dbname',
        'postgresql://source.url',
        '--no-owner',
        '--no-privileges',
        '--exclude-schema',
        'information_schema',
        '--exclude-schema',
        "'^pg_*'",
        '--file',
        './dump.pgsql',
      ]);
      expect(backupFilename).to.equal('./dump.pgsql');
    });

    context('when answers, knowledge elements and knowledge element snapshots are restored incrementally', function () {
      it('should not backup answers, knowledge-elements and knowledge-element-snapshots tables', async function () {
        // given
        const configuration = {
          SOURCE_DATABASE_URL: 'postgresql://source.url',
          BACKUP_MODE: {
            'knowledge-elements': 'incremental',
            'knowledge-element-snapshots': 'incremental',
            answers: 'incremental',
          },
        };

        // when
        await createBackup(configuration, { exec: execStub });

        // then
        expect(execStub).to.have.been.calledWith('pg_dump', [
          '--format',
          'c',
          '--dbname',
          'postgresql://source.url',
          '--no-owner',
          '--no-privileges',
          '--exclude-schema',
          'information_schema',
          '--exclude-schema',
          "'^pg_*'",
          '--file',
          './dump.pgsql',
          '--exclude-table',
          'knowledge-elements',
          '--exclude-table',
          'knowledge-element-snapshots',
          '--exclude-table',
          'answers',
        ]);
      });
    });

    context('when answers, knowledge elements and knowledge element snapshots are not restored', function () {
      it('should not backup answers, knowledge-elements and knowledge-element-snapshots tables', async function () {
        // given
        const configuration = {
          SOURCE_DATABASE_URL: 'postgresql://source.url',
          BACKUP_MODE: { 'knowledge-elements': 'none', 'knowledge-element-snapshots': 'none', answers: 'none' },
        };

        // when
        await createBackup(configuration, { exec: execStub });

        // then
        expect(execStub).to.have.been.calledWith('pg_dump', [
          '--format',
          'c',
          '--dbname',
          'postgresql://source.url',
          '--no-owner',
          '--no-privileges',
          '--exclude-schema',
          'information_schema',
          '--exclude-schema',
          "'^pg_*'",
          '--file',
          './dump.pgsql',
          '--exclude-table',
          'knowledge-elements',
          '--exclude-table',
          'knowledge-element-snapshots',
          '--exclude-table',
          'answers',
        ]);
      });
    });
  });
});
