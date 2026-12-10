<script setup lang="ts">
import { computed, ref } from 'vue';

interface ApplicationTrendItem {
  appliedAt: string | Date;
}

interface TrendPoint {
  x: number;
  y: number;
  date: Date;
  dateLabel: string;
  count: number;
  xLabel?: string;
}

const props = defineProps<{
  applications: ApplicationTrendItem[];
}>();

const chart = {
  width: 800,
  height: 260,
  left: 40,
  right: 784,
  top: 24,
  bottom: 210,
};

const hoveredPoint = ref<TrendPoint | null>(null);

function startOfDay(date: Date): Date {
  const result = new Date(date);
  result.setHours(0, 0, 0, 0);
  return result;
}

function dateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

const numberFormatter = new Intl.NumberFormat('en-US');
const dateFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

const dailyApplications = computed(() => {
  const today = startOfDay(new Date());
  const firstDay = new Date(today);
  firstDay.setDate(today.getDate() - 29);

  const counts = new Map<string, number>();

  for (const application of props.applications) {
    const appliedAt = new Date(application.appliedAt);

    if (Number.isNaN(appliedAt.getTime())) continue;

    const applicationDay = startOfDay(appliedAt);

    if (applicationDay < firstDay || applicationDay > today) continue;

    const key = dateKey(applicationDay);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return Array.from({ length: 30 }, (_, index) => {
    const date = new Date(firstDay);
    date.setDate(firstDay.getDate() + index);

    return {
      date,
      count: counts.get(dateKey(date)) ?? 0,
    };
  });
});

const totalApplications = computed(() =>
  dailyApplications.value.reduce((total, day) => total + day.count, 0),
);

const maxCount = computed(() =>
  Math.max(0, ...dailyApplications.value.map((day) => day.count)),
);

const yAxisMax = computed(() => Math.max(2, Math.ceil(maxCount.value / 2) * 2));

const yAxisTicks = computed(() => [
  { value: yAxisMax.value, y: chart.top },
  { value: yAxisMax.value / 2, y: (chart.top + chart.bottom) / 2 },
  { value: 0, y: chart.bottom },
]);

const points = computed<TrendPoint[]>(() => {
  const days = dailyApplications.value;
  const xStep = (chart.right - chart.left) / (days.length - 1);
  const chartHeight = chart.bottom - chart.top;

  return days.map((day, index) => {
    const x = chart.left + index * xStep;
    const y = chart.bottom - (day.count / yAxisMax.value) * chartHeight;

    return {
      x,
      y,
      date: day.date,
      dateLabel: dateFormatter.format(day.date),
      count: day.count,
    };
  });
});

const linePath = computed(() =>
  points.value
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`)
    .join(' '),
);

const areaPath = computed(() => {
  const firstPoint = points.value[0];
  const lastPoint = points.value[points.value.length - 1];

  if (!firstPoint || !lastPoint) return '';

  return `${linePath.value} L ${lastPoint.x} ${chart.bottom} L ${firstPoint.x} ${chart.bottom} Z`;
});

const xAxisLabels = computed(() => {
  const first = points.value[0];
  const middle = points.value[14];
  const last = points.value[29];

  return [
    { text: first ? dateFormatter.format(first.date) : '', x: chart.left, anchor: 'start' },
    { text: middle ? dateFormatter.format(middle.date) : '', x: (chart.left + chart.right) / 2, anchor: 'middle' },
    { text: last ? dateFormatter.format(last.date) : '', x: chart.right, anchor: 'end' },
  ];
});

const tooltipStyle = computed(() => {
  if (!hoveredPoint.value) return {};

  const x = Math.min(chart.right - 8, Math.max(chart.left + 8, hoveredPoint.value.x));
  const y = Math.max(chart.top + 8, hoveredPoint.value.y);

  return {
    left: `${(x / chart.width) * 100}%`,
    top: `${(y / chart.height) * 100}%`,
  };
});

function showTooltip(point: TrendPoint) {
  hoveredPoint.value = point;
}

function hideTooltip() {
  hoveredPoint.value = null;
}

function pointAriaLabel(point: TrendPoint): string {
  const applicationLabel = point.count === 1 ? 'application' : 'applications';

  return `${point.dateLabel}: ${point.count} ${applicationLabel}`;
}
</script>

<template>
  <section
    class="trend-card"
    aria-labelledby="applications-trend-title"
  >
    <header class="card-header">
      <div>
        <h2
          id="applications-trend-title"
          class="card-title"
        >
          Applications Over Time
        </h2>
        <p class="card-description">
          New applications per day · Last 30 days
        </p>
      </div>

      <div
        class="total-summary"
        aria-live="polite"
      >
        <span class="total-value">{{ numberFormatter.format(totalApplications) }}</span>
        <span class="total-label">applications</span>
      </div>
    </header>

    <div class="chart-container">
      <div
        v-if="hoveredPoint"
        class="chart-tooltip"
        :style="tooltipStyle"
        role="status"
      >
        <strong>{{ hoveredPoint.dateLabel }}</strong>
        <span>
          {{ numberFormatter.format(hoveredPoint.count) }}
          {{ hoveredPoint.count === 1 ? 'application' : 'applications' }}
        </span>
      </div>

      <svg
        class="trend-chart"
        :viewBox="`0 0 ${chart.width} ${chart.height}`"
        role="group"
        aria-label="Daily applications over the last 30 days. Focus or hover over a point to see its date and count."
      >
        <defs>
          <linearGradient
            id="applications-area-gradient"
            x1="0"
            x2="0"
            y1="0"
            y2="1"
          >
            <stop
              offset="0%"
              stop-color="#3525cd"
              stop-opacity="0.22"
            />
            <stop
              offset="75%"
              stop-color="#3525cd"
              stop-opacity="0.05"
            />
            <stop
              offset="100%"
              stop-color="#3525cd"
              stop-opacity="0"
            />
          </linearGradient>
        </defs>

        <g class="y-axis">
          <template
            v-for="tick in yAxisTicks"
            :key="tick.value"
          >
            <text
              :x="chart.left - 16"
              :y="tick.y + 4"
              text-anchor="end"
              class="axis-label"
            >
              {{ numberFormatter.format(tick.value) }}
            </text>
            <line
              :x1="chart.left"
              :x2="chart.right"
              :y1="tick.y"
              :y2="tick.y"
              class="grid-line"
              :class="{ 'baseline-line': tick.value === 0 }"
            />
          </template>
        </g>

        <g class="x-axis">
          <text
            v-for="label in xAxisLabels"
            :key="label.x"
            :x="label.x"
            y="242"
            :text-anchor="label.anchor"
            class="axis-label"
          >
            {{ label.text }}
          </text>
        </g>

        <path
          v-if="points.length"
          :d="areaPath"
          fill="url(#applications-area-gradient)"
          class="area-path"
        />

        <path
          v-if="points.length"
          :d="linePath"
          class="line-path"
        />

        <circle
          v-for="point in points"
          :key="dateKey(point.date)"
          :cx="point.x"
          :cy="point.y"
          r="3.8"
          class="chart-point"
          :class="{ 'is-active': hoveredPoint?.date.getTime() === point.date.getTime() }"
          :aria-label="pointAriaLabel(point)"
          tabindex="0"
          role="img"
          @pointerenter="showTooltip(point)"
          @pointerleave="hideTooltip"
          @focus="showTooltip(point)"
          @blur="hideTooltip"
          @keydown.esc="hideTooltip"
        />
      </svg>
    </div>

    <p
      v-if="totalApplications === 0"
      class="empty-message"
    >
      No applications recorded in the last 30 days.
    </p>
  </section>
</template>

<style scoped>
.trend-card {
  position: relative;
  padding: 1.5rem;
  border: 1px solid var(--border-color, #e5e2ee);
  border-radius: 1rem;
  transition: box-shadow 0.2s ease;
  height: 100dvh;
}

.trend-card:hover {
  box-shadow: 0 4px 16px rgb(27 27 36 / 5%);
}

.card-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 1.5rem;
}

.card-title {
  margin: 0;
  color: var(--text-primary, #1b1b24);
  font-size: 1.125rem;
  font-weight: 600;
  line-height: 1.5;
}

.card-description {
  margin: 0.25rem 0 0;
  color: var(--text-secondary, #777587);
  font-size: 0.875rem;
  line-height: 1.4;
}

.total-summary {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  flex-shrink: 0;
}

.total-value {
  color: var(--primary-color, #3525cd);
  font-size: 1.875rem;
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.total-label {
  margin-top: 0.35rem;
  color: var(--text-secondary, #777587);
  font-size: 0.75rem;
  font-weight: 500;
}

.chart-container {
  position: relative;
  width: 100%;
}

.trend-chart {
  display: block;
  width: 100%;
  height: auto;
  overflow: visible;
}

.axis-label {
  fill: var(--text-secondary, #777587);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
}

.grid-line {
  stroke: var(--border-color, #c7c4d8);
  stroke-width: 1;
  stroke-dasharray: 4 4;
  opacity: 0.55;
}

.baseline-line {
  stroke-dasharray: none;
  opacity: 0.8;
}

.line-path {
  fill: none;
  stroke: var(--primary-color, #3525cd);
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  vector-effect: non-scaling-stroke;
}

.area-path {
  pointer-events: none;
}

.chart-point {
  cursor: pointer;
  fill: var(--primary-color, #3525cd);
  stroke: var(--card-bg, #fff);
  stroke-width: 2.5;
  transition: r 0.15s ease, filter 0.15s ease;
  vector-effect: non-scaling-stroke;
}

.chart-point:hover,
.chart-point:focus,
.chart-point.is-active {
  r: 6;
  filter: drop-shadow(0 2px 6px rgb(53 37 205 / 35%));
  outline: none;
}

.chart-point:focus-visible {
  stroke: var(--primary-color, #3525cd);
  stroke-width: 3;
}

.chart-tooltip {
  position: absolute;
  z-index: 2;
  display: flex;
  gap: 0.4rem;
  align-items: center;
  padding: 0.45rem 0.7rem;
  border-radius: 0.5rem;
  background: var(--tooltip-bg, #302f39);
  color: var(--tooltip-text, #fff);
  font-size: 0.75rem;
  line-height: 1.2;
  white-space: nowrap;
  pointer-events: none;
  transform: translate(-50%, calc(-100% - 0.65rem));
  box-shadow: 0 3px 10px rgb(0 0 0 / 16%);
}

.chart-tooltip strong {
  font-weight: 600;
}

.empty-message {
  margin: 0.75rem 0 0;
  color: var(--text-secondary, #777587);
  font-size: 0.8125rem;
  text-align: center;
}

@media (max-width: 640px) {
  .trend-card {
    padding: 1.125rem;
  }

  .card-header {
    align-items: center;
    margin-bottom: 1rem;
  }

  .card-title {
    font-size: 1rem;
  }

  .card-description {
    font-size: 0.75rem;
  }

  .total-value {
    font-size: 1.5rem;
  }

  .axis-label {
    font-size: 11px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .trend-card,
  .chart-point {
    transition: none;
  }
}
</style>
