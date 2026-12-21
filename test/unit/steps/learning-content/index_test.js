import * as learningContent from '../../../../src/steps/learning-content/index.js';
import { expect, sinon } from '../../../test-helper.js';

describe('Unit | Steps | learning-content | index.js', function () {
  describe('#run', function () {
    let learningContentRepository;
    let lcmsClient;

    beforeEach(async function () {
      const databaseConfig = {};
      async function* mockContent() {
        yield { type: 'areas', value: { id: 'recArea1', competenceIds: ['recCompetence'] } };
        yield {
          type: 'competences',
          value: { id: 'recCompetence', areaId: 'recArea1', skillIds: ['recSkill1'], origin: 'Pix' },
        };
      }
      learningContentRepository = {
        dropTable: sinon.stub(),
        createTable: sinon.stub(),
        saveLearningContent: sinon.stub(),
      };
      learningContentRepository.dropTable.resolves();
      learningContentRepository.createTable.resolves();
      learningContentRepository.saveLearningContent.resolves();
      lcmsClient = {
        streamLearningContent: sinon.stub().returns(mockContent()),
      };

      await learningContent.run(databaseConfig, {
        lcmsClient: lcmsClient,
        learningContentRepository: learningContentRepository,
      });
    });

    it('should fetch learning-content from LCMS', async function () {
      expect(lcmsClient.streamLearningContent).to.have.been.called;
    });

    it('should drop existing learning-content tables', async function () {
      expect(learningContentRepository.dropTable.callCount).to.equal(13);
      expect(learningContentRepository.dropTable).to.have.been.calledWith('frameworks');
      expect(learningContentRepository.dropTable).to.have.been.calledWith('areas');
      expect(learningContentRepository.dropTable).to.have.been.calledWith('attachments');
      expect(learningContentRepository.dropTable).to.have.been.calledWith('competences');
      expect(learningContentRepository.dropTable).to.have.been.calledWith('thematics');
      expect(learningContentRepository.dropTable).to.have.been.calledWith('tubes');
      expect(learningContentRepository.dropTable).to.have.been.calledWith('skills');
      expect(learningContentRepository.dropTable).to.have.been.calledWith('challenges');
      expect(learningContentRepository.dropTable).to.have.been.calledWith('courses');
      expect(learningContentRepository.dropTable).to.have.been.calledWith('tutorials');
      expect(learningContentRepository.dropTable).to.have.been.calledWith('missions');
      expect(learningContentRepository.dropTable).to.have.been.calledWith('learning-content-translations');
      expect(learningContentRepository.dropTable).to.have.been.calledWith('modules');
    });

    it('should create learning-content tables', async function () {
      expect(learningContentRepository.createTable.callCount).to.equal(13);
    });

    it('should insert learning-content data', async function () {
      expect(learningContentRepository.saveLearningContent.callCount).to.equal(2);
    });
  });
});
