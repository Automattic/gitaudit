import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Spinner } from '@wordpress/components';
import { perfSummaryQueryOptions } from '@/data/queries/perf';
import type { Metric } from '@/data/api/metrics/types';
import { formatValueWithUnit } from '@/lib/format';

// Colors for trend indicators
const COLORS = {
  positive: '#00a32a',
  negative: '#d63638',
  neutral: '#50575e',
  primary: '#3858e9',
};

// Format number with commas and max 2 decimal places
const formatNumber = (num: number) =>
  num.toLocaleString(undefined, { maximumFractionDigits: 2 });

export interface MetricSummaryProps {
  metric: Metric;
  owner: string;
  repo: string;
}

type Sentiment = 'positive' | 'negative' | 'neutral';

/** A metric's recent average, and how it changed against the commits before. */
function useMetricSummary(metric: Metric, owner: string, repo: string) {
  const { data, isLoading } = useQuery({
    ...perfSummaryQueryOptions(owner, repo),
    select: (summaries) => summaries[metric.id],
  });

  // Calculate change percentage
  let change: number | null = null;
  let sentiment: Sentiment = 'neutral';

  if (data?.average && data?.previous) {
    change = (data.average - data.previous) / data.previous;

    // Lower is always better: increase = negative, decrease = positive
    if (Math.abs(change) >= 0.05) {
      sentiment = change > 0 ? 'negative' : 'positive';
    }
  }

  return { data, isLoading, change, sentiment };
}

function ChangeBadge({ change, sentiment }: { change: number | null; sentiment: Sentiment }) {
  if (change === null || sentiment === 'neutral') {
    return null;
  }

  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '0.25rem 0.5rem',
        borderRadius: '4px',
        fontSize: '0.75rem',
        fontWeight: 500,
        backgroundColor:
          sentiment === 'positive'
            ? 'rgba(0, 163, 42, 0.1)'
            : 'rgba(214, 54, 56, 0.1)',
        color: sentiment === 'positive' ? COLORS.positive : COLORS.negative,
      }}
      title="Change compared to previous 20 commits"
    >
      <span style={{ marginRight: '0.25rem' }}>{change > 0 ? '↑' : '↓'}</span>
      {change > 0 ? '+' : ''}
      {formatNumber(change * 100)}%
    </div>
  );
}

/**
 * Metric summary content showing name, average value, and change percentage.
 * This is the content only - wrap it in your own card/container with desired styling.
 */
export function MetricSummary({ metric, owner, repo }: MetricSummaryProps) {
  const { data, isLoading, change, sentiment } = useMetricSummary(metric, owner, repo);

  if (isLoading) {
    return (
      <>
        <div
          style={{
            fontSize: '0.875rem',
            fontWeight: 500,
            color: '#1e1e1e',
            marginBottom: '0.5rem',
          }}
        >
          {metric.name}
        </div>
        <div style={{ padding: '0.5rem 0' }}>
          <Spinner />
        </div>
      </>
    );
  }

  return (
    <>
      <div
        style={{
          fontSize: '0.875rem',
          fontWeight: 500,
          color: '#1e1e1e',
          marginBottom: '0.5rem',
        }}
      >
        {metric.name}
      </div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'baseline',
          flexWrap: 'wrap',
          gap: '0.5rem',
        }}
      >
        {data?.average !== null && data?.average !== undefined && (
          <div
            style={{
              fontSize: '1.5rem',
              fontWeight: 600,
              color: COLORS.primary,
              fontFamily: 'monospace',
            }}
            title="Average of last 20 commits (normalized)"
          >
            {formatValueWithUnit(data.average, metric.unit)}
            {metric.unit && (
              <span
                style={{
                  fontSize: '0.75rem',
                  marginLeft: '0.25rem',
                  color: COLORS.neutral,
                }}
              >
                {metric.unit}
              </span>
            )}
          </div>
        )}

        <ChangeBadge change={change} sentiment={sentiment} />

      </div>
    </>
  );
}

/**
 * One line of a group's summary: the metric's color, name, average and change.
 */
function MetricGroupRow({
  metric,
  color,
  owner,
  repo,
}: {
  metric: Metric;
  color: string;
  owner: string;
  repo: string;
}) {
  const { data, isLoading, change, sentiment } = useMetricSummary(metric, owner, repo);

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '0.5rem',
        marginTop: '0.375rem',
      }}
    >
      <span style={{ fontSize: '0.8125rem', color: COLORS.neutral, flex: '1 1 100%', minWidth: 0 }}>
        <span
          aria-hidden="true"
          style={{
            display: 'inline-block',
            width: '10px',
            height: '10px',
            borderRadius: '2px',
            backgroundColor: color,
            marginRight: '0.375rem',
          }}
        />
        {metric.name}
      </span>
      {isLoading ? (
        <Spinner style={{ margin: 0 }} />
      ) : (
        <>
          {data?.average !== null && data?.average !== undefined && (
            <span
              style={{ fontSize: '1rem', fontWeight: 600, color: COLORS.primary, fontFamily: 'monospace' }}
              title="Average of last 20 commits (normalized)"
            >
              {formatValueWithUnit(data.average, metric.unit)}
              {metric.unit && (
                <span style={{ fontSize: '0.75rem', marginLeft: '0.25rem', color: COLORS.neutral }}>
                  {metric.unit}
                </span>
              )}
            </span>
          )}
          <ChangeBadge change={change} sentiment={sentiment} />
        </>
      )}
    </div>
  );
}

export interface MetricGroupSummaryProps {
  name: string;
  metrics: Metric[];
  /** The color of each metric's line on the chart, in the same order */
  colors: string[];
  owner: string;
  repo: string;
}

/**
 * Summary content for metrics that share a group: the group's name and its first metric,
 * with a button that shows the others.
 */
export function MetricGroupSummary({ name, metrics, colors, owner, repo }: MetricGroupSummaryProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const shownMetrics = isExpanded ? metrics : metrics.slice(0, 1);
  const hiddenCount = metrics.length - 1;

  return (
    <>
      <div
        style={{
          fontSize: '0.875rem',
          fontWeight: 500,
          color: '#1e1e1e',
          marginBottom: '0.25rem',
        }}
      >
        {name}
      </div>
      {shownMetrics.map((metric, index) => (
        <MetricGroupRow
          key={metric.id}
          metric={metric}
          color={colors[index % colors.length]}
          owner={owner}
          repo={repo}
        />
      ))}
      {hiddenCount > 0 && (
        <button
          type="button"
          aria-expanded={isExpanded}
          // The card around this selects the group on click
          onClick={(event) => {
            event.stopPropagation();
            setIsExpanded(!isExpanded);
          }}
          onKeyDown={(event) => event.stopPropagation()}
          style={{
            marginTop: '0.5rem',
            padding: 0,
            border: 'none',
            background: 'none',
            color: COLORS.primary,
            cursor: 'pointer',
            fontFamily: 'inherit',
            fontSize: '0.75rem',
          }}
        >
          {isExpanded ? 'Show less' : `+${hiddenCount} more`}
        </button>
      )}
    </>
  );
}

export default MetricSummary;
