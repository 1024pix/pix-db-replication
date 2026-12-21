import { extractTranslationsKey } from '../../../../src/steps/learning-content/tables-mapping.js';
import { expect } from '../../../test-helper.js';

describe('Unit | Steps | learning-content | tables-mapping.js', function () {
  describe('#extractTranslationsKey', function () {
    it('should extract solutionToDisplay translation key into explicativeResponse', function () {
      // given
      const record = {
        key: 'challenge.id.solutionToDisplay',
        locale: 'fr',
        value: 'la solution à afficher',
        model: 'challenge',
        entityId: 'id',
        sourceEntityId: 'id',
      };

      // when
      const result = extractTranslationsKey(record);

      // then
      expect(result).to.equal('challenge.id.explicativeResponse');
    });
  });
});
