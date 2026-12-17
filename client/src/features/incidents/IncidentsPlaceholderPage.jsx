import { Card } from '../../components/Card.jsx';

export function IncidentsPlaceholderPage() {
  return (
    <Card
      title="Incidents &amp; AI Investigation Timeline"
      subtitle="Scheduled for next implementation phase"
    >
      <p className="text-sm text-slate-400">
        Correlated incidents, historical log context, and evidence-backed AI root-cause hypotheses
        will appear here once <code className="text-indigo-300">/v1/incidents</code> is
        implemented.
      </p>
    </Card>
  );
}
