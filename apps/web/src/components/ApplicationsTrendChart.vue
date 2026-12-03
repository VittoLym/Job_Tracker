
<script setup lang="ts">
import { computed } from 'vue';
import type { Application } from '../types';

const props = defineProps<{
  applications: Application[];
}>();

const DAYS = 30;
const WIDTH = 640;
const HEIGHT = 220;
const LEFT = 32;
const RIGHT = 12;
const TOP = 16;
const BOTTOM = 32;

function dateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

const dailyData = computed(() => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const startDate = new Date(today);
  startDate.setDate(today.getDate() - (DAYS - 1));

  const counts = new Map<string, number>();

  for (let i = 0; i < DAYS; i++) {
    const date = new Date(startDate);
    date.setDate(startDate.getDate() + i);
    counts.set(dateKey(date), 0);
  }

  for (const app of props.applications) {
    const date = new Date(app.appliedAt);

    if (Number.isNaN(date.getTime())) continue;

    const key = dateKey(date);

    if (counts.has(key)) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }

  return Array.from(counts, ([date, count]) => ({
    date,
    count,
  }));
});

const total = computed(() =>
  dailyData.value.reduce((sum, day) => sum + day.count, 0),
);

const maxValue = computed(() =>
  Math.max(1, ...dailyData.value.map(day => day.count)),
);

const yMax = computed(() =>
  Math.max(2, Math.ceil(maxValue.value / 2) * 2),
);

const chartPoints = computed(() => {
  const chartWidth = WIDTH - LEFT - RIGHT;
  const chartHeight = HEIGHT - TOP - BOTTOM;

  return dailyData.value.map((day, index) => ({
    ...day,
    x: LEFT + (index / (DAYS - 1)) * chartWidth,
    y: TOP + chartHeight - (day.count / yMax.value) * chartHeight,
  }));
});

const linePath = computed(() =>
  chartPoints.value
    .map((point, index) =>
      `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`,
    )
    .join(' '),
);

const areaPath = computed(() => {
  const points = chartPoints.value;
  if (!points.length) return '';

  const baseline = HEIGHT - BOTTOM;
  const first = points[0];
  const last = points[points.length - 1];

  return `${linePath.value} L ${last.x} ${baseline} L ${first.x} ${baseline} Z`;
});

const yLabels = computed(() => [
  yMax.value,
  Math.round(yMax.value / 2),
  0,
]);

const xLabels = computed(() => [
  { index: 0, label: '30 days ago' },
  { index: 14, label: '15 days ago' },
  { index: 29, label: 'Today' },
]);

function formatDate(value: string) {
  return new Date(`${value}T12:00:00`).toLocaleDateString('en-US', {
    day: '2-digit',
    month: 'short',
  });
}
</script>

<template>
  <section class="card trend-card">
    <div class="card-header">
      <div>
        <h3 class="card-title">Applications Over Time</h3>
        <p class="trend-subtitle">New applications per day · Last 30 days</p>
      </div>

      <div class="trend-total">
        <strong>{{ total }}</strong>
        <span>applications</span>
      </div>
    </div>

    <div class="chart-wrapper">
      <svg
        viewBox="0 0 640 220"
        role="img"
        aria-label="Daily new applications over the last 30 days"
      >
        <g v-for="(label, index) in yLabels" :key="index">
          <line
            :x1="LEFT"
            :x2="WIDTH - RIGHT"
            :y1="TOP + index * ((HEIGHT - TOP - BOTTOM) / 2)"
            :y2="TOP + index * ((HEIGHT - TOP - BOTTOM) / 2)"
            class="chart-grid"
          />
          <text
            x="22"
            :y="TOP + index * ((HEIGHT - TOP - BOTTOM) / 2) + 4"
            text-anchor="end"
            class="chart-label"
          >
            {{ label }}
          </text>
        </g>

        <path
          :d="areaPath"
          class="chart-area"
        />

        <path
          :d="linePath"
          class="chart-line"
        />

        <circle
          v-for="point in chartPoints"
          :key="point.date"
          :cx="point.x"
          :cy="point.y"
          r="3"
          class="chart-point"
        >
          <title>{{ formatDate(point.date) }}: {{ point.count }} applications</title>
        </circle>

        <text
          v-for="item in xLabels"
          :key="item.index"
          :x="chartPoints[item.index]?.x"
          :y="HEIGHT - 5"
          text-anchor="middle"
          class="chart-label"
        >
          {{ item.label }}
        </text>
      </svg>
    </div>

    <p v-if="total === 0" class="trend-empty">
      No applications registered in the last 30 days.
    </p>
  </section>
</template>

<style scoped>
.trend-card {
  min-width: 0;
}

.trend-subtitle {
  margin: 5px 0 0;
  color: var(--text-secondary);
  font-size: 12px;
}

.trend-total {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  color: var(--text-secondary);
  font-size: 11px;
}

.trend-total strong {
  color: var(--text-primary);
  font-size: 24px;
}

.chart-wrapper {
  width: 100%;
  overflow: hidden;
}

.chart-wrapper svg {
  display: block;
  width: 100%;
  height: auto;
}

.chart-grid {
  stroke: var(--border-light);
  stroke-dasharray: 4 4;
}

.chart-label {
  fill: var(--text-secondary);
  font-size: 11px;
}

.chart-area {
  fill: var(--primary-color);
  opacity: 0.10;
}

.chart-line {
  fill: none;
  stroke: var(--primary-color);
  stroke-width: 3;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.chart-point {
  fill: var(--primary-color);
  stroke: var(--bg-card);
  stroke-width: 2;
}

.trend-empty {
  margin: 8px 0 0;
  color: var(--text-secondary);
  font-size: 12px;
  text-align: center;
}

@media (max-width: 480px) {
  .trend-card {
    padding: 16px;
  }

  .chart-label {
    font-size: 10px;
  }
}
</style>
