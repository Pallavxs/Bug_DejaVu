import { Card } from '../../components/Card.jsx';

export function IncidentsPlaceholderPage() {
  return (
    <Card
      title="Incidents &amp; AI Investigation Timeline"
      subtitle="Scheduled for next implementation phase"
    >
      <p className="text-sm text-[var(--bdv-text-muted)]">
        Correlated incidents, historical log context, and evidence-backed AI root-cause hypotheses
        will appear here once <code className="text-[var(--bdv-accent-text)]">/v1/incidents</code> is
        implemented.
      </p>
    </Card>
  );
}
