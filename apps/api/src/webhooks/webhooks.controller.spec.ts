import { UnauthorizedException, Logger } from '@nestjs/common';
import { WebhooksController } from './webhooks.controller';
import { GmailService } from '../gmail/gmail.service';
import { EmailParserService } from '../gmail/email-parser.service';
import { ApplicationsService } from '../applications/applications.service';

describe('WebhooksController', () => {
  let controller: WebhooksController;

  let gmailService: {
    getNewMessages: jest.Mock;
    commitHistoryId: jest.Mock;
  };

  let parser: {
    parse: jest.Mock;
  };

  let applicationsService: {
    processGmailMessage: jest.Mock;
  };

  const validToken = 'test-webhook-token';

  const createPushBody = (historyId = '300') => ({
    message: {
      data: Buffer.from(
        JSON.stringify({
          emailAddress: 'test@gmail.com',
          historyId,
        }),
      ).toString('base64'),
    },
  });

  const createEmail = (id: string) => ({
    id,
    from: 'company@example.com',
    subject: 'Application received',
    snippet: 'Your application was received',
    body: 'Your application was received',
  });

  beforeEach(() => {
    jest.clearAllMocks();

    process.env.WEBHOOK_TOKEN = validToken;

    gmailService = {
      getNewMessages: jest.fn(),
      commitHistoryId: jest.fn().mockResolvedValue(undefined),
    };

    parser = {
      parse: jest.fn().mockReturnValue({
        company: 'Example Company',
        position: 'Software Engineer',
      }),
    };

    applicationsService = {
      processGmailMessage: jest.fn().mockResolvedValue({
        duplicate: false,
        result: 'CREATED_APPLICATION',
        reason: 'New application detected',
      }),
    };

    controller = new WebhooksController(
      gmailService as unknown as GmailService,
      parser as unknown as EmailParserService,
      applicationsService as unknown as ApplicationsService,
    );

    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'debug').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    delete process.env.WEBHOOK_TOKEN;
    jest.restoreAllMocks();
  });

  describe('handleGmailPush', () => {
    it('processes messages and commits the cursor after success', async () => {
      const batch = {
        messages: [createEmail('message-1'), createEmail('message-2')],
        historyId: '300',
      };

      gmailService.getNewMessages.mockResolvedValue(batch);

      const result = await controller.handleGmailPush(
        createPushBody(),
        validToken,
      );

      expect(gmailService.getNewMessages).toHaveBeenCalledWith('300');
      expect(applicationsService.processGmailMessage).toHaveBeenCalledTimes(2);

      expect(gmailService.commitHistoryId).toHaveBeenCalledWith('300');

      expect(result).toEqual({ ok: true });
    });

    it('does not commit the cursor when message processing fails', async () => {
      gmailService.getNewMessages.mockResolvedValue({
        messages: [createEmail('message-1')],
        historyId: '300',
      });

      applicationsService.processGmailMessage.mockRejectedValue(
        new Error('Database unavailable'),
      );

      await expect(
        controller.handleGmailPush(createPushBody(), validToken),
      ).rejects.toThrow('Database unavailable');

      expect(gmailService.commitHistoryId).not.toHaveBeenCalled();
    });

    it('continues processing when a message is a duplicate', async () => {
      gmailService.getNewMessages.mockResolvedValue({
        messages: [createEmail('message-1'), createEmail('message-2')],
        historyId: '300',
      });

      applicationsService.processGmailMessage
        .mockResolvedValueOnce({
          duplicate: true,
          result: 'NO_CHANGE',
          reason: 'Already processed',
        })
        .mockResolvedValueOnce({
          duplicate: false,
          result: 'CREATED_APPLICATION',
          reason: 'New application detected',
        });

      await controller.handleGmailPush(createPushBody(), validToken);

      expect(applicationsService.processGmailMessage).toHaveBeenCalledTimes(2);
      expect(gmailService.commitHistoryId).toHaveBeenCalledWith('300');
    });

    it('rejects requests with an invalid token', async () => {
      await expect(
        controller.handleGmailPush(createPushBody(), 'invalid-token'),
      ).rejects.toThrow(UnauthorizedException);

      expect(gmailService.getNewMessages).not.toHaveBeenCalled();
      expect(applicationsService.processGmailMessage).not.toHaveBeenCalled();
      expect(gmailService.commitHistoryId).not.toHaveBeenCalled();
    });

    it('does not commit the cursor when parsing fails', async () => {
      gmailService.getNewMessages.mockResolvedValue({
        messages: [createEmail('message-1')],
        historyId: '300',
      });

      parser.parse.mockImplementation(() => {
        throw new Error('Parsing failed');
      });

      await expect(
        controller.handleGmailPush(createPushBody(), validToken),
      ).rejects.toThrow('Parsing failed');

      expect(applicationsService.processGmailMessage).not.toHaveBeenCalled();
      expect(gmailService.commitHistoryId).not.toHaveBeenCalled();
    });

    it('does not commit the cursor when processing returns undefined', async () => {
      gmailService.getNewMessages.mockResolvedValue({
        messages: [createEmail('message-1')],
        historyId: '300',
      });

      applicationsService.processGmailMessage.mockResolvedValue(undefined);

      await expect(
        controller.handleGmailPush(createPushBody(), validToken),
      ).rejects.toThrow();

      expect(gmailService.commitHistoryId).not.toHaveBeenCalled();
    });

    it('does not commit the cursor when Gmail synchronization fails', async () => {
      gmailService.getNewMessages.mockRejectedValue(
        new Error('Gmail API unavailable'),
      );

      await expect(
        controller.handleGmailPush(createPushBody(), validToken),
      ).rejects.toThrow('Gmail API unavailable');

      expect(applicationsService.processGmailMessage).not.toHaveBeenCalled();
      expect(gmailService.commitHistoryId).not.toHaveBeenCalled();
    });
    it('does not commit the cursor when a later message fails', async () => {
      const batch = {
        historyId: '300',
        messages: [
          {
            id: 'message-1',
            from: 'company@example.com',
            subject: 'Application 1',
            snippet: 'First application',
            body: 'First body',
          },
          {
            id: 'message-2',
            from: 'company@example.com',
            subject: 'Application 2',
            snippet: 'Second application',
            body: 'Second body',
          },
          {
            id: 'message-3',
            from: 'company@example.com',
            subject: 'Application 3',
            snippet: 'Third application',
            body: 'Third body',
          },
        ],
      };

      gmailService.getNewMessages.mockResolvedValue(batch);

      applicationsService.processGmailMessage
        .mockResolvedValueOnce({
          duplicate: false,
          result: 'CREATED_APPLICATION',
          reason: null,
        })
        .mockResolvedValueOnce({
          duplicate: false,
          result: 'CREATED_APPLICATION',
          reason: null,
        })
        .mockRejectedValueOnce(new Error('Database unavailable'));

      const body = {
        message: {
          data: Buffer.from(
            JSON.stringify({
              emailAddress: 'test@gmail.com',
              historyId: '300',
            }),
          ).toString('base64'),
        },
      };

      const token = process.env.WEBHOOK_TOKEN;
      await expect(controller.handleGmailPush(body, token)).rejects.toThrow(
        'Database unavailable',
      );

      expect(applicationsService.processGmailMessage).toHaveBeenCalledTimes(3);

      expect(gmailService.commitHistoryId).not.toHaveBeenCalled();
    });
  });
});
