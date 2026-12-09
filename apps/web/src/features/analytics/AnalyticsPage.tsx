import * as React from 'react';
import { BarChart3 } from 'lucide-react';
import { FeaturePlaceholder } from '../../components/FeaturePlaceholder.js';

export function AnalyticsPage(): React.ReactElement {
  return (
    <FeaturePlaceholder
      title="Analytics & Exports"
      description="Creator and student performance dashboards, topic mastery breakdowns, badges, and client-side PDF/Excel/CSV exports."
      milestone="Milestone 6"
      icon={BarChart3}
      capabilities={[
        'Accurate per-question discrimination and pool-adjusted accuracy denominators',
        'Student personal bests, topic weak-spot summaries, and earned badges',
        'Client-side PDF and Excel (.xlsx) report exports plus streaming CSV',
        'Optional grounded AI insights computed solely from D1 aggregates',
      ]}
      primaryAction={{ label: 'Return to Dashboard', to: '/' }}
    />
  );
}

export default AnalyticsPage;
