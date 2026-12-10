import { api } from './client';
import type { AppNotification } from '../types';

export const notificationsApi = {
  getAll(): Promise<AppNotification[]> {
    return api.get('/notifications').then(r => r.data);
  },
  markAsRead(ids: string | string[]): Promise<Pick<AppNotification, 'id' | 'readAt'>[]> {
    const payload = Array.isArray(ids) ? ids : [ids];
    return api.patch('/notifications/read', { ids: payload }).then(r => r.data);
  },
};
