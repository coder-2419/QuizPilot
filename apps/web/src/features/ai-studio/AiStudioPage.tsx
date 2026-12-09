import * as React from 'react';
import { Sparkles } from 'lucide-react';
import { FeaturePlaceholder } from '../../components/FeaturePlaceholder.js';

export function AiStudioPage(): React.ReactElement {
  return (
    <FeaturePlaceholder
      title="Optional AI Studio"
      description="QuizPilot runs 100% deterministically with AI disabled. When opted in, connect BYOK cloud providers or local Ollama directly from your browser."
      milestone="Milestone 4"
      icon={Sparkles}
      capabilities={[
        'Ephemeral session-only encrypted cookie BYOK or opt-in D1 encrypted keys',
        'Browser-direct local Ollama support (http://localhost:11434) with CORS tester',
        'Draft question generator routed strictly through Mandatory Review',
        'Explanation assistant, semantic ambiguity checks, and grounded insights',
      ]}
      primaryAction={{ label: 'Review Account Settings', to: '/settings' }}
    />
  );
}

export default AiStudioPage;
