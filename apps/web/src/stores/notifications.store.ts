// stores/notifications.store.ts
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
      const n = notifications.value.find(x => x.id === id);
      return n && !n.readAt;
    });

    if (idList.length === 0) return;

    loading.value = true;
    error.value = null;

    try {
      const updated = await notificationsApi.markAsRead(idList);
      const updatedMap = new Map(updated.map(u => [u.id, u.readAt]));

      notifications.value = notifications.value.map(n =>
        updatedMap.has(n.id) ? { ...n, readAt: updatedMap.get(n.id)! } : n,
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