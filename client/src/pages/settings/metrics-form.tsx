import { useState } from 'react';
import {
  Card,
  CardBody,
  Modal,
  Button,
  Notice,
  Spinner,
  TextControl,
  CheckboxControl,
  ToggleControl,
  __experimentalNumberControl as NumberControl,
} from '@wordpress/components';
import { useQuery } from '@tanstack/react-query';
import {
  metricsQueryOptions,
  metricsTokenQueryOptions,
  metricsPublicStatusQueryOptions,
  useCreateMetricMutation,
  useUpdateMetricMutation,
  useDeleteMetricMutation,
  useRegenerateMetricsTokenMutation,
  useUpdateMetricsPublicStatusMutation,
} from '@/data/queries/metrics';
import { Metric } from '@/data/api/metrics/types';
import { getErrorMessage } from '@/utils/error-handling';
import ConfirmationModal from '@/components/confirmation-modal';

// Shown in place of the token once one exists. The plaintext is never sent on read.
const TOKEN_MASK = '********';

interface MetricsFormProps {
  owner: string;
  repo: string;
}

interface MetricFormState {
  key: string;
  name: string;
  unit: string;
  priority: number;
  defaultVisible: boolean;
  minRegressionDelta: number;
  groupName: string;
}

const emptyMetricForm: MetricFormState = {
  key: '',
  name: '',
  unit: '',
  priority: 0,
  defaultVisible: true,
  minRegressionDelta: 0,
  groupName: '',
};

