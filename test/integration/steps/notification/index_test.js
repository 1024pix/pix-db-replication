import { expect, nock } from '../../../test-helper.js';
import { run } from '../../../../src/steps/notification/index.js';

describe('Integration | Steps | notification | index.js', function() {
  describe('run', function() {
    it('should call all notification urls and use auth token when provided', async function() {
      const configuration = {
        NOTIFICATIONS: [
          { url: 'http://example.net/webhook1' },
          { url: 'http://example.net/webhook2', token: 'mon-super-token' },
          { url: 'http://example.net/webhook3', token: 'mon-super-token', body: { 'key': 'value' } },
        ],
      };

      const scopeWebhook1 = nock('http://example.net')
        .post('/webhook1')
        .reply(200, {});

      const scopeWebhook2 = nock('http://example.net')
        .post('/webhook2')
        .matchHeader('Authorization', 'mon-super-token')
        .reply(200, {});

      const scopeWebhook3 = nock('http://example.net')
        .post('/webhook3', { key: 'value' })
        .matchHeader('Authorization', 'mon-super-token')
        .reply(200, {});

      await run(configuration);

      expect(scopeWebhook1.isDone()).to.be.true;
      expect(scopeWebhook2.isDone()).to.be.true;
      expect(scopeWebhook3.isDone()).to.be.true;
    });
  });
});
