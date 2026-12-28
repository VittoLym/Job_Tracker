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
          historyTypes: ['messageAdded', 'labelAdded'],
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

          for (const labeled of history.labelsAdded ?? []) {
            if (labeled.message?.id && labeled.labelIds?.includes('INBOX')) {
              messageIds.add(labeled.message.id);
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

        return this.getInboxMessages();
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

  private async getInboxMessages(): Promise<GmailSyncBatch> {
    const auth = this.getOAuthClient();
    const gmail = google.gmail({ version: 'v1', auth });

    // Obtenemos un cursor de respaldo para el caso de una bandeja
    // sin mensajes recientes.
    const profile = await gmail.users.getProfile({
      userId: 'me',
    });

    const fallbackHistoryId = profile.data.historyId?.toString();

    if (!fallbackHistoryId) {
      throw new Error('No se pudo obtener el historyId del buzón');
    }

    const messageIds = new Set<string>();

    // Primera página: necesitamos identificar el mensaje más reciente.
    const firstPage = await gmail.users.messages.list({
      userId: 'me',
      labelIds: ['INBOX'],
      q: 'newer_than:2m',
      maxResults: 500,
    });

    const firstMessageId = firstPage.data.messages?.[0]?.id;

    let startHistoryId = fallbackHistoryId;

    if (firstMessageId) {
      try {
        const metadata = await this.getMessageMetadata(firstMessageId);

        if (!metadata.historyId) {
          throw new Error(
            `El mensaje ${firstMessageId} no tiene un historyId válido`,
          );
        }

        startHistoryId = metadata.historyId;
      } catch (error) {
        if (!this.isNotFound(error)) {
          throw error;
        }

        this.logger.warn(
          `El mensaje más reciente ${firstMessageId} ya no existe. Se utiliza el historyId del perfil.`,
        );
      }
    }
    // Procesamos la primera página.
    for (const message of firstPage.data.messages ?? []) {
      if (message.id) {
        messageIds.add(message.id);
      }
    }

    // Recorremos las páginas restantes.
    let pageToken = firstPage.data.nextPageToken ?? undefined;

    while (pageToken) {
      const response = await gmail.users.messages.list({
        userId: 'me',
        labelIds: ['INBOX'],
        q: 'newer_than:2m',
        maxResults: 500,
        pageToken,
      });

      for (const message of response.data.messages ?? []) {
        if (message.id) {
          messageIds.add(message.id);
        }
      }

      pageToken = response.data.nextPageToken ?? undefined;
    }

    // Recuperamos los cambios ocurridos durante el full sync.
    let historyPageToken: string | undefined;
    let latestHistoryId: string | undefined;

    do {
      const response = await gmail.users.history.list({
        userId: 'me',
        startHistoryId,
        historyTypes: ['messageAdded', 'labelAdded'],
        labelId: 'INBOX',
        pageToken: historyPageToken,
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

        for (const labeled of history.labelsAdded ?? []) {
          if (labeled.message?.id && labeled.labelIds?.includes('INBOX')) {
            messageIds.add(labeled.message.id);
          }
        }
      }

      historyPageToken = response.data.nextPageToken ?? undefined;
    } while (historyPageToken);

    if (!latestHistoryId) {
      throw new Error(
        'No se pudo obtener el historyId final de la sincronización',
      );
    }

    this.logger.log(
      `Sincronización completa: ${messageIds.size} mensajes encontrados en INBOX`,
    );

    const messages = await this.getMessagesByIds([...messageIds]);

    return {
      messages,
      historyId: latestHistoryId,
    };
  }

  private getMessageCutoff(): number {
    const cutoff = new Date();
    cutoff.setUTCMonth(cutoff.getUTCMonth() - 2);

    return cutoff.getTime();
  }
  private async getMessageMetadata(messageId: string): Promise<{
    internalDate: number;
    labelIds: string[];
    historyId: string | null;
  }> {
    const auth = this.getOAuthClient();
    const gmail = google.gmail({ version: 'v1', auth });

    const response = await gmail.users.messages.get({
      userId: 'me',
      id: messageId,
      format: 'metadata',
    });

    const internalDate = Number(response.data.internalDate);

    if (!Number.isFinite(internalDate)) {
      throw new Error(
        `El mensaje ${messageId} no tiene un internalDate válido`,
      );
    }

    return {
      internalDate,
      labelIds: response.data.labelIds ?? [],
      historyId: response.data.historyId ?? null,
    };
  }
  private async getMessagesByIds(ids: string[]): Promise<GmailMessage[]> {
    const messages: GmailMessage[] = [];
    const concurrency = 10;
    const cutoff = this.getMessageCutoff();

    for (let i = 0; i < ids.length; i += concurrency) {
      const batch = ids.slice(i, i + concurrency);

      // Primero recuperamos solamente los metadatos.
      const metadataResults = await Promise.allSettled(
        batch.map(async (id) => ({
          id,
          metadata: await this.getMessageMetadata(id),
        })),
      );

      const eligibleIds: string[] = [];

      metadataResults.forEach((result, index) => {
        if (result.status === 'rejected') {
          if (this.isNotFound(result.reason)) {
            this.logger.warn(
              `El mensaje ${batch[index]} ya no existe, se omite`,
            );
            return;
          }

          throw result.reason;
        }

        const { id, metadata } = result.value;

        const isRecent = metadata.internalDate >= cutoff;
        const isInInbox = metadata.labelIds.includes('INBOX');

        if (isRecent && isInInbox) {
          eligibleIds.push(id);
        }
      });

      // Descargamos el contenido completo solamente de los elegibles.
      const messageResults = await Promise.allSettled(
        eligibleIds.map(async (id) => ({
          id,
          ...(await this.getMessage(id)),
        })),
      );

      messageResults.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          messages.push(result.value);
          return;
        }

        if (this.isNotFound(result.reason)) {
          this.logger.warn(
            `El mensaje ${eligibleIds[index]} ya no existe, se omite`,
          );
          return;
        }

        throw result.reason;
      });
    }

    return messages;
  }
}
