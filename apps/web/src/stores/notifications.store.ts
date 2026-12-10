import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { notificationsApi } from '../api/notifications';
import type { AppNotification } from '../types';

export const useNotificationsStore = defineStore('notifications', () => {
  const notifications = ref<AppNotification[]>([]);
  const loading = ref(false);
  const error = ref<string | null>(null);

  const count = computed(() => notifications.value.length);
  const unreadCount = computed(
    () => notifications.value.filter(n => !n.readAt).length,
  );
  async function fetchAll() {
    if (loading.value) return;
    loading.value = true;
    error.value = null;
    try {
      notifications.value = await notificationsApi.getAll();
    } catch {
      error.value = 'Error al cargar las notificaciones';
    } finally {
      loading.value = false;
    }
  }

  async function markAsRead(ids: string | string[]) {
    const idList = (Array.isArray(ids) ? ids : [ids]).filter(id => {
      const notification = notifications.value.find(n => n.id === id);
      return notification && !notification.readAt;
    });

    if (!idList.length) return;

    loading.value = true;
    error.value = null;

    try {
      const updated = await notificationsApi.markAsRead(idList);
      const updatedMap = new Map(updated.map(n => [n.id, n.readAt]));

      notifications.value = notifications.value.map(notification =>
        updatedMap.has(notification.id)
          ? { ...notification, readAt: updatedMap.get(notification.id)! }
          : notification,
      );
    } catch {
      error.value = 'Error al marcar las notificaciones como leídas';
      throw new Error(error.value);
    } finally {
      loading.value = false;
    }
  }

  async function markAllAsRead() {
    const unread = notifications.value.filter(n => !n.readAt).map(n => n.id);
    if (unread.length === 0) return;
    await markAsRead(unread);
  }

  return {
    notifications,
    loading,
    error,
    count,
    unreadCount,
    fetchAll,
    markAsRead,
    markAllAsRead,
  };
});