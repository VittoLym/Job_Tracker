import 'dotenv/config';
import { Injectable, Logger } from '@nestjs/common';
import { google, gmail_v1 } from 'googleapis';
import { Redis } from 'ioredis';

type GmailMessage = {
  id: string;
  from: string;
  subject: string;
  snippet: string;
  body: string;
};

type GmailSyncBatch = {
  messages: GmailMessage[];
  historyId: string;
};
@Injectable()
export class GmailService {
  private readonly logger = new Logger(GmailService.name);
  private readonly redis: Redis;
  constructor() {
    this.redis = new Redis({
      host: process.env.REDIS_HOST ?? 'localhost',
      port: Number(process.env.REDIS_PORT) || 6379,
    });
  }

  private getOAuthClient() {
    const oauth2Client = new google.auth.OAuth2(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      process.env.GOOGLE_REDIRECT_URI,
    );

    oauth2Client.setCredentials({
      refresh_token: process.env.GOOGLE_REFRESH_TOKEN,
    });

    return oauth2Client;
  }
  async watchInbox(): Promise<void> {
    const topicName = process.env.GMAIL_PUBSUB_TOPIC;
    if (!topicName) {
      this.logger.warn('GMAIL_PUBSUB_TOPIC is not set, skipping Gmail watch');
      return;
    }

    const auth = this.getOAuthClient();
    const gmail = google.gmail({ version: 'v1', auth });

    const res = await gmail.users.watch({
      userId: 'me',
      requestBody: {
        topicName,
        labelIds: ['INBOX'],
      },
    });
    const initialHistoryId = res.data.historyId?.toString();
    if (initialHistoryId) {
      const existingHistoryId = await this.redis.get('gmail:lastHistoryId');

      if (!existingHistoryId) {
        await this.redis.set('gmail:lastHistoryId', initialHistoryId);
      }
      this.logger.log('Gmail Watch activado correctamente');
    } else {
      this.logger.warn('No hay historyId guardado.');
    }
  }

  async getNewMessages(newHistoryId: string): Promise<GmailSyncBatch> {
    const lastHistoryId = await this.redis.get('gmail:lastHistoryId');

    if (!lastHistoryId) {
      throw new Error(
        'No existe lastHistoryId. Es necesario inicializar la sincronización.',
      );
    }

    // Notificación repetida o desordenada: no hay nada nuevo que leer.
    if (BigInt(newHistoryId) <= BigInt(lastHistoryId)) {
      this.logger.log(
        `Notificación ${newHistoryId} ya cubierta por ${lastHistoryId}`,
      );
      return { messages: [], historyId: lastHistoryId };
    }

    const auth = this.getOAuthClient();
    const gmail = google.gmail({ version: 'v1', auth });
    const messageIds = new Set<string>();
    let pageToken: string | undefined;
    let latestHistoryId = newHistoryId;

    try {
      do {
        const response = await gmail.users.history.list({
          userId: 'me',
          startHistoryId: lastHistoryId,
          historyTypes: ['messageAdded'],
          labelId: 'INBOX',
          pageToken,
        });

        if (response.data.historyId) {
          latestHistoryId = response.data.historyId;
        }

        for (const history of response.data.history ?? []) {
          for (const added of history.messagesAdded ?? []) {
            if (added.message?.id) {
              messageIds.add(added.message.id);
            }
          }
        }

        pageToken = response.data.nextPageToken ?? undefined;
      } while (pageToken);
    } catch (err) {
      if (this.isNotFound(err)) {
        this.logger.warn(
          `El historyId ${lastHistoryId} expiró. Se inicia una sincronización completa de INBOX.`,
        );

        return this.getInboxMessages(newHistoryId);
      }

      throw err;
    }

    const messages = await this.getMessagesByIds([...messageIds]);

    return {
      messages,
      historyId: latestHistoryId,
    };
  }

