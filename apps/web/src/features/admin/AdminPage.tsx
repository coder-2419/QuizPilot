import * as React from 'react';
import { ShieldAlert } from 'lucide-react';
import { FeaturePlaceholder } from '../../components/FeaturePlaceholder.js';

export function AdminPage(): React.ReactElement {
  return (
    <FeaturePlaceholder
      title="Admin Moderation & Quotas"
      description="Review abuse reports, moderate public banks or quizzes, and monitor daily Cloudflare D1/storage quota headroom."
      milestone="Milestone 6"
      icon={ShieldAlert}
      capabilities={[
        'Abuse report triage queue (open, investigating, resolved, dismissed)',
        'Real-time D1 daily row-write telemetry and blob storage cleanup metrics',
        'Role-gated administrative controls backed by requireRole("admin")',
      ]}
      primaryAction={{ label: 'Return to Dashboard', to: '/' }}
    />
  );
}

export default AdminPage;
