import * as React from 'react';
import { ClipboardList } from 'lucide-react';
import { FeaturePlaceholder } from '../../components/FeaturePlaceholder.js';

export function QuizzesPage(): React.ReactElement {
  return (
    <FeaturePlaceholder
      title="Quizzes & Snapshots"
      description="Assemble live, scheduled, or practice assessments with stratified pool sampling and immutable question snapshots."
      milestone="Milestone 2"
      icon={ClipboardList}
      capabilities={[
        'Practice, Scheduled Examination, and Live Multiplayer quiz modes',
        'Immutable quiz_questions snapshotting so bank edits never mutate active exams',
        'Access control via open guest codes, passcodes, or verified rosters',
        'Configurable results release modes and errata regrading',
      ]}
      primaryAction={{ label: 'Join a Quiz with Code', to: '/join' }}
    />
  );
}

export default QuizzesPage;