function MetricsForm({ owner, repo }: MetricsFormProps) {
  // Fetch metrics list
  const {
    data: metrics,
    isLoading: metricsLoading,
    error: metricsError,
  } = useQuery(metricsQueryOptions(owner, repo));

  // Fetch token status
  const {
    data: tokenStatus,
    isLoading: tokenLoading,
  } = useQuery(metricsTokenQueryOptions(owner, repo));

  // Fetch public status
  const {
    data: publicStatus,
    isLoading: publicStatusLoading,
  } = useQuery(metricsPublicStatusQueryOptions(owner, repo));

  // Mutations
  const createMutation = useCreateMetricMutation(owner, repo);
  const updatePublicStatusMutation = useUpdateMetricsPublicStatusMutation(owner, repo);
  const updateMutation = useUpdateMetricMutation(owner, repo);
  const deleteMutation = useDeleteMetricMutation(owner, repo);
  const regenerateTokenMutation = useRegenerateMetricsTokenMutation(owner, repo);

  // Local state
  const [isAddingMetric, setIsAddingMetric] = useState(false);
  const [editingMetricId, setEditingMetricId] = useState<number | null>(null);
  const [formState, setFormState] = useState<MetricFormState>(emptyMetricForm);
  const [deleteMetricId, setDeleteMetricId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Plaintext token, held only in component state immediately after generate/regenerate.
  // Cleared when the reveal modal is dismissed - never written to any cache.
  const [freshToken, setFreshToken] = useState<string | null>(null);
  // Whether the regenerate-confirmation modal is open.
  const [showRegenerateConfirm, setShowRegenerateConfirm] = useState(false);
  // Feedback rendered inside the reveal modal after a copy attempt.
  const [copyFeedback, setCopyFeedback] = useState<
    { status: 'success' | 'error'; message: string } | null
  >(null);

  // Whether a token has been generated. The plaintext is never sent on read.
  const tokenSet = tokenStatus ?? false;

  // Get the metric being deleted
  const metricToDelete = deleteMetricId !== null
    ? metrics?.find(m => m.id === deleteMetricId)
    : null;

  const editingMetric = editingMetricId !== null ? metrics?.find((m) => m.id === editingMetricId) : null;
  const groupNames = [...new Set(metrics?.map((m) => m.groupName).filter((name): name is string => !!name))];

  // Validate key format
  const isKeyValid = /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(formState.key);
  const isNameValid = formState.name.trim().length > 0;

  function handleStartAdd() {
    setIsAddingMetric(true);
    setEditingMetricId(null);
    setFormState(emptyMetricForm);
    setError(null);
  }

  function handleStartEdit(metric: Metric) {
    setIsAddingMetric(false);
    setEditingMetricId(metric.id);
    setFormState({
      key: metric.key,
      name: metric.name,
      unit: metric.unit || '',
      priority: metric.priority,
      defaultVisible: metric.defaultVisible,
      minRegressionDelta: metric.minRegressionDelta ?? 0,
      groupName: metric.groupName ?? '',
    });
    setError(null);
  }

  function handleCancelForm() {
    setIsAddingMetric(false);
    setEditingMetricId(null);
    setFormState(emptyMetricForm);
    setError(null);
  }

  async function handleSaveMetric() {
    setError(null);

    try {
      if (isAddingMetric) {
        await createMutation.mutateAsync({
          key: formState.key,
          name: formState.name.trim(),
          unit: formState.unit.trim() || undefined,
          priority: formState.priority,
          defaultVisible: formState.defaultVisible,
          minRegressionDelta: formState.minRegressionDelta,
          groupName: formState.groupName.trim() || undefined,
        });
        setSuccess('Metric created successfully');
      } else if (editingMetricId !== null) {
        const groupName = formState.groupName.trim() || null;
        const groupChanged = groupName !== (editingMetric?.groupName ?? null);
        await updateMutation.mutateAsync({
          id: editingMetricId,
          data: {
            name: formState.name.trim(),
            unit: formState.unit.trim() || undefined,
            priority: formState.priority,
            defaultVisible: formState.defaultVisible,
            minRegressionDelta: formState.minRegressionDelta,
            // Sent only when it changes, so saving other fields never depends on groups
            ...(groupChanged ? { groupName } : {}),
          },
        });
        setSuccess('Metric updated successfully');
      }

      handleCancelForm();
      setTimeout(() => setSuccess(null), 3000);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to save metric'));
    }
  }

  async function handleConfirmDelete() {
    if (deleteMetricId === null) return;

    setError(null);
    try {
      await deleteMutation.mutateAsync(deleteMetricId);
      setDeleteMetricId(null);
      setSuccess('Metric deleted successfully');
      setTimeout(() => setSuccess(null), 3000);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to delete metric'));
    }
  }

  function handleRegenerateClick() {
    setError(null);
    if (tokenSet) {
      setShowRegenerateConfirm(true);
    } else {
      void performRegenerate();
    }
  }

  async function performRegenerate() {
    setError(null);
    setShowRegenerateConfirm(false);

    try {
      const newToken = await regenerateTokenMutation.mutateAsync();
      setFreshToken(newToken);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to regenerate token'));
    }
  }

  async function handleCopyFreshToken() {
    if (!freshToken) return;
    try {
      await navigator.clipboard.writeText(freshToken);
      setCopyFeedback({ status: 'success', message: 'Token copied to clipboard' });
    } catch {
      setCopyFeedback({
        status: 'error',
        message: 'Could not copy to clipboard. Please select and copy the token manually.',
      });
    }
  }

  function handleDismissFreshToken() {
    setFreshToken(null);
    setCopyFeedback(null);
    // The mutation keeps its result until its observer lets go of it.
    regenerateTokenMutation.reset();
  }

  async function handleTogglePublic() {
    const newValue = !publicStatus?.isPublic;
    setError(null);

    try {
      await updatePublicStatusMutation.mutateAsync(newValue);
      setSuccess(newValue ? 'Dashboard is now public' : 'Dashboard is now private');
      setTimeout(() => setSuccess(null), 3000);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to update public status'));
    }
  }

  function handleCopyPublicUrl() {
    const publicUrl = `${window.location.origin}/public/${owner}/${repo}/metrics`;
    navigator.clipboard.writeText(publicUrl);
    setSuccess('Public URL copied to clipboard');
    setTimeout(() => setSuccess(null), 3000);
  }

  if (metricsLoading || tokenLoading || publicStatusLoading) {
    return (
      <div style={{ textAlign: 'center', padding: '2rem' }}>
        <Spinner />
        <p style={{ marginTop: '0.5rem', color: '#666' }}>Loading metrics...</p>
      </div>
    );
  }

  if (metricsError) {
    return (
      <Notice status="error" isDismissible={false}>
        {getErrorMessage(metricsError, 'Failed to load metrics')}
      </Notice>
    );
  }

  const isSaving = createMutation.isPending || updateMutation.isPending;
  const isFormOpen = isAddingMetric || editingMetricId !== null;

  return (
    <div>
      {/* Success/Error Notices */}
      {success && (
        <div style={{ marginBottom: '1rem' }}>
          <Notice status="success" isDismissible onRemove={() => setSuccess(null)}>
            {success}
          </Notice>
        </div>
      )}
      {error && (
        <div style={{ marginBottom: '1rem' }}>
          <Notice status="error" isDismissible onRemove={() => setError(null)}>
            {error}
          </Notice>
        </div>
      )}

      {/* Metrics List */}
      <Card>
        <CardBody>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <div>
              <h2 style={{ margin: 0 }}>Performance Metrics</h2>
              <p style={{ margin: '0.5rem 0 0 0', color: '#666', fontSize: '0.875rem' }}>
                Define metrics to track from your CI/CD pipeline.
              </p>
            </div>
            {!isFormOpen && (
              <Button variant="primary" onClick={handleStartAdd}>
                Add Metric
              </Button>
            )}
          </div>

          {/* Add/Edit Form */}
          {isFormOpen && (
            <div style={{
              padding: '1rem',
              marginBottom: '1rem',
              backgroundColor: '#f6f7f7',
              borderRadius: '4px',
              border: '1px solid #ddd',
            }}>
              <h3 style={{ margin: '0 0 1rem 0', fontSize: '1rem' }}>
                {isAddingMetric ? 'Add New Metric' : 'Edit Metric'}
              </h3>

              <div style={{ display: 'grid', gap: '1rem' }}>
                {isAddingMetric && (
                  <TextControl
                    label="Key"
                    help="Unique identifier (letters, numbers, underscores, dashes)"
                    value={formState.key}
                    onChange={(value) => setFormState(prev => ({ ...prev, key: value }))}
                    placeholder="e.g., bundle_size"
                  />
                )}

                <TextControl
                  label="Display Name"
                  value={formState.name}
                  onChange={(value) => setFormState(prev => ({ ...prev, name: value }))}
                  placeholder="e.g., Bundle Size"
                />

                <TextControl
                  label="Unit (optional)"
                  help="e.g., KB, ms, %"
                  value={formState.unit}
                  onChange={(value) => setFormState(prev => ({ ...prev, unit: value }))}
                  placeholder="e.g., KB"
                />

                <TextControl
                  label="Group (optional)"
                  help={
                    'Metrics with the same group show in one card and one chart, as lines on the same axis. Give them the same unit.' +
                    (groupNames.length ? ` Groups so far: ${groupNames.join(', ')}.` : '')
                  }
                  value={formState.groupName}
                  onChange={(value) => setFormState(prev => ({ ...prev, groupName: value }))}
                  placeholder="e.g., Page Load"
                />

                <NumberControl
                  label="Priority"
                  help="Lower values appear first"
                  value={formState.priority}
                  onChange={(value) => setFormState(prev => ({ ...prev, priority: parseInt(value || '0', 10) }))}
                  min={0}
                  max={1000}
                />

                <NumberControl
                  label="Regression noise floor"
                  help="Ignore changes smaller than this when flagging regressions and improvements. Compared against stored metric values (baseline-normalized for repos that submit base metrics), not the auto-scaled numbers shown on the chart. 0 disables the floor."
                  value={formState.minRegressionDelta}
                  onChange={(value) => setFormState(prev => ({ ...prev, minRegressionDelta: parseFloat(value || '0') || 0 }))}
                  min={0}
                  step="any"
                />

                <CheckboxControl
                  label="Visible by default"
                  checked={formState.defaultVisible}
                  onChange={(value) => setFormState(prev => ({ ...prev, defaultVisible: value }))}
                />
              </div>

              <div style={{ display: 'flex', gap: '0.5rem', marginTop: '1rem' }}>
                <Button
                  variant="primary"
                  onClick={handleSaveMetric}
                  disabled={isSaving || !isNameValid || (isAddingMetric && !isKeyValid)}
                  isBusy={isSaving}
                >
                  {isSaving ? 'Saving...' : 'Save'}
                </Button>
                <Button variant="secondary" onClick={handleCancelForm} disabled={isSaving}>
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {/* Metrics Table */}
          {metrics && metrics.length > 0 ? (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid #ddd', textAlign: 'left' }}>
                  <th style={{ padding: '0.75rem 0.5rem' }}>Key</th>
                  <th style={{ padding: '0.75rem 0.5rem' }}>Name</th>
                  <th style={{ padding: '0.75rem 0.5rem' }}>Unit</th>
                  <th style={{ padding: '0.75rem 0.5rem' }}>Group</th>
                  <th style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>Priority</th>
                  <th style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>Noise floor</th>
                  <th style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>Visible</th>
                  <th style={{ padding: '0.75rem 0.5rem', textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {metrics.map((metric) => (
                  <tr key={metric.id} style={{ borderBottom: '1px solid #eee' }}>
                    <td style={{ padding: '0.75rem 0.5rem' }}>
                      <code style={{ backgroundColor: '#f0f0f0', padding: '0.125rem 0.375rem', borderRadius: '3px' }}>
                        {metric.key}
                      </code>
                    </td>
                    <td style={{ padding: '0.75rem 0.5rem' }}>{metric.name}</td>
                    <td style={{ padding: '0.75rem 0.5rem', color: '#666' }}>{metric.unit || '—'}</td>
                    <td style={{ padding: '0.75rem 0.5rem', color: '#666' }}>{metric.groupName || '—'}</td>
                    <td style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>{metric.priority}</td>
                    <td style={{ padding: '0.75rem 0.5rem', textAlign: 'center', color: '#666' }}>
                      {metric.minRegressionDelta || '—'}
                    </td>
                    <td style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>
                      {metric.defaultVisible ? 'Yes' : 'No'}
                    </td>
                    <td style={{ padding: '0.75rem 0.5rem', textAlign: 'right' }}>
                      <Button
                        variant="tertiary"
                        onClick={() => handleStartEdit(metric)}
                        disabled={isFormOpen}
                        size="small"
                      >
                        Edit
                      </Button>
                      <Button
                        variant="tertiary"
                        isDestructive
                        onClick={() => setDeleteMetricId(metric.id)}
                        disabled={isFormOpen}
                        size="small"
                      >
                        Delete
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div style={{
              padding: '2rem',
              textAlign: 'center',
              color: '#666',
              backgroundColor: '#f9f9f9',
              borderRadius: '4px',
            }}>
              <p style={{ margin: 0 }}>No metrics defined yet.</p>
              <p style={{ margin: '0.5rem 0 0 0', fontSize: '0.875rem' }}>
                Add metrics to start tracking performance data from your CI/CD pipeline.
              </p>
            </div>
          )}
        </CardBody>
      </Card>

      {/* API Token Section */}
      <Card style={{ marginTop: '1.5rem' }}>
        <CardBody>
          <h2 style={{ margin: '0 0 0.5rem 0' }}>API Token</h2>
          <p style={{ margin: '0 0 1rem 0', color: '#666', fontSize: '0.875rem' }}>
            Use this token to authenticate metric submissions from your CI/CD pipeline.
          </p>

          <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '1rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flex: 1, minWidth: 0 }}>
              <strong style={{ flexShrink: 0 }}>Token:</strong>
              {tokenSet ? (
                <div
                  style={{
                    padding: '0.5rem 0.75rem',
                    backgroundColor: '#f0f0f0',
                    border: '1px solid #ddd',
                    borderRadius: '4px',
                    fontFamily: 'monospace',
                    fontSize: '0.875rem',
                    color: '#666',
                    flex: 1,
                  }}
                >
                  {TOKEN_MASK}
                </div>
              ) : (
                <span style={{ color: '#999' }}>Not generated</span>
              )}
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexShrink: 0 }}>
              <Button
                variant={tokenSet ? 'secondary' : 'primary'}
                onClick={handleRegenerateClick}
                disabled={regenerateTokenMutation.isPending}
                isBusy={regenerateTokenMutation.isPending}
                size="small"
              >
                {tokenSet ? 'Regenerate' : 'Generate Token'}
              </Button>
            </div>
          </div>

          {tokenSet && (
            <p style={{ margin: '0 0 1rem 0', color: '#666', fontSize: '0.8125rem' }}>
              Your token is securely stored. For security, it is shown only once at the moment it is generated. Click "Regenerate" to issue a new token.
            </p>
          )}

          <div style={{ marginTop: '1.5rem' }}>
            <h3 style={{ margin: '0 0 0.5rem 0', fontSize: '0.875rem' }}>Usage Example</h3>
            <pre style={{
              backgroundColor: '#1e1e1e',
              color: '#d4d4d4',
              padding: '1rem',
              borderRadius: '4px',
              fontSize: '0.8125rem',
              overflow: 'auto',
              margin: 0,
            }}>
{`curl -X POST "${window.location.origin}/api/log?token=YOUR_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{
    "metrics": {
      "bundle_size": 1234567,
      "build_time": 45.2
    },
    "hash": "abc123def456",
    "branch": "main",
    "timestamp": "2024-01-15T10:30:00Z"
  }'`}
            </pre>
          </div>
        </CardBody>
      </Card>

      {/* Public Dashboard Section */}
      <Card style={{ marginTop: '1.5rem' }}>
        <CardBody>
          <h2 style={{ margin: '0 0 0.5rem 0' }}>Public Dashboard</h2>
          <p style={{ margin: '0 0 1rem 0', color: '#666', fontSize: '0.875rem' }}>
            Make your metrics dashboard publicly accessible without authentication.
            Only metrics marked as "Visible by default" will be shown publicly.
          </p>

          <ToggleControl
            label="Enable public dashboard"
            checked={publicStatus?.isPublic ?? false}
            onChange={handleTogglePublic}
            disabled={updatePublicStatusMutation.isPending}
          />

          {publicStatus?.isPublic && (
            <div style={{
              marginTop: '1rem',
              padding: '0.75rem',
              backgroundColor: '#f0f6fc',
              borderRadius: '4px',
            }}>
              <strong>Public URL:</strong>
              <div style={{
                marginTop: '0.5rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
              }}>
                <code style={{
                  backgroundColor: '#fff',
                  padding: '0.5rem 0.75rem',
                  borderRadius: '4px',
                  fontFamily: 'monospace',
                  fontSize: '0.8125rem',
                  wordBreak: 'break-all',
                  flex: 1,
                  border: '1px solid #ddd',
                }}>
                  {`${window.location.origin}/public/${owner}/${repo}/metrics`}
                </code>
                <Button variant="secondary" onClick={handleCopyPublicUrl} size="small">
                  Copy
                </Button>
              </div>
            </div>
          )}
        </CardBody>
      </Card>

      {/* Delete Confirmation Modal */}
      {deleteMetricId !== null && metricToDelete && (
        <ConfirmationModal
          title="Delete Metric"
          message={
            <p>
              Are you sure you want to delete the metric <strong>{metricToDelete.name}</strong> ({metricToDelete.key})?
              This will also delete all historical data for this metric.
            </p>
          }
          confirmLabel="Delete Metric"
          isDestructive
          onConfirm={handleConfirmDelete}
          onCancel={() => setDeleteMetricId(null)}
          isLoading={deleteMutation.isPending}
        />
      )}

      {/* Regenerate Confirmation Modal */}
      {showRegenerateConfirm && (
        <ConfirmationModal
          title="Regenerate API Token"
          message={
            <p>
              This will invalidate the current token. Any CI/CD scripts using the old token
              will stop working until they are updated with the new token. Continue?
            </p>
          }
          confirmLabel="Regenerate Token"
          isDestructive
          onConfirm={performRegenerate}
          onCancel={() => setShowRegenerateConfirm(false)}
          isLoading={regenerateTokenMutation.isPending}
        />
      )}

      {/* One-Time Token Reveal Modal */}
      {freshToken && (
        <Modal
          title="New API Token"
          onRequestClose={handleDismissFreshToken}
          isDismissible={false}
          shouldCloseOnEsc={false}
          shouldCloseOnClickOutside={false}
        >
          <div style={{ minWidth: '480px' }}>
            <div style={{ marginBottom: '1rem' }}>
              <Notice status="warning" isDismissible={false}>
                <strong>Copy this token now.</strong> For security reasons, it will not be shown again. If you lose it, you will need to regenerate a new one.
              </Notice>
            </div>

            <div style={{ marginBottom: '1rem' }}>
              <code
                style={{
                  display: 'block',
                  backgroundColor: '#f0f0f0',
                  padding: '0.75rem 1rem',
                  borderRadius: '4px',
                  fontFamily: 'monospace',
                  fontSize: '0.875rem',
                  wordBreak: 'break-all',
                  border: '1px solid #ddd',
                }}
              >
                {freshToken}
              </code>
            </div>

            {copyFeedback && (
              <div style={{ marginBottom: '1rem' }}>
                <Notice
                  status={copyFeedback.status}
                  isDismissible={false}
                >
                  {copyFeedback.message}
                </Notice>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <Button variant="secondary" onClick={() => void handleCopyFreshToken()}>
                Copy
              </Button>
              <Button variant="primary" onClick={handleDismissFreshToken}>
                Done
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

export default MetricsForm;
