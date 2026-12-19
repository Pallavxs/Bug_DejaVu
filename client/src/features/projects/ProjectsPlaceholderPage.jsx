import { Card } from '../../components/Card.jsx';

export function ProjectsPlaceholderPage() {
  return (
    <Card
      title="Projects &amp; Connected Log Sources"
      subtitle="Scheduled for next implementation phase"
    >
      <p className="text-sm text-[var(--bdv-text-muted)]">
        Project registration, agent API key issuance, and Docker/Railway/CloudWatch source
        configuration will appear here once <code className="text-[var(--bdv-accent-text)]">/v1/projects</code> is
        implemented.
      </p>
    </Card>
  );
}
