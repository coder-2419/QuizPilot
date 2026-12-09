import * as React from 'react';
import { useParams } from 'react-router-dom';
import { FileCheck2 } from 'lucide-react';
import { FeaturePlaceholder } from '../../components/FeaturePlaceholder.js';

export function AttemptPage(): React.ReactElement {
  const { quizId } = useParams<{ quizId: string }>();

  return (
    <FeaturePlaceholder
      title={quizId ? `Quiz Attempt (${quizId})` : 'Quiz Attempt Runner'}
      description="Mobile-first, offline-resilient examination runner with server-synchronized timers and IndexedDB answer buffering."
      milestone="Milestone 2"
      icon={FileCheck2}
      capabilities={[
        'Server clock offset synchronization (server_now_ms) with automatic deadline submission',
        'IndexedDB offline answer queue with automatic reconnect flush',
        'Mark-for-review navigator and clean KaTeX stem/option rendering',
        'Strict answer-key protection until configured results release time',
      ]}
      primaryAction={{ label: 'Back to Dashboard', to: '/' }}
    />
  );
}

export default AttemptPage;
