import { getLearningContentChunks } from '../../../../src/steps/learning-content/learning-content-chunks.js';
import { expect } from '../../../test-helper.js';

describe('Unit | Steps | learning-content | learning-content-chunks.js', function () {
  describe('#getLearningContentChunks', function () {
    it('returns chunks of values of same type', async function () {
      // given
      const chunkSize = 2;
      const allValues = (async function* () {
        // smaller than chunk size
        yield { type: 'type1', value: 1 };

        // exact chunk size
        yield { type: 'type2', value: 2 };
        yield { type: 'type2', value: 3 };

        // more than one chunk
        yield { type: 'type3', value: 4 };
        yield { type: 'type3', value: 5 };
        yield { type: 'type3', value: 6 };

        // exactly two chunks
        yield { type: 'type4', value: 7 };
        yield { type: 'type4', value: 8 };
        yield { type: 'type4', value: 9 };
        yield { type: 'type4', value: 10 };

        // more than two chunks
        yield { type: 'type5', value: 11 };
        yield { type: 'type5', value: 12 };
        yield { type: 'type5', value: 13 };
        yield { type: 'type5', value: 14 };
        yield { type: 'type5', value: 15 };
      })();

      // when
      const chunks = [];
      for await (const chunk of getLearningContentChunks(allValues, chunkSize)) {
        chunks.push(chunk);
      }

      // then
      expect(chunks).to.deep.equal([
        { type: 'type1', values: [1] },
        { type: 'type2', values: [2, 3] },
        { type: 'type3', values: [4, 5] },
        { type: 'type3', values: [6] },
        { type: 'type4', values: [7, 8] },
        { type: 'type4', values: [9, 10] },
        { type: 'type5', values: [11, 12] },
        { type: 'type5', values: [13, 14] },
        { type: 'type5', values: [15] },
      ]);
    });
  });
});
