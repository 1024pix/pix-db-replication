import sinon from 'sinon';
import * as chai from 'chai';
import sinonChai from 'sinon-chai';
chai.use(sinonChai);

afterEach(function() {
  sinon.restore();
});

/* eslint-disable mocha/no-exports */
export { default as axios } from 'axios';
export { default as nock } from 'nock';
export { default as sinon } from 'sinon';
export const { expect } = chai;

export function catchErr(promiseFn, ctx) {
  return async (...args) => {
    try {
      await promiseFn.call(ctx, ...args);
      return 'should have thrown an error';
    } catch (err) {
      return err;
    }
  };
}
