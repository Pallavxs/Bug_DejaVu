export function createAiJobPublisher({ sqsRepository, queueUrl }) {
  return {
    async publishAnalysisJob({ incident, evidenceKey, relatedEvents = [] }) {
      const payload = {
        schemaVersion: '1.0',
        jobType: 'INCIDENT_ANALYSIS',
        enqueuedAt: new Date().toISOString(),
        incident: {
          incidentId: incident.incidentId,
          projectId: incident.projectId,
          service: incident.service,
          title: incident.title,
          severity: incident.severity,
          fingerprint: incident.fingerprint
        },
        evidenceKey,
        logs: relatedEvents.slice(0, 25)
      };

      return sqsRepository.sendMessage(queueUrl, payload);
    }
  };
}
