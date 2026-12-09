import * as React from 'react';
import { BookOpen } from 'lucide-react';
import { FeaturePlaceholder } from '../../components/FeaturePlaceholder.js';

export function BanksPage(): React.ReactElement {
  return (
    <FeaturePlaceholder
      title="Question Banks"
      description="Create, organize, deduplicate, and version questions across subjects, topics, and shared reading/diagram groups."
      milestone="Milestone 2"
      icon={BookOpen}
      capabilities={[
        'Paginated search and filter across 300+ questions by subject, topic, difficulty, and type',
        'Shared reading passages and diagram stimuli via question groups',
        'Full question version history with n-gram duplicate review',
        'CSV and JSON bank import/export',
      ]}
      primaryAction={{ label: 'Go to Universal Import', to: '/import' }}
    />
  );
}

export default BanksPage;
