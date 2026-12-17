import { Card } from '../../components/Card.jsx';

export function ProjectsPlaceholderPage() {
  return (
    <Card
      title="Projects &amp; Connected Log Sources"
      subtitle="Scheduled for next implementation phase"
    >
      <p className="text-sm text-slate-400">
        Project registration, agent API key issuance, and Docker/Railway/CloudWatch source
        configuration will appear here once <code className="text-indigo-300">/v1/projects</code> is
        implemented.
      </p>
    </Card>
  );
}
