import * as React from 'react';
import { Award, Medal, Trophy } from 'lucide-react';
import type { LeaderboardEntry } from '@quizpilot/shared';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '../../components/ui/index.js';
import { cn } from '../../lib/cn.js';

export interface LeaderboardPanelProps {
  leaderboard: LeaderboardEntry[];
  selfParticipantId: string | null;
  selfRank: number | null;
  selfScore: number | null;
  title?: string;
}

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

export function LeaderboardPanel({
  leaderboard,
  selfParticipantId,
  selfRank,
  selfScore,
  title = 'Live Standings',
}: LeaderboardPanelProps): React.ReactElement {
  const inTop20 =
    selfParticipantId !== null &&
    leaderboard.some((entry) => entry.participantId === selfParticipantId);

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Trophy className="h-4 w-4 text-indigo-600" aria-hidden="true" />
          <CardTitle>{title}</CardTitle>
        </div>
        {selfRank !== null && selfScore !== null ? (
          <Badge variant="indigo" className="tabular-nums">
            Your Rank #{selfRank} · {selfScore} pts
          </Badge>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-3">
        {leaderboard.length === 0 ? (
          <p className="text-sm text-slate-600 py-4 text-center">
            No scored responses yet. Standings update after questions are answered and revealed.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 overflow-hidden">
            {leaderboard.map((entry) => {
              const isSelf =
                selfParticipantId !== null && entry.participantId === selfParticipantId;
              return (
                <div
                  key={entry.participantId}
                  className={cn(
                    'flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm',
                    isSelf ? 'bg-indigo-50/80 font-medium text-indigo-950' : 'bg-white text-slate-800'
                  )}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={cn(
                        'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums',
                        entry.rank === 1
                          ? 'bg-amber-100 text-amber-900'
                          : entry.rank === 2
                            ? 'bg-slate-200 text-slate-800'
                            : entry.rank === 3
                              ? 'bg-orange-100 text-orange-900'
                              : 'bg-slate-100 text-slate-600'
                      )}
                    >
                      {entry.rank <= 3 ? (
                        <Medal className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        entry.rank
                      )}
                    </span>
                    <span className="truncate">
                      {entry.displayName}
                      {isSelf ? ' (You)' : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 text-xs sm:text-sm tabular-nums">
                    <span className="text-slate-500 hidden sm:inline">
                      {entry.correctCount} correct · {formatSeconds(entry.totalTimeMs)}
                    </span>
                    <span className="font-semibold text-slate-900">{entry.score} pts</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {selfRank !== null && selfScore !== null && !inTop20 ? (
          <div className="flex items-center justify-between rounded-lg border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-sm text-indigo-950">
            <div className="flex items-center gap-2 font-medium">
              <Award className="h-4 w-4 text-indigo-600" aria-hidden="true" />
              <span>Your Position</span>
            </div>
            <span className="font-semibold tabular-nums">
              Rank #{selfRank} · {selfScore} pts
            </span>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
