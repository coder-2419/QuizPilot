import * as React from 'react';
import { Award, Crown, Medal, Trophy } from 'lucide-react';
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

  const topThree = leaderboard.slice(0, 3);
  const podiumOrder = [topThree[1], topThree[0], topThree[2]].filter(
    (entry): entry is LeaderboardEntry => Boolean(entry)
  );

  return (
    <Card className="border-2 border-violet-200 shadow-lg">
      <CardHeader className="flex-row items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-100 text-amber-600">
            <Trophy className="h-4 w-4" aria-hidden="true" />
          </div>
          <CardTitle className="font-display text-lg">{title}</CardTitle>
        </div>
        {selfRank !== null && selfScore !== null ? (
          <Badge variant="indigo" className="tabular-nums text-xs px-3 py-1">
            Rank #{selfRank} · {selfScore} pts
          </Badge>
        ) : null}
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Top 3 Game Show Podium */}
        {topThree.length >= 2 ? (
          <div className="grid grid-cols-3 gap-2.5 items-end pt-2 pb-1">
            {podiumOrder.map((entry) => {
              const isFirst = entry.rank === 1;
              const isSecond = entry.rank === 2;
              const isSelf =
                selfParticipantId !== null && entry.participantId === selfParticipantId;
              return (
                <div
                  key={entry.participantId}
                  className={cn(
                    'rounded-2xl border-2 p-3 text-center transition-all animate-pop-in flex flex-col justify-between',
                    isFirst
                      ? 'bg-gradient-to-b from-amber-50 to-amber-100/80 border-amber-400 min-h-[126px] shadow-[0_4px_0_0_#d97706]'
                      : isSecond
                        ? 'bg-gradient-to-b from-slate-50 to-slate-100 border-slate-300 min-h-[106px] shadow-[0_3px_0_0_#94a3b8]'
                        : 'bg-gradient-to-b from-orange-50 to-orange-100/70 border-orange-300 min-h-[94px] shadow-[0_3px_0_0_#c2410c]',
                    isSelf && 'ring-2 ring-violet-600 ring-offset-2'
                  )}
                >
                  <div className="flex items-center justify-center">
                    {isFirst ? (
                      <Crown className="h-5 w-5 text-amber-500" aria-hidden="true" />
                    ) : (
                      <Medal
                        className={cn(
                          'h-4 w-4',
                          isSecond ? 'text-slate-500' : 'text-orange-600'
                        )}
                        aria-hidden="true"
                      />
                    )}
                  </div>
                  <div className="min-w-0 my-1">
                    <p className="truncate text-xs sm:text-sm font-extrabold text-slate-900">
                      {entry.displayName}
                    </p>
                    <p className="text-[11px] font-semibold text-slate-500">
                      #{entry.rank}
                    </p>
                  </div>
                  <p className="font-display text-sm sm:text-base font-extrabold text-violet-900 tabular-nums">
                    {entry.score}
                  </p>
                </div>
              );
            })}
          </div>
        ) : null}

        {leaderboard.length === 0 ? (
          <p className="text-sm text-slate-600 py-4 text-center">
            No scored responses yet. Standings update after questions are answered and revealed.
          </p>
        ) : (
          <div className="divide-y divide-violet-100 rounded-2xl border border-violet-200 overflow-hidden">
            {leaderboard.map((entry) => {
              const isSelf =
                selfParticipantId !== null && entry.participantId === selfParticipantId;
              return (
                <div
                  key={entry.participantId}
                  className={cn(
                    'flex items-center justify-between gap-3 px-4 py-2.5 text-sm',
                    isSelf ? 'bg-violet-50 font-bold text-violet-950' : 'bg-white text-slate-800'
                  )}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={cn(
                        'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-extrabold tabular-nums',
                        entry.rank === 1
                          ? 'bg-amber-400 text-slate-950'
                          : entry.rank === 2
                            ? 'bg-slate-200 text-slate-800'
                            : entry.rank === 3
                              ? 'bg-orange-200 text-orange-950'
                              : 'bg-violet-100 text-violet-800'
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
                    <span className="font-extrabold text-violet-900">{entry.score} pts</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {selfRank !== null && selfScore !== null && !inTop20 ? (
          <div className="flex items-center justify-between rounded-xl border border-violet-200 bg-violet-50/70 px-3.5 py-2.5 text-sm text-violet-950">
            <div className="flex items-center gap-2 font-semibold">
              <Award className="h-4 w-4 text-violet-600" aria-hidden="true" />
              <span>Your Position</span>
            </div>
            <span className="font-bold tabular-nums">
              Rank #{selfRank} · {selfScore} pts
            </span>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
