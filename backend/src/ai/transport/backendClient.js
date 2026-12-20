import { ExternalServiceError } from '../../shared/index.js';

export function createBackendClient({ backendUrl, workerApiKey, fetchImpl = fetch }) {
  const base = backendUrl.replace(/\/$/, '');

  return {
    async submitAnalysisResult(incidentId, analysis) {
      const response = await fetchImpl(
        `${base}/v1/internal/incidents/${encodeURIComponent(incidentId)}/analysis-results`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Worker-Key': workerApiKey,
            ...(analysis?.correlationId ? { 'X-Correlation-Id': analysis.correlationId } : {})
          },
          body: JSON.stringify(analysis)
        }
      );

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new ExternalServiceError(
          `Backend rejected analysis result submission: HTTP ${response.status} ${text}`.trim()
        );
      }

      return response.json();
    },

    async fetchProjectLogs(projectId, { service, from, to, limit = 30 } = {}) {
      const params = new URLSearchParams();
      if (service) params.set('service', service);
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      params.set('limit', String(limit));

      const response = await fetchImpl(
        `${base}/v1/projects/${encodeURIComponent(projectId)}/logs?${params.toString()}`,
        {
          headers: { 'X-Worker-Key': workerApiKey }
        }
      );

      if (!response.ok) {
        throw new ExternalServiceError(`Failed to fetch bounded project logs: HTTP ${response.status}`);
      }
      const data = await response.json();
      return Array.isArray(data.logs) ? data.logs : [];
    },

    async fetchProjectIncidents(projectId, { limit = 5 } = {}) {
      const params = new URLSearchParams({ limit: String(limit) });
      const response = await fetchImpl(
        `${base}/v1/projects/${encodeURIComponent(projectId)}/incidents?${params.toString()}`,
        {
          headers: { 'X-Worker-Key': workerApiKey }
        }
      );

      if (!response.ok) {
        throw new ExternalServiceError(`Failed to fetch related incidents: HTTP ${response.status}`);
      }
      const data = await response.json();
      return Array.isArray(data.incidents) ? data.incidents : [];
    }
  };
}
