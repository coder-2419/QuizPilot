import writeXlsxFile, { type Row } from 'write-excel-file/browser';
import type { QuizExportJsonResponse } from './api.js';

function slugifyTitle(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'quiz'
  );
}

function headerCell(label: string) {
  return {
    value: label,
    type: String,
    fontWeight: 'bold' as const,
    backgroundColor: '#EEF2FF',
    textColor: '#1E1B4B',
  };
}

function textCell(value: string | null | undefined) {
  return {
    value: value ?? '',
    type: String,
  };
}

function numberCell(value: number | null | undefined, format?: string) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return textCell('');
  }
  return {
    value,
    type: Number,
    ...(format ? { format } : {}),
  };
}

export async function exportQuizToExcel(
  payload: QuizExportJsonResponse
): Promise<void> {
  const slug = slugifyTitle(payload.quiz.title);

  // Sheet 1: Summary + Score Distribution + Topic Breakdown
  const summaryRows: Row[] = [
    [headerCell('QuizPilot Analytics Report'), headerCell('Value')],
    [textCell('Quiz Title'), textCell(payload.quiz.title)],
    [textCell('Join Code'), textCell(payload.quiz.joinCode)],
    [textCell('Mode'), textCell(payload.quiz.mode)],
    [textCell('Status'), textCell(payload.quiz.status)],
    [textCell('Exported At'), textCell(payload.exportedAt)],
    [textCell('Total Attempts'), numberCell(payload.totalAttempts)],
    [textCell('Completed Attempts'), numberCell(payload.completedAttempts)],
    [textCell('Average Score'), numberCell(payload.averageScore, '0.00')],
    [textCell('Median Score'), numberCell(payload.medianScore, '0.00')],
    [textCell('Min Score'), numberCell(payload.minScore, '0.00')],
    [textCell('Max Achieved Score'), numberCell(payload.maxScore, '0.00')],
    [textCell('Max Possible Score'), numberCell(payload.maxPossibleScore, '0.00')],
    [
      textCell('Average Duration (sec)'),
      numberCell(
        payload.averageDurationMs !== null
          ? Math.round((payload.averageDurationMs / 1000) * 100) / 100
          : null,
        '0.00'
      ),
    ],
    [],
    [headerCell('Score Bucket'), headerCell('Attempts'), headerCell('Share (%)')],
    ...payload.scoreDistribution.map((b) => [
      textCell(b.label),
      numberCell(b.count),
      numberCell(b.percentage, '0.00'),
    ]),
    [],
    [
      headerCell('Subject'),
      headerCell('Topic'),
      headerCell('Served Items'),
      headerCell('Correct'),
      headerCell('Accuracy (%)'),
    ],
    ...payload.topicBreakdown.map((t) => [
      textCell(t.subject ?? 'General'),
      textCell(t.topic ?? 'Uncategorized'),
      numberCell(t.attempted),
      numberCell(t.correct),
      numberCell(Math.round(t.accuracyRate * 10000) / 100, '0.00'),
    ]),
  ];

  // Sheet 2: Question Accuracy (using servedCount denominator)
  const questionRows: Row[] = [
    [
      headerCell('#'),
      headerCell('Question Version ID'),
      headerCell('Stem Preview'),
      headerCell('Subject'),
      headerCell('Topic'),
      headerCell('Difficulty'),
      headerCell('Type'),
      headerCell('Served Count'),
      headerCell('Answered Count'),
      headerCell('Correct Count'),
      headerCell('Accuracy (%)'),
      headerCell('Difficult Flag'),
    ],
    ...payload.questionStats.map((q, idx) => [
      numberCell(idx + 1),
      textCell(q.questionVersionId),
      textCell(q.stemPreview),
      textCell(q.subject ?? 'General'),
      textCell(q.topic ?? 'Uncategorized'),
      textCell(q.difficulty),
      textCell(q.type),
      numberCell(q.servedCount),
      numberCell(q.answeredCount),
      numberCell(q.correctCount),
      numberCell(Math.round(q.accuracyRate * 10000) / 100, '0.00'),
      textCell(q.isDifficult ? 'Flagged (<50%)' : 'OK'),
    ]),
  ];

  // Sheet 3: Participant Attempts
  const attemptRows: Row[] = [
    [
      headerCell('Attempt ID'),
      headerCell('Participant Name'),
      headerCell('Email'),
      headerCell('Actor Type'),
      headerCell('Status'),
      headerCell('Score'),
      headerCell('Max Score'),
      headerCell('Score (%)'),
      headerCell('Correct'),
      headerCell('Incorrect'),
      headerCell('Unanswered'),
      headerCell('Assigned Questions'),
      headerCell('Duration (sec)'),
      headerCell('Started At'),
      headerCell('Submitted At'),
    ],
    ...payload.attempts.map((a) => [
      textCell(a.id),
      textCell(a.displayName),
      textCell(a.participantEmail ?? ''),
      textCell(a.actorType),
      textCell(a.status),
      numberCell(a.score, '0.00'),
      numberCell(a.maxScore, '0.00'),
      numberCell(a.percentage, '0.00'),
      numberCell(a.correctCount),
      numberCell(a.incorrectCount),
      numberCell(a.unansweredCount),
      numberCell(a.assignedCount),
      numberCell(
        a.durationMs !== null
          ? Math.round((a.durationMs / 1000) * 100) / 100
          : null,
        '0.00'
      ),
      textCell(a.startedAt),
      textCell(a.submittedAt ?? ''),
    ]),
  ];

  await writeXlsxFile(
    [
      {
        sheet: 'Summary',
        data: summaryRows,
        columns: [{ width: 28 }, { width: 28 }, { width: 16 }, { width: 14 }, { width: 16 }],
        stickyRowsCount: 1,
      },
      {
        sheet: 'Questions',
        data: questionRows,
        columns: [
          { width: 6 },
          { width: 20 },
          { width: 48 },
          { width: 16 },
          { width: 18 },
          { width: 12 },
          { width: 14 },
          { width: 14 },
          { width: 15 },
          { width: 14 },
          { width: 14 },
          { width: 16 },
        ],
        stickyRowsCount: 1,
      },
      {
        sheet: 'Attempts',
        data: attemptRows,
        columns: [
          { width: 20 },
          { width: 24 },
          { width: 26 },
          { width: 12 },
          { width: 14 },
          { width: 10 },
          { width: 11 },
          { width: 11 },
          { width: 10 },
          { width: 10 },
          { width: 12 },
          { width: 18 },
          { width: 14 },
          { width: 24 },
          { width: 24 },
        ],
        stickyRowsCount: 1,
      },
    ],
    {
      fontFamily: 'Inter',
      fontSize: 11,
      worker: false,
    }
  ).toFile(`quizpilot-${slug}-analytics.xlsx`);
}

export function triggerJsonDownload(payload: QuizExportJsonResponse): void {
  const slug = slugifyTitle(payload.quiz.title);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `quizpilot-${slug}-analytics.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
