import { useState, useRef, useCallback, useMemo, useEffect, useImperativeHandle, forwardRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Spinner, Button, Notice } from '@wordpress/components';
import { Line } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
} from 'chart.js';
import zoomPlugin from 'chartjs-plugin-zoom';
import { metricsQueryOptions } from '@/data/queries/metrics';
import { perfEvolutionQueryOptions } from '@/data/queries/perf';
import { MetricGroupSummary, MetricSummary } from '@/components/metric-summary';
import type { Metric } from '@/data/api/metrics/types';
import type { PerfDataPoint } from '@/data/api/perf/types';
import { formatValueWithUnit } from '@/lib/format';

// Register Chart.js components
ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  zoomPlugin
);

const LIMITS = [
  { label: '200 commits', value: 200 },
  { label: '1000 commits', value: 1000 },
  { label: 'All', value: -1 },
];

// Colors matching CodeVitals' palette
const COLORS = {
  positive: '#00a32a',
  negative: '#d63638',
  neutral: '#50575e',
  primary: '#3858e9',
  border: '#e0e0e0',
  cardBg: '#f6f7f7',
  cardActiveBg: '#fff',
};

// Line colors for metrics that share a chart. Green and red stay free for the
// improvement and regression markers.
const GROUP_COLORS = ['#3858e9', '#d97706', '#7c3aed', '#0891b2', '#db2777'];

interface TooltipLine {
  label: string;
  color: string;
  value: string;
  isRegression: boolean;
  regressionPercent: number | null;
  isImprovement: boolean;
  improvementPercent: number | null;
}

interface TooltipData {
  isVisible: boolean;
  left?: number;
  top?: number;
  hash?: string;
  value?: string;
  isRegression?: boolean;
  regressionPercent?: number | null;
  isImprovement?: boolean;
  improvementPercent?: number | null;
  /** One line per metric, for a chart of several metrics */
  lines?: TooltipLine[];
}

/**
 * Limit picker buttons
 */
function LimitPicker({
  limit,
  onChange,
}: {
  limit: number;
  onChange: (value: number) => void;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
      {LIMITS.map((item, index) => (
        <span key={item.value} style={{ display: 'flex', alignItems: 'center' }}>
          <button
            onClick={() => onChange(item.value)}
            style={{
              padding: '0.25rem 0.5rem',
              border: 'none',
              background: 'none',
              color: item.value === limit ? COLORS.primary : COLORS.neutral,
              fontWeight: item.value === limit ? 600 : 400,
              cursor: 'pointer',
              fontFamily: 'inherit',
              fontSize: '0.8125rem',
            }}
          >
            {item.label}
          </button>
          {index < LIMITS.length - 1 && (
            <span style={{ color: COLORS.border, margin: '0 0.25rem' }}>|</span>
          )}
        </span>
      ))}
    </div>
  );
}

/**
 * Custom tooltip for chart data points
 */
function GraphTooltip({
  tooltipData,
  repoUrl,
}: {
  tooltipData: TooltipData;
  repoUrl?: string;
}) {
  if (!tooltipData.isVisible || !tooltipData.hash) {
    return null;
  }

  const commitUrl = repoUrl ? `${repoUrl}/commit/${tooltipData.hash}` : null;

  return (
    <div
      style={{
        position: 'absolute',
        left: tooltipData.left,
        top: tooltipData.top,
        transform: 'translate(-50%, -100%)',
        background: tooltipData.isRegression ? 'rgba(204, 24, 24, 0.95)' : tooltipData.isImprovement ? 'rgba(0, 163, 42, 0.95)' : 'rgba(0, 0, 0, 0.85)',
        borderRadius: '4px',
        padding: '0.5rem 0.75rem',
        color: '#fff',
        fontSize: '12px',
        fontFamily: 'monospace',
        pointerEvents: 'auto',
        zIndex: 100,
        marginTop: '-8px',
      }}
    >
      {tooltipData.isRegression && (
        <div style={{ fontWeight: 600, marginBottom: '0.25rem', color: '#ffcccc' }}>
          ⚠ Regression: {tooltipData.regressionPercent?.toFixed(1)}%
        </div>
      )}
      {tooltipData.isImprovement && (
        <div style={{ fontWeight: 600, marginBottom: '0.25rem', color: '#ccffcc' }}>
          ✓ Improvement: {tooltipData.improvementPercent?.toFixed(1)}%
        </div>
      )}
      <div>
        {commitUrl ? (
          <a
            href={commitUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: tooltipData.isRegression ? '#ffcccc' : tooltipData.isImprovement ? '#ccffcc' : '#9ec5fe', textDecoration: 'none' }}
          >
            {tooltipData.hash.slice(0, 7)}
          </a>
        ) : (
          <span>{tooltipData.hash.slice(0, 7)}</span>
        )}
      </div>
      {tooltipData.value && (
        <div style={{ marginTop: '0.25rem' }}>{tooltipData.value}</div>
      )}
      {tooltipData.lines?.map((line) => (
        <div
          key={line.label}
          style={{ marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.375rem', whiteSpace: 'nowrap' }}
        >
          <span
            aria-hidden="true"
            style={{ width: '8px', height: '8px', borderRadius: '2px', backgroundColor: line.color }}
          />
          <span>
            {line.label}: {line.value}
          </span>
          {line.isRegression && (
            <span style={{ color: '#ffb3b3' }}>⚠ +{line.regressionPercent?.toFixed(1)}%</span>
          )}
          {line.isImprovement && (
            <span style={{ color: '#b3ffb3' }}>✓ -{line.improvementPercent?.toFixed(1)}%</span>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * "Other" card with dropdown menu for non-visible metrics
 */
function OtherMetricsCard({
  metrics,
  selectedMetricKey,
  onSelect,
}: {
  metrics: Metric[];
  selectedMetricKey?: string;
  onSelect: (metric: Metric) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const isActive = metrics.some((m) => m.key === selectedMetricKey);

  // Close dropdown when clicking outside
  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  if (metrics.length === 0) {
    return null;
  }

  return (
    <div
      ref={containerRef}
      style={{
        position: 'relative',
        border: `1px solid ${isActive ? COLORS.primary : COLORS.border}`,
        borderRadius: '4px',
        backgroundColor: isActive ? COLORS.cardActiveBg : COLORS.cardBg,
        minWidth: '150px',
        height: '100%',
      }}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={() => setIsOpen(!isOpen)}
        onKeyDown={(e) => e.key === 'Enter' && setIsOpen(!isOpen)}
        style={{
          padding: '1rem',
          cursor: 'pointer',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          gap: '0.5rem',
          height: '100%',
          boxSizing: 'border-box',
        }}
      >
        <div
          style={{
            fontSize: '0.875rem',
            fontWeight: 500,
            color: '#1e1e1e',
          }}
        >
          Other
          <span
            style={{
              marginLeft: '0.5rem',
              fontSize: '0.75rem',
              color: COLORS.neutral,
            }}
          >
            ({metrics.length})
          </span>
        </div>
        <span
          style={{
            color: COLORS.neutral,
            fontSize: '0.75rem',
            transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)',
            transition: 'transform 0.2s',
          }}
        >
          ▼
        </span>
      </div>

      {isOpen && (
        <div
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            right: 0,
            backgroundColor: '#fff',
            border: `1px solid ${COLORS.border}`,
            borderRadius: '4px',
            boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
            zIndex: 50,
            marginTop: '4px',
            overflow: 'hidden',
          }}
        >
          {metrics.map((metric, index) => (
            <div
              key={metric.id}
              role="button"
              tabIndex={0}
              onClick={() => {
                onSelect(metric);
                setIsOpen(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  onSelect(metric);
                  setIsOpen(false);
                }
              }}
              style={{
                padding: '0.75rem 1rem',
                cursor: 'pointer',
                fontSize: '0.8125rem',
                color: metric.key === selectedMetricKey ? COLORS.primary : '#1e1e1e',
                fontWeight: metric.key === selectedMetricKey ? 500 : 400,
                backgroundColor:
                  metric.key === selectedMetricKey ? 'rgba(56, 88, 233, 0.05)' : 'transparent',
                borderBottom: index < metrics.length - 1 ? `1px solid ${COLORS.border}` : 'none',
              }}
              onMouseEnter={(e) => {
                if (metric.key !== selectedMetricKey) {
                  e.currentTarget.style.backgroundColor = '#f6f7f7';
                }
              }}
              onMouseLeave={(e) => {
                if (metric.key !== selectedMetricKey) {
                  e.currentTarget.style.backgroundColor = 'transparent';
                }
              }}
            >
              {metric.name}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Interactive metric card wrapper for the metrics dashboard.
 * Uses MetricSummary for content, adds click behavior and active state styling.
 */
function MetricCard({
  metric,
  owner,
  repo,
  isActive,
  onSelect,
}: {
  metric: Metric;
  owner: string;
  repo: string;
  isActive: boolean;
  onSelect: () => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => e.key === 'Enter' && onSelect()}
      style={{
        padding: '1.25rem 1rem',
        cursor: 'pointer',
        border: `1px solid ${isActive ? COLORS.primary : COLORS.border}`,
        borderRadius: '4px',
        backgroundColor: isActive ? COLORS.cardActiveBg : COLORS.cardBg,
        minWidth: '150px',
      }}
    >
      <MetricSummary metric={metric} owner={owner} repo={repo} />
    </div>
  );
}

/**
 * Card for metrics that share a group, with one line per metric.
 */
function MetricGroupCard({
  name,
  metrics,
  owner,
  repo,
  isActive,
  onSelect,
}: {
  name: string;
  metrics: Metric[];
  owner: string;
  repo: string;
  isActive: boolean;
  onSelect: () => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => e.key === 'Enter' && onSelect()}
      style={{
        padding: '1.25rem 1rem',
        cursor: 'pointer',
        border: `1px solid ${isActive ? COLORS.primary : COLORS.border}`,
        borderRadius: '4px',
        backgroundColor: isActive ? COLORS.cardActiveBg : COLORS.cardBg,
        minWidth: '150px',
      }}
    >
      <MetricGroupSummary name={name} metrics={metrics} colors={GROUP_COLORS} owner={owner} repo={repo} />
    </div>
  );
}

/**
 * Chart handle for parent to control zoom
 */
interface MetricChartHandle {
  resetZoom: () => void;
  isZoomed: boolean;
}

/**
 * Line chart for metric evolution
 */
const MetricChart = forwardRef<
  MetricChartHandle,
  {
    metric: Metric;
    owner: string;
    repo: string;
    limit: number;
    repoUrl?: string;
    onZoomChange?: (isZoomed: boolean) => void;
  }
>(function MetricChart({ metric, owner, repo, limit, repoUrl, onZoomChange }, ref) {
  const chartRef = useRef<ChartJS<'line'>>(null);
  const [isZoomed, setIsZoomed] = useState(false);
  const [tooltipData, setTooltipData] = useState<TooltipData>({ isVisible: false });

  const { data: perfResponse, isLoading } = useQuery(
    perfEvolutionQueryOptions(owner, repo, metric.id, limit)
  );
  const perfData = perfResponse?.data;
  const perfMeta = perfResponse?.meta;

  // Expose zoom controls to parent
  useImperativeHandle(
    ref,
    () => ({
      resetZoom: () => {
        setIsZoomed(false);
        setTooltipData({ isVisible: false });
        chartRef.current?.resetZoom();
        onZoomChange?.(false);
      },
      isZoomed,
    }),
    [isZoomed, onZoomChange]
  );

  // Reset zoom when metric or limit changes
  useEffect(() => {
    setIsZoomed(false);
    setTooltipData({ isVisible: false });
    if (chartRef.current) {
      chartRef.current.resetZoom();
    }
  }, [metric.id, limit]);

  // Custom tooltip handler
  const externalTooltip = useCallback(
    (context: {
      chart: ChartJS;
      tooltip: {
        opacity: number;
        caretX: number;
        caretY: number;
        dataPoints?: Array<{ dataIndex: number }>;
        title?: string[];
        body?: Array<{ lines: string[] }>;
      };
    }) => {
      const { chart, tooltip } = context;

      if (tooltip.opacity === 0) {
        setTooltipData({ isVisible: false });
        return;
      }

      const { offsetLeft, offsetTop } = chart.canvas;
      const dataIndex = tooltip.dataPoints?.[0]?.dataIndex;
      const dataPoint = dataIndex !== undefined && perfData ? perfData[dataIndex] : null;

      setTooltipData({
        isVisible: true,
        left: offsetLeft + tooltip.caretX,
        top: offsetTop + tooltip.caretY,
        hash: dataPoint?.hash || '',
        value: dataPoint
          ? formatValueWithUnit(dataPoint.value, metric.unit) + (metric.unit ? ` ${metric.unit}` : '')
          : '',
        isRegression: dataPoint?.isRegression || false,
        regressionPercent: dataPoint?.regressionPercent,
        isImprovement: dataPoint?.isImprovement || false,
        improvementPercent: dataPoint?.improvementPercent,
      });
    },
    [perfData, metric.unit]
  );

  const handleZoomComplete = useCallback(() => {
    setIsZoomed(true);
    onZoomChange?.(true);
  }, [onZoomChange]);

  const chartOptions = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: {
          ticks: {
            maxTicksAuto: 8,
            color: COLORS.neutral,
            font: {
              size: 11,
            },
          },
          grid: {
            display: false,
          },
        },
        y: {
          min: 0,
          grid: {
            color: 'rgba(0, 0, 0, 0.05)',
          },
          ticks: {
            callback: (value: number | string) =>
              formatValueWithUnit(Number(value), metric.unit),
          },
        },
      },
      plugins: {
        legend: {
          display: false,
        },
        tooltip: {
          events: ['click'] as const,
          enabled: false,
          external: externalTooltip,
        },
        zoom: {
          pan: {
            enabled: true,
            mode: 'xy' as const,
            modifierKey: 'shift' as const,
          },
          zoom: {
            drag: {
              enabled: true,
              backgroundColor: 'rgba(59, 130, 246, 0.1)',
            },
            mode: 'x' as const,
            onZoomComplete: handleZoomComplete,
          },
        },
      },
    }),
    [externalTooltip, handleZoomComplete, metric.unit]
  );

  // Format date for x-axis labels
  const formatDate = (dateStr: string) => {
    const date = new Date(dateStr);
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  };

  const isAllView = limit <= 0;

  const chartData = useMemo(
    () => ({
      labels: perfData?.map((p) => formatDate(p.measuredAt)) || [],
      datasets: [
        {
          label: metric.name,
          data: perfData?.map((p) => p.value) || [],
          borderColor: '#3858e9',
          backgroundColor: 'rgba(56, 88, 233, 0.1)',
          borderWidth: 2,
          pointRadius: isAllView
            ? 0
            : perfData?.map((p) => (p.isRegression || p.isImprovement ? 6 : 2)) || 2,
          pointHoverRadius: isAllView
            ? 3
            : perfData?.map((p) => (p.isRegression || p.isImprovement ? 8 : 4)) || 4,
          pointBackgroundColor: isAllView
            ? '#3858e9'
            : perfData?.map((p) =>
                p.isRegression ? COLORS.negative : p.isImprovement ? COLORS.positive : '#3858e9'
              ) || '#3858e9',
          pointBorderColor: isAllView
            ? '#3858e9'
            : perfData?.map((p) =>
                p.isRegression ? COLORS.negative : p.isImprovement ? COLORS.positive : '#3858e9'
              ) || '#3858e9',
          tension: 0.1,
        },
      ],
    }),
    [perfData, metric.name, isAllView]
  );

  if (isLoading) {
    return (
      <div style={{ textAlign: 'center', padding: '3rem' }}>
        <Spinner />
      </div>
    );
  }

  if (!perfData?.length) {
    return (
      <Notice status="info" isDismissible={false}>
        No performance data recorded yet for this metric.
      </Notice>
    );
  }

  return (
    <div style={{ padding: '1.5rem', position: 'relative' }}>
      <div style={{ height: '400px' }}>
        <Line key={isAllView ? 'all' : 'detail'} ref={chartRef} data={chartData} options={chartOptions} />
      </div>
      <GraphTooltip tooltipData={tooltipData} repoUrl={repoUrl} />
      {perfMeta?.isDownsampled && (
        <div style={{ textAlign: 'right', fontSize: '0.75rem', color: COLORS.neutral, marginTop: '0.25rem' }}>
          Showing {perfMeta.displayedPoints.toLocaleString()} of{' '}
          {perfMeta.totalPoints.toLocaleString()} data points
        </div>
      )}
    </div>
  );
});

interface GroupRow {
  hash: string;
  measuredAt: string;
  /** Each metric's run of this commit, in the order of the group's metrics */
  points: Array<PerfDataPoint | undefined>;
}

/**
 * Line chart of several metrics on one axis, one line per metric
 */
const MetricGroupChart = forwardRef<
  MetricChartHandle,
  {
    metrics: Metric[];
    owner: string;
    repo: string;
    limit: number;
    repoUrl?: string;
    onZoomChange?: (isZoomed: boolean) => void;
  }
>(function MetricGroupChart({ metrics, owner, repo, limit, repoUrl, onZoomChange }, ref) {
  const chartRef = useRef<ChartJS<'line'>>(null);
  const [isZoomed, setIsZoomed] = useState(false);
  const [tooltipData, setTooltipData] = useState<TooltipData>({ isVisible: false });

  // A group holds a few metrics, so this stays well under the platform's request limit
  const results = useQueries({
    queries: metrics.map((metric) => perfEvolutionQueryOptions(owner, repo, metric.id, limit)),
  });
  const isLoading = results.some((result) => result.isLoading);
  const metricIds = metrics.map((metric) => metric.id).join(',');
  const dataVersion = results.map((result) => result.dataUpdatedAt).join(',');
  const responses = results.map((result) => result.data);
  const isDownsampled = responses.some((response) => response?.meta.isDownsampled);

  // One row per commit. A metric with no run for a commit leaves a gap that the line spans.
  const rows = useMemo(() => {
    const rowsByHash = new Map<string, GroupRow>();
    responses.forEach((response, metricIndex) => {
      response?.data.forEach((point) => {
        let row = rowsByHash.get(point.hash);
        if (!row) {
          row = { hash: point.hash, measuredAt: point.measuredAt, points: [] };
          rowsByHash.set(point.hash, row);
        }
        row.points[metricIndex] = point;
      });
    });
    return [...rowsByHash.values()].sort(
      (a, b) => new Date(a.measuredAt).getTime() - new Date(b.measuredAt).getTime()
    );
  }, [dataVersion, metricIds]);

  useImperativeHandle(
    ref,
    () => ({
      resetZoom: () => {
        setIsZoomed(false);
        setTooltipData({ isVisible: false });
        chartRef.current?.resetZoom();
        onZoomChange?.(false);
      },
      isZoomed,
    }),
    [isZoomed, onZoomChange]
  );

  useEffect(() => {
    setIsZoomed(false);
    setTooltipData({ isVisible: false });
    if (chartRef.current) {
      chartRef.current.resetZoom();
    }
  }, [metricIds, limit]);

  const externalTooltip = useCallback(
    (context: {
      chart: ChartJS;
      tooltip: {
        opacity: number;
        caretX: number;
        caretY: number;
        dataPoints?: Array<{ dataIndex: number }>;
      };
    }) => {
      const { chart, tooltip } = context;

      if (tooltip.opacity === 0) {
        setTooltipData({ isVisible: false });
        return;
      }

      const { offsetLeft, offsetTop } = chart.canvas;
      const dataIndex = tooltip.dataPoints?.[0]?.dataIndex;
      const row = dataIndex !== undefined ? rows[dataIndex] : undefined;

      setTooltipData({
        isVisible: true,
        left: offsetLeft + tooltip.caretX,
        top: offsetTop + tooltip.caretY,
        hash: row?.hash || '',
        lines: metrics.flatMap((metric, index) => {
          const point = row?.points[index];
          return point
            ? [
                {
                  label: metric.name,
                  color: GROUP_COLORS[index % GROUP_COLORS.length],
                  value: formatValueWithUnit(point.value, metric.unit) + (metric.unit ? ` ${metric.unit}` : ''),
                  isRegression: point.isRegression,
                  regressionPercent: point.regressionPercent,
                  isImprovement: point.isImprovement,
                  improvementPercent: point.improvementPercent,
                },
              ]
            : [];
        }),
      });
    },
    [rows, metrics]
  );

  const handleZoomComplete = useCallback(() => {
    setIsZoomed(true);
    onZoomChange?.(true);
  }, [onZoomChange]);

  // The metrics of a group share an axis, labelled in the unit of the first one
  const axisUnit = metrics[0]?.unit;

  const chartOptions = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      spanGaps: true,
      interaction: {
        mode: 'index' as const,
        intersect: false,
      },
      scales: {
        x: {
          ticks: {
            maxTicksAuto: 8,
            color: COLORS.neutral,
            font: {
              size: 11,
            },
          },
          grid: {
            display: false,
          },
        },
        y: {
          min: 0,
          grid: {
            color: 'rgba(0, 0, 0, 0.05)',
          },
          ticks: {
            callback: (value: number | string) => formatValueWithUnit(Number(value), axisUnit),
          },
        },
      },
      plugins: {
        legend: {
          display: true,
          position: 'top' as const,
          labels: {
            boxWidth: 12,
            boxHeight: 12,
            color: COLORS.neutral,
          },
        },
        tooltip: {
          events: ['click'] as const,
          enabled: false,
          external: externalTooltip,
        },
        zoom: {
          pan: {
            enabled: true,
            mode: 'xy' as const,
            modifierKey: 'shift' as const,
          },
          zoom: {
            drag: {
              enabled: true,
              backgroundColor: 'rgba(59, 130, 246, 0.1)',
            },
            mode: 'x' as const,
            onZoomComplete: handleZoomComplete,
          },
        },
      },
    }),
    [externalTooltip, handleZoomComplete, axisUnit]
  );

  const isAllView = limit <= 0;

  const chartData = useMemo(
    () => ({
      labels: rows.map((row) =>
        new Date(row.measuredAt).toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })
      ),
      datasets: metrics.map((metric, index) => {
        const color = GROUP_COLORS[index % GROUP_COLORS.length];
        const markerColors = rows.map((row) => {
          const point = row.points[index];
          return point?.isRegression ? COLORS.negative : point?.isImprovement ? COLORS.positive : color;
        });
        const isFlagged = (row: GroupRow) =>
          Boolean(row.points[index]?.isRegression || row.points[index]?.isImprovement);

        return {
          label: metric.name,
          data: rows.map((row) => row.points[index]?.value ?? null),
          borderColor: color,
          backgroundColor: color,
          borderWidth: 2,
          pointRadius: isAllView ? 0 : rows.map((row) => (isFlagged(row) ? 6 : 2)),
          pointHoverRadius: isAllView ? 3 : rows.map((row) => (isFlagged(row) ? 8 : 4)),
          pointBackgroundColor: isAllView ? color : markerColors,
          pointBorderColor: isAllView ? color : markerColors,
          tension: 0.1,
        };
      }),
    }),
    [rows, metrics, isAllView]
  );

  if (isLoading) {
    return (
      <div style={{ textAlign: 'center', padding: '3rem' }}>
        <Spinner />
      </div>
    );
  }

  if (!rows.length) {
    return (
      <Notice status="info" isDismissible={false}>
        No performance data recorded yet for these metrics.
      </Notice>
    );
  }

  return (
    <div style={{ padding: '1.5rem', position: 'relative' }}>
      <div style={{ height: '400px' }}>
        <Line key={isAllView ? 'all' : 'detail'} ref={chartRef} data={chartData} options={chartOptions} />
      </div>
      <GraphTooltip tooltipData={tooltipData} repoUrl={repoUrl} />
      {isDownsampled && (
        <div style={{ textAlign: 'right', fontSize: '0.75rem', color: COLORS.neutral, marginTop: '0.25rem' }}>
          Showing a sample of the data points
        </div>
      )}
    </div>
  );
});

type DashboardCard =
  | { kind: 'metric'; metric: Metric }
  | { kind: 'group'; name: string; metrics: Metric[] };

/**
 * Metrics with the same groupName share one card, placed where the first of them is.
 * Metrics without a group keep a card each.
 */
function toCards(metrics: Metric[]): DashboardCard[] {
  const cards: DashboardCard[] = [];
  const groups = new Map<string, Metric[]>();

  for (const metric of metrics) {
    if (!metric.groupName) {
      cards.push({ kind: 'metric', metric });
      continue;
    }
    let members = groups.get(metric.groupName);
    if (!members) {
      members = [];
      groups.set(metric.groupName, members);
      cards.push({ kind: 'group', name: metric.groupName, metrics: members });
    }
    members.push(metric);
  }

  return cards;
}

export interface MetricsDashboardContentProps {
  owner: string;
  repo: string;
  repoUrl?: string;
}

/**
 * Shared metrics dashboard content - used by both authenticated and public wrappers
 */
export function MetricsDashboardContent({ owner, repo, repoUrl }: MetricsDashboardContentProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const chartRef = useRef<MetricChartHandle>(null);

  const selectedMetricKey = searchParams.get('metric');
  const [limit, setLimit] = useState(200);
  const [isZoomed, setIsZoomed] = useState(false);

  const {
    data: metrics,
    isLoading: metricsLoading,
    error: metricsError,
  } = useQuery(metricsQueryOptions(owner, repo));

  // Find selected metric or default to first visible one
  const visibleMetrics = metrics?.filter((m) => m.defaultVisible) || [];
  const hiddenMetrics = metrics?.filter((m) => !m.defaultVisible) || [];
  const selectedMetric =
    metrics?.find((m) => m.key === selectedMetricKey) || visibleMetrics[0] || metrics?.[0];
  const cardMetrics = visibleMetrics.length > 0 ? visibleMetrics : metrics || [];

  // A grouped metric opens its group's chart, with the metrics shown beside it: the
  // cards' metrics, or for one picked from "Other", the other hidden ones.
  const selectedGroup = selectedMetric?.groupName
    ? (cardMetrics.includes(selectedMetric) ? cardMetrics : hiddenMetrics).filter(
        (m) => m.groupName === selectedMetric.groupName
      )
    : null;

  // Update URL when metric changes
  const handleSelectMetric = (metric: Metric) => {
    setSearchParams({ metric: metric.key });
  };

  const handleResetZoom = () => {
    chartRef.current?.resetZoom();
  };

  if (metricsLoading) {
    return (
      <div style={{ textAlign: 'center', padding: '3rem' }}>
        <Spinner />
      </div>
    );
  }

  if (metricsError) {
    return (
      <Notice status="error" isDismissible={false}>
        {(metricsError as Error).message || 'Failed to load metrics'}
      </Notice>
    );
  }

  if (!metrics?.length) {
    return (
      <Notice status="info" isDismissible={false}>
        No metrics available for this repository.
      </Notice>
    );
  }

  return (
    <>
      {/* Metric cards grid */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
          gap: '0.75rem',
          marginBottom: '1.5rem',
        }}
      >
        {toCards(cardMetrics).map((card) =>
          card.kind === 'group' ? (
            <MetricGroupCard
              key={`group-${card.name}`}
              name={card.name}
              metrics={card.metrics}
              owner={owner}
              repo={repo}
              isActive={!!selectedMetric && card.metrics.includes(selectedMetric)}
              onSelect={() => handleSelectMetric(card.metrics[0])}
            />
          ) : (
            <MetricCard
              key={card.metric.id}
              metric={card.metric}
              owner={owner}
              repo={repo}
              isActive={selectedMetric?.id === card.metric.id}
              onSelect={() => handleSelectMetric(card.metric)}
            />
          )
        )}
        {hiddenMetrics.length > 0 && (
          <OtherMetricsCard
            metrics={hiddenMetrics}
            selectedMetricKey={selectedMetricKey || undefined}
            onSelect={handleSelectMetric}
          />
        )}
      </div>

      {/* Chart controls and chart */}
      {selectedMetric && (
        <div
          style={{
            border: `1px solid ${COLORS.border}`,
            borderRadius: '4px',
            overflow: 'hidden',
          }}
        >
          {/* Header: Metric name | Reset Zoom */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              borderBottom: `1px solid ${COLORS.border}`,
              padding: '0.75rem 1rem',
              backgroundColor: COLORS.cardBg,
            }}
          >
            <div
              style={{
                fontSize: '0.875rem',
                fontWeight: 500,
                color: '#1e1e1e',
              }}
            >
              {selectedGroup ? selectedMetric.groupName : selectedMetric.name}
            </div>
            <Button
              variant="secondary"
              disabled={!isZoomed}
              onClick={handleResetZoom}
              style={{ opacity: isZoomed ? 1 : 0.5 }}
            >
              Reset Zoom
            </Button>
          </div>

          {selectedGroup ? (
            <MetricGroupChart
              key={selectedMetric.groupName}
              ref={chartRef}
              metrics={selectedGroup}
              owner={owner}
              repo={repo}
              limit={limit}
              repoUrl={repoUrl}
              onZoomChange={setIsZoomed}
            />
          ) : (
            <MetricChart
              ref={chartRef}
              metric={selectedMetric}
              owner={owner}
              repo={repo}
              limit={limit}
              repoUrl={repoUrl}
              onZoomChange={setIsZoomed}
            />
          )}

          {/* Footer: Limit tabs | Tip */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '0.5rem 1rem',
              borderTop: `1px solid ${COLORS.border}`,
              backgroundColor: COLORS.cardBg,
            }}
          >
            <LimitPicker limit={limit} onChange={setLimit} />
            <div
              style={{
                fontSize: '0.75rem',
                color: COLORS.neutral,
              }}
            >
              <strong>Tip:</strong> Click to see commit. Drag to zoom, Shift+drag to pan.
            </div>
          </div>
        </div>
      )}
    </>
  );
}
