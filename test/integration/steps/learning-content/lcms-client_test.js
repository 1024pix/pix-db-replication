import * as lcmsClient from '../../../../src/steps/learning-content/lcms-client.js';
import { expect, nock } from '../../../test-helper.js';

describe('Integration | Steps | learning-content | lcms-client.js', function () {
  describe('#getLatest', function () {
    let configuration;

    beforeEach(function () {
      const lcmsApiUrl = 'https://lcms-test.pix.fr/api';
      const lcmsApiKey = 'abcd';
      const lcmsOauth2ProxyBasicToken = 'abcd=';
      configuration = {
        LCMS_API_URL: lcmsApiUrl,
        LCMS_API_KEY: lcmsApiKey,
        LCMS_OAUTH2_PROXY_BASIC_TOKEN: lcmsOauth2ProxyBasicToken,
      };
      nock.disableNetConnect();
    });

    afterEach(function () {
      nock.cleanAll();
    });

    it('should call LCMS API to get learning content latest release', async function () {
      // given
      nock('https://lcms-test.pix.fr', {
        reqheaders: {
          'X-Api-Key': 'abcd',
          Authorization: 'Basic abcd=',
          client: 'pix-db-replication',
        },
      })
        .get('/api/replication-stream')
        .reply(200, '{"foo":1}\n{"bar":2}');

      // when
      const result = [];
      for await (const value of lcmsClient.streamLearningContent(configuration)) {
        result.push(value);
      }

      // then
      expect(result).to.deep.equal([{ foo: 1 }, { bar: 2 }]);
    });
  });
});
