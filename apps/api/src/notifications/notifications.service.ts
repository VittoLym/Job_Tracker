import { Injectable, NotFoundException } from '@nestjs/common';
import { NotificationsRepository } from './notifications.repository';

@Injectable()
export class NotificationsService {
  constructor(private readonly repository: NotificationsRepository) {}

  findAll() {
    return this.repository.findAll();
  }
  async markAsRead(ids: string[]) {
    const notifications = await this.repository.markAsRead(ids);

    const foundIds = new Set(notifications.map((n) => n.id));
    const missing = ids.filter((id) => !foundIds.has(id));

    if (missing.length > 0) {
      throw new NotFoundException(
        `Notificaciones no encontradas: ${missing.join(', ')}`,
      );
    }

    return notifications;
  }
}