  async commitHistoryId(historyId: string): Promise<void> {
    const script = `
      local current = redis.call('GET', KEYS[1])
      local incoming = ARGV[1]

      if not current
        or #incoming > #current
        or (#incoming == #current and incoming > current) then
        redis.call('SET', KEYS[1], incoming)
        return 1
      end

      return 0
    `;

    const updated = await this.redis.eval(
      script,
      1,
      'gmail:lastHistoryId',
      historyId,
    );

    if (updated === 1) {
      this.logger.log(`HistoryId confirmado: ${historyId}`);
    }
  }

  private isNotFound(err: unknown): boolean {
    if (typeof err !== 'object' || err === null) {
      return false;
    }

    const error = err as Record<string, unknown>;
    const response = error['response'];

    const responseStatus =
      typeof response === 'object' && response !== null
        ? (response as Record<string, unknown>)['status']
        : undefined;

    return (
      error['code'] === 404 || error['status'] === 404 || responseStatus === 404
    );
  }

  async getMessage(
    messageId: string,
  ): Promise<{ from: string; subject: string; body: string; snippet: string }> {
    const auth = this.getOAuthClient();
    const gmail = google.gmail({ version: 'v1', auth });

    const msg = await gmail.users.messages.get({
      userId: 'me',
      id: messageId,
      format: 'full',
    });

    const headers = msg.data.payload?.headers ?? [];
    const from = headers.find((h) => h.name === 'From')?.value ?? '';
    const subject = headers.find((h) => h.name === 'Subject')?.value ?? '';
    const snippet = msg.data.snippet ?? '';

    // Extraer texto del body
    const body = this.extractBody(msg.data.payload);

    return { from, subject, body, snippet };
  }

  private extractBody(
    payload: gmail_v1.Schema$MessagePart | null | undefined,
  ): string {
    if (!payload) return '';

    // Buscar partes multipart.
    if (payload.parts) {
      // Priorizar text/plain.
      for (const part of payload.parts) {
        if (part.mimeType === 'text/plain' && part.body?.data) {
          return Buffer.from(part.body.data, 'base64').toString('utf-8');
        }

        // Buscar recursivamente en partes anidadas.
        if (part.parts) {
          const nested = this.extractBody(part);
          if (nested) return nested;
        }
      }

      // Fallback a text/html.
      for (const part of payload.parts) {
        if (part.mimeType === 'text/html' && part.body?.data) {
          const html = Buffer.from(part.body.data, 'base64').toString('utf-8');

          return html
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        }
      }
    }

    // Body directamente en el payload.
    if (payload.body?.data) {
      return Buffer.from(payload.body.data, 'base64').toString('utf-8');
    }

    return '';
  }

  private async getInboxMessages(historyId: string): Promise<GmailSyncBatch> {
    const auth = this.getOAuthClient();
    const gmail = google.gmail({ version: 'v1', auth });

    const messageIds = new Set<string>();
    let pageToken: string | undefined;

    do {
      const response = await gmail.users.messages.list({
        userId: 'me',
        labelIds: ['INBOX'],
        maxResults: 500,
        pageToken,
      });

      for (const message of response.data.messages ?? []) {
        if (message.id) {
          messageIds.add(message.id);
        }
      }

      pageToken = response.data.nextPageToken ?? undefined;
    } while (pageToken);

    this.logger.log(
      `Sincronización completa: ${messageIds.size} mensajes encontrados en INBOX`,
    );

    const messages = await this.getMessagesByIds([...messageIds]);

    return {
      messages,
      historyId,
    };
  }

  private async getMessagesByIds(ids: string[]): Promise<GmailMessage[]> {
    const messages: GmailMessage[] = [];
    const concurrency = 10;

    for (let i = 0; i < ids.length; i += concurrency) {
      const batch = ids.slice(i, i + concurrency);

      const results = await Promise.allSettled(
        batch.map(async (id) => ({
          id,
          ...(await this.getMessage(id)),
        })),
      );

      results.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          messages.push(result.value);
        } else if (this.isNotFound(result.reason)) {
          this.logger.warn(`El mensaje ${batch[index]} ya no existe, se omite`);
        } else {
          throw result.reason;
        }
      });
    }

    return messages;
  }
}
