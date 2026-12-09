import * as React from 'react';
import { Radio } from 'lucide-react';
import { FeaturePlaceholder } from '../../components/FeaturePlaceholder.js';

export function LivePage(): React.ReactElement {
  return (
    <FeaturePlaceholder
      title="Live Quiz Sessions"
      description="Real-time host console and synchronized participant gameplay powered by Cloudflare Durable Objects and WebSocket Hibernation."
      milestone="Milestone 5"
      icon={Radio}
      capabilities={[
        'Waiting lobby with participant moderation (kick, ban, profanity filter)',
        'Host start, freeze-timer pause/resume, next question, reveal, and co-host handoff',
        'Idempotent live answer buffering in DO SQLite with batched D1 flush at end',
        'Jittered WebSocket reconnection recovery and Top-N + personal rank leaderboard',
      ]}
      primaryAction={{ label: 'Join via Code', to: '/join' }}
    />
  );
}

export default LivePage;
