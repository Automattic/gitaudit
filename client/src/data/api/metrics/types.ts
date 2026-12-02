export interface Metric {
  id: number;
  repoId: number;
  key: string;
  name: string;
  unit: string | null;
  priority: number;
  defaultVisible: boolean;
  minRegressionDelta: number;
  /** Metrics with the same group share one card and one chart */
  groupName?: string | null;
  createdAt: string;
}

export interface CreateMetricInput {
  key: string;
  name: string;
  unit?: string;
  priority?: number;
  defaultVisible?: boolean;
  minRegressionDelta?: number;
  groupName?: string;
}

export interface UpdateMetricInput {
  name?: string;
  unit?: string;
  priority?: number;
  defaultVisible?: boolean;
  minRegressionDelta?: number;
  groupName?: string | null;
}
