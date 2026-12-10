
import { Logger } from '@nestjs/common';
import { Redis } from 'ioredis';
import { GmailService } from './gmail.service';

jest.mock('ioredis', () => ({
  Redis: jest.fn().mockImplementation(() => ({
    get: jest.fn(),
    set: jest.fn(),
  })),
}));

describe('GmailService', () => {
  let service: GmailService;
  let redis: {
    get: jest.Mock;
    set: jest.Mock;
  };

  const HISTORY_KEY = 'gmail:lastHistoryId';

  beforeEach(() => {
    jest.clearAllMocks();

    service = new GmailService();

    redis = (
      service as unknown as {
        redis: typeof redis;
      }
    ).redis;

    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    redis.get.mockResolvedValue(null);
    redis.set.mockResolvedValue('OK');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('commitHistoryId', () => {
    it('saves the historyId when no cursor exists', async () => {
      redis.get.mockResolvedValue(null);

      await service.commitHistoryId('100');

      expect(redis.get).toHaveBeenCalledWith(HISTORY_KEY);
      expect(redis.set).toHaveBeenCalledWith(HISTORY_KEY, '100');
    });

    it('updates the cursor when the new historyId is greater', async () => {
      redis.get.mockResolvedValue('100');

      await service.commitHistoryId('200');

      expect(redis.set).toHaveBeenCalledWith(HISTORY_KEY, '200');
    });

    it('does not update the cursor when the historyId is equal', async () => {
      redis.get.mockResolvedValue('100');

      await service.commitHistoryId('100');

      expect(redis.set).not.toHaveBeenCalled();
    });

    it('does not allow the cursor to move backwards', async () => {
      redis.get.mockResolvedValue('200');

      await service.commitHistoryId('100');

      expect(redis.set).not.toHaveBeenCalled();
    });

    it('compares large historyIds without losing numeric precision', async () => {
      redis.get.mockResolvedValue('90071992547409931234');

      await service.commitHistoryId('90071992547409931235');

      expect(redis.set).toHaveBeenCalledWith(
        HISTORY_KEY,
        '90071992547409931235',
      );
    });

    it('does not regress the cursor when two commits execute concurrently', async () => {
      let storedHistoryId = '100';

      redis.get.mockImplementation(async () => storedHistoryId);

      redis.set.mockImplementation(async (_key, value) => {
        storedHistoryId = value;
        return 'OK';
      });

      await Promise.all([
        service.commitHistoryId('200'),
        service.commitHistoryId('150'),
      ]);

      expect(BigInt(storedHistoryId)).toBe(200n);
    });
  });
});
