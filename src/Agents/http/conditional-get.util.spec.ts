import {
  etagForViewVersion,
  ifModifiedSinceNotModified,
  ifNoneMatchSatisfied,
} from './conditional-get.util';

describe('conditional-get.util', () => {
  describe('etagForViewVersion', () => {
    it('formats weak etag from version', () => {
      expect(etagForViewVersion(3)).toBe('W/"v3"');
    });
  });

  describe('ifNoneMatchSatisfied', () => {
    it('matches exact etag', () => {
      expect(ifNoneMatchSatisfied('W/"v2"', 'W/"v2"')).toBe(true);
    });
    it('matches *', () => {
      expect(ifNoneMatchSatisfied('*', 'W/"v99"')).toBe(true);
    });
    it('parses comma-separated list', () => {
      expect(ifNoneMatchSatisfied('"x", W/"v1", "y"', 'W/"v1"')).toBe(true);
    });
    it('missing header is false', () => {
      expect(ifNoneMatchSatisfied(undefined, 'W/"v1"')).toBe(false);
    });
  });

  describe('ifModifiedSinceNotModified', () => {
    it('is true within same utc second', () => {
      const d = new Date('2026-04-29T12:00:00.050Z');
      const ims = d.toUTCString();
      expect(ifModifiedSinceNotModified(ims, d)).toBe(true);
    });
    it('is false without updatedAt', () => {
      expect(ifModifiedSinceNotModified('Wed, ...', undefined)).toBe(false);
    });
  });
});
