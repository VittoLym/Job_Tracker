
<script setup lang="ts">
type EmptyState =
  | 'no-applications'
  | 'no-search-results'
  | 'no-filter-results'
  | 'no-matches';

defineProps<{
  state: EmptyState;
  search: string;
}>();

const emit = defineEmits<{
  (event: 'create'): void;
  (event: 'clear-search'): void;
  (event: 'clear-status'): void;
  (event: 'clear-filters'): void;
}>();
</script>

<template>
  <div class="empty-state">
    <div v-if="state === 'no-applications'">
      <span class="material-symbols-outlined empty-state-icon">
        work_outline
      </span>

      <h3>No applications yet</h3>
      <p>
        Start tracking your job search by adding your first application.
      </p>

      <button
        type="button"
        class="btn-primary"
        @click="emit('create')"
      >
        <span class="material-symbols-outlined">add</span>
        Add your first application
      </button>
    </div>

    <div v-else-if="state === 'no-search-results'">
      <span class="material-symbols-outlined empty-state-icon">
        search_off
      </span>

      <h3>No matching applications</h3>
      <p>We couldn't find any applications matching "{{ search }}".</p>

      <button
        type="button"
        class="btn-secondary"
        @click="emit('clear-search')"
      >
        Clear search
      </button>
    </div>

    <div v-else-if="state === 'no-filter-results'">
      <span class="material-symbols-outlined empty-state-icon">
        filter_list_off
      </span>

      <h3>No applications in this status</h3>
      <p>There are currently no applications with this status.</p>

      <button
        type="button"
        class="btn-secondary"
        @click="emit('clear-status')"
      >
        Show all applications
      </button>
    </div>

    <div v-else>
      <span class="material-symbols-outlined empty-state-icon">
        filter_alt_off
      </span>

      <h3>No matching applications</h3>
      <p>
        Try changing your search or removing the selected status filter.
      </p>

      <button
        type="button"
        class="btn-secondary"
        @click="emit('clear-filters')"
      >
        Clear filters
      </button>
    </div>
  </div>
</template>

<style scoped>
.material-symbols-outlined {
  font-variation-settings: 'FILL' 0, 'wght' 400, 'GRAD' 0, 'opsz' 24;
  display: inline-block;
  vertical-align: middle;
  line-height: 1;
  font-size: 20px;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  min-height: 280px;
  padding: 32px 20px;
  text-align: center;
}

.empty-state div {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
}

.empty-state-icon {
  font-size: 42px;
  color: var(--text-muted);
}

.empty-state h3 {
  margin: 0;
  color: var(--text-primary);
  font-size: 18px;
  font-weight: 600;
}

.empty-state p {
  max-width: 360px;
  margin: 0 0 8px;
  color: var(--text-secondary);
  font-size: 14px;
  line-height: 1.5;
}

.btn-primary {
  display: flex;
  align-items: center;
  gap: 6px;
  background: #3525cd;
  color: #fff;
  border: none;
  padding: 9px 18px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.1s;
  margin-bottom: 24px;
}

.btn-primary:hover {
  background: #4f46e5;
  box-shadow: 0 4px 16px rgba(53, 37, 205, 0.35);
  transform: translateY(-1px);
}

.btn-secondary {
  padding: 10px 16px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-card);
  color: var(--text-primary);
  font-weight: 500;
  cursor: pointer;
  transition: background 0.2s ease;
}

.btn-secondary:hover {
  background: var(--bg-secondary);
}
</style>
