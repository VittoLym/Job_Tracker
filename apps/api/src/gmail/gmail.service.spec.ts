
import { Logger } from '@nestjs/common';
import { GmailService } from './gmail.service';

const mockHistoryList = jest.fn();
const mockMessagesList = jest.fn();
const mockMessagesGet = jest.fn();
const mockGetProfile = jest.fn();

jest.mock('googleapis', () => ({
  google: {
    auth: {
      OAuth2: jest.fn().mockImplementation(() => ({
        setCredentials: jest.fn(),
      })),
    },
    gmail: jest.fn(() => ({
      users: {
        getProfile: mockGetProfile,
        history: {
          list: mockHistoryList,
        },
        messages: {
          list: mockMessagesList,
          get: mockMessagesGet,
        },
      },
    })),
  },
}));

jest.mock('ioredis', () => ({
  Redis: jest.fn().mockImplementation(() => ({
    get: jest.fn(),
    eval: jest.fn(),
  })),
}));

describe('GmailService', () => {
  let service: GmailService;
  let redis: {
    get: jest.Mock;
    eval: jest.Mock;
  };

  let storedHistoryId: string | null;

  const HISTORY_KEY = 'gmail:lastHistoryId';

  beforeEach(() => {
    jest.clearAllMocks();

    storedHistoryId = null;

    service = new GmailService();

    redis = (service as unknown as { redis: typeof redis }).redis;

    redis.get.mockResolvedValue('100');

    mockHistoryList.mockReset();
    mockMessagesList.mockReset();
    mockMessagesGet.mockReset();

    mockGetProfile.mockResolvedValue({
      data: {
        historyId: '300',
      },
    });

    // Devuelve metadatos o contenido según el formato solicitado.
    mockMessagesGet.mockImplementation(
      ({ id, format }: { id: string; format: string }) => {
        if (format === 'metadata') {
          return Promise.resolve(createGmailMetadata());
        }

        return Promise.resolve(createGmailMessage(id));
      },
    );

    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    // Simula la ejecución atómica del script Lua.
    redis.eval.mockImplementation(
      (
        _script: string,
        _numKeys: number,
        _key: string,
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

  const createGmailMessage = (id: string) => ({
    data: {
      snippet: `Snippet ${id}`,
      payload: {
        headers: [
          { name: 'From', value: 'company@example.com' },
          { name: 'Subject', value: 'Application received' },
        ],
        body: {
          data: Buffer.from('Your application was received').toString(
            'base64',
          ),
        },
      },
    },
  });

  const createGmailMetadata = () => ({
    data: {
      internalDate: Date.now().toString(),
      labelIds: ['INBOX'],
      historyId: '200',
    },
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

  describe('getNewMessages', () => {
    it('performs a full INBOX sync when Gmail history has expired', async () => {
      mockHistoryList
        .mockRejectedValueOnce({
          response: { status: 404 },
        })
        .mockResolvedValue({
          data: {
            historyId: '300',
            history: [],
          },
        });

      mockMessagesList.mockResolvedValue({
        data: {
          messages: [{ id: 'message-1' }],
        },
      });

      const result = await service.getNewMessages('300');

      expect(mockHistoryList).toHaveBeenCalled();

      expect(mockMessagesList).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'me',
          labelIds: ['INBOX'],
          maxResults: 500,
          q: 'newer_than:2m',
        }),
      );

      expect(result.historyId).toBe('300');
      expect(result.messages).toHaveLength(1);
      expect(result.messages[0].id).toBe('message-1');
    });

    it('fetches all pages during full INBOX synchronization', async () => {
      mockHistoryList
        .mockRejectedValueOnce({
          response: { status: 404 },
        })
        .mockResolvedValue({
          data: {
            historyId: '300',
            history: [],
          },
        });

      mockMessagesList
        .mockResolvedValueOnce({
          data: {
            messages: [{ id: 'message-1' }],
            nextPageToken: 'next-page',
          },
        })
        .mockResolvedValueOnce({
          data: {
            messages: [{ id: 'message-2' }],
          },
        });

      const result = await service.getNewMessages('300');

      expect(mockMessagesList).toHaveBeenCalledTimes(2);

      expect(mockMessagesList).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          pageToken: 'next-page',
        }),
      );

      expect(result.messages).toHaveLength(2);

      expect(result.messages.map((message) => message.id)).toEqual(
        expect.arrayContaining(['message-1', 'message-2']),
      );
    });

    it('skips messages that no longer exist during full sync', async () => {
      mockHistoryList
        .mockRejectedValueOnce({
          response: { status: 404 },
        })
        .mockResolvedValue({
          data: {
            historyId: '300',
            history: [],
          },
        });

      mockMessagesList.mockResolvedValue({
        data: {
          messages: [{ id: 'message-1' }, { id: 'message-2' }],
        },
      });

      mockMessagesGet.mockImplementation(
        ({ id, format }: { id: string; format: string }) => {
          if (id === 'message-1' && format === 'metadata') {
            return Promise.reject({
              response: { status: 404 },
            });
          }

          if (format === 'metadata') {
            return Promise.resolve(createGmailMetadata());
          }

          return Promise.resolve(createGmailMessage(id));
        },
      );

      const result = await service.getNewMessages('300');

      expect(result.messages).toHaveLength(1);
      expect(result.messages[0].id).toBe('message-2');
    });

    it('propagates transient errors while fetching messages', async () => {
      const transientError = new Error('Gmail API unavailable');

      mockHistoryList
        .mockRejectedValueOnce({
          response: { status: 404 },
        })
        .mockResolvedValue({
          data: {
            historyId: '300',
            history: [],
          },
        });

      mockMessagesList.mockResolvedValue({
        data: {
          messages: [{ id: 'message-1' }],
        },
      });

      mockMessagesGet.mockImplementation(
        ({ id, format }: { id: string; format: string }) => {
          if (format === 'metadata') {
            return Promise.resolve(createGmailMetadata());
          }

          return Promise.reject(transientError);
        },
      );

      await expect(service.getNewMessages('300')).rejects.toThrow(
        'Gmail API unavailable',
      );
    });

    it('propagates errors when an INBOX pagination request fails', async () => {
      const paginationError = new Error('Pagination failed');

      mockHistoryList.mockRejectedValueOnce({
        response: { status: 404 },
      });

      mockMessagesList
        .mockResolvedValueOnce({
          data: {
            messages: [{ id: 'message-1' }],
            nextPageToken: 'next-page',
          },
        })
        .mockRejectedValueOnce(paginationError);

      await expect(service.getNewMessages('300')).rejects.toThrow(
        'Pagination failed',
      );

      expect(mockMessagesGet).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'message-1',
          format: 'metadata',
        }),
      );

      expect(mockMessagesGet).not.toHaveBeenCalledWith(
        expect.objectContaining({
          format: 'full',
        }),
      );
    });
  });

  it('returns the latest historyId provided by Gmail', async () => {
    mockHistoryList.mockResolvedValue({
      data: {
        historyId: '250',
        history: [
          {
            messagesAdded: [{ message: { id: 'message-1' } }],
          },
        ],
      },
    });

    const result = await service.getNewMessages('150');

    expect(result.historyId).toBe('250');
    expect(result.messages).toHaveLength(1);
  });

  it('uses the latest historyId after processing all history pages', async () => {
    mockHistoryList
      .mockResolvedValueOnce({
        data: {
          historyId: '200',
          nextPageToken: 'next-page',
          history: [
            {
              messagesAdded: [{ message: { id: 'message-1' } }],
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        data: {
          historyId: '250',
          history: [
            {
              messagesAdded: [{ message: { id: 'message-2' } }],
            },
          ],
        },
      });

    const result = await service.getNewMessages('150');

    expect(mockHistoryList).toHaveBeenCalledTimes(2);
    expect(result.historyId).toBe('250');
    expect(result.messages).toHaveLength(2);
  });
});
