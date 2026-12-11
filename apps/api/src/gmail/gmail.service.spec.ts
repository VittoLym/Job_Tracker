
import { Logger } from '@nestjs/common';
import { Redis } from 'ioredis';
import { GmailService } from './gmail.service';

jest.mock('ioredis', () => ({
  Redis: jest.fn().mockImplementation(() => ({
    eval: jest.fn(),
  })),
}));

describe('GmailService', () => {
  let service: GmailService;
  let redis: {
    eval: jest.Mock;
  };

  let storedHistoryId: string | null;

  const HISTORY_KEY = 'gmail:lastHistoryId';

  beforeEach(() => {
    jest.clearAllMocks();

    storedHistoryId = null;

    service = new GmailService();

    redis = (service as unknown as { redis: typeof redis }).redis;

    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    // Simula la ejecución atómica del script Lua.
    redis.eval.mockImplementation(
      async (
        _script: string,
        _numKeys: number,
        key: string,
        incoming: string,
      ) => {
        if (
          !storedHistoryId ||
          incoming.length > storedHistoryId.length ||
          (incoming.length === storedHistoryId.length &&
            incoming > storedHistoryId)
        ) {
          storedHistoryId = incoming;
          return 1;
        }

        return 0;
      },
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('commitHistoryId', () => {
    it('saves the historyId when no cursor exists', async () => {
      await service.commitHistoryId('100');

      expect(storedHistoryId).toBe('100');
      expect(redis.eval).toHaveBeenCalledWith(
        expect.any(String),
        1,
        HISTORY_KEY,
        '100',
      );
    });

    it('updates the cursor when the new historyId is greater', async () => {
      storedHistoryId = '100';

      await service.commitHistoryId('200');

      expect(storedHistoryId).toBe('200');
    });

    it('does not update the cursor when the historyId is equal', async () => {
      storedHistoryId = '100';

      await service.commitHistoryId('100');

      expect(storedHistoryId).toBe('100');
    });

    it('does not allow the cursor to move backwards', async () => {
      storedHistoryId = '200';

      await service.commitHistoryId('100');

      expect(storedHistoryId).toBe('200');
    });

    it('compares large historyIds without losing numeric precision', async () => {
      storedHistoryId = '90071992547409931234';

      await service.commitHistoryId('90071992547409931235');

      expect(storedHistoryId).toBe('90071992547409931235');
    });

    it('does not regress the cursor when two commits execute concurrently', async () => {
      storedHistoryId = '100';

      await Promise.all([
        service.commitHistoryId('200'),
        service.commitHistoryId('150'),
      ]);

      expect(storedHistoryId).toBe('200');
    });
  });
});
