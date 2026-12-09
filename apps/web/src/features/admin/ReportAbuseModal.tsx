import * as React from 'react';
import { Link } from 'react-router-dom';
import { Flag } from 'lucide-react';
import type { AbuseReportTargetType } from '@quizpilot/shared';
import { ApiError } from '../../lib/api.js';
import { useAuth } from '../auth/AuthContext.js';
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Textarea,
} from '../../components/ui/index.js';
import { adminApi } from './api.js';

export interface ReportAbuseModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultTargetType?: AbuseReportTargetType;
  defaultTargetId?: string;
  targetLabel?: string;
  onSubmitted?: () => void;
}

const REASON_PRESETS = [
  'Inappropriate or offensive content',
  'Incorrect or misleading answer key',
  'Academic dishonesty / leaked exam',
  'Spam or automated abuse',
];

export function ReportAbuseModal({
  open,
  onOpenChange,
  defaultTargetType = 'quiz',
  defaultTargetId = '',
  targetLabel,
  onSubmitted,
}: ReportAbuseModalProps): React.ReactElement {
  const { actor } = useAuth();
  const [targetType, setTargetType] =
    React.useState<AbuseReportTargetType>(defaultTargetType);
  const [targetId, setTargetId] = React.useState(defaultTargetId);
  const [reason, setReason] = React.useState('');
  const [details, setDetails] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [successId, setSuccessId] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setTargetType(defaultTargetType);
      setTargetId(defaultTargetId);
      setError(null);
      setSuccessId(null);
    }
  }, [open, defaultTargetType, defaultTargetId]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSuccessId(null);
    setSubmitting(true);
    try {
      const res = await adminApi.submitReport({
        targetType,
        targetId: targetId.trim(),
        reason: reason.trim(),
        details: details.trim() || null,
      });
      setSuccessId(res.report.id);
      setReason('');
      setDetails('');
      onSubmitted?.();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Could not submit abuse report. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onClose={() => onOpenChange(false)}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Flag className="h-4 w-4 text-rose-600" aria-hidden="true" />
            Report Quiz, Bank, or User
          </DialogTitle>
          <DialogDescription>
            Flag content that violates academic integrity or platform guidelines.
            {targetLabel ? ` Target: ${targetLabel}` : ''}
          </DialogDescription>
        </DialogHeader>

        {!actor ? (
          <div className="space-y-4">
            <Alert variant="info" title="Sign in or join as a guest to report">
              Abuse reports require either an account session or an active guest
              quiz token to prevent automated spam.
            </Alert>
            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Close
              </Button>
              <Link to="/login" onClick={() => onOpenChange(false)}>
                <Button variant="primary">Sign In</Button>
              </Link>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="report-target-type">Target Type</Label>
                <select
                  id="report-target-type"
                  value={targetType}
                  onChange={(e) =>
                    setTargetType(e.target.value as AbuseReportTargetType)
                  }
                  className="w-full h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-indigo-600"
                >
                  <option value="quiz">Quiz (ID or Join Code)</option>
                  <option value="question_bank">Question Bank</option>
                  <option value="user">User Account</option>
                </select>
              </div>
              <div>
                <Label htmlFor="report-target-id">
                  {targetType === 'quiz' ? 'Quiz ID or Join Code' : 'Target ID'}
                </Label>
                <Input
                  id="report-target-id"
                  required
                  value={targetId}
                  onChange={(e) => setTargetId(e.target.value)}
                  placeholder={
                    targetType === 'quiz' ? 'e.g. qz_... or MATH101' : 'e.g. bnk_...'
                  }
                />
              </div>
            </div>

            <div>
              <Label htmlFor="report-reason">Reason</Label>
              <Input
                id="report-reason"
                required
                minLength={3}
                maxLength={200}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Brief summary of the issue"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {REASON_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setReason(preset)}
                    className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <Label htmlFor="report-details">Additional Details (optional)</Label>
              <Textarea
                id="report-details"
                rows={3}
                maxLength={2000}
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                placeholder="Provide specific question numbers, timestamps, or context for moderators..."
              />
            </div>

            {error ? (
              <Alert variant="error" title="Submission failed">
                {error}
              </Alert>
            ) : null}

            {successId ? (
              <Alert variant="success" title="Report submitted">
                Thank you. Report <span className="font-mono">{successId}</span> has
                been queued for moderator review.
              </Alert>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                Close
              </Button>
              <Button type="submit" variant="primary" isLoading={submitting}>
                Submit Report
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function ReportAbuseButton({
  targetType = 'quiz',
  targetId = '',
  targetLabel,
  buttonLabel = 'Report Issue',
  variant = 'outline',
  size = 'sm',
  onSubmitted,
}: {
  targetType?: AbuseReportTargetType;
  targetId?: string;
  targetLabel?: string;
  buttonLabel?: string;
  variant?: 'outline' | 'ghost' | 'secondary' | 'primary' | 'destructive';
  size?: 'sm' | 'md' | 'lg' | 'icon';
  onSubmitted?: () => void;
}): React.ReactElement {
  const [open, setOpen] = React.useState(false);

  return (
    <>
      <Button type="button" variant={variant} size={size} onClick={() => setOpen(true)}>
        <Flag className="h-3.5 w-3.5 text-rose-600" aria-hidden="true" />
        {buttonLabel}
      </Button>
      <ReportAbuseModal
        open={open}
        onOpenChange={setOpen}
        defaultTargetType={targetType}
        defaultTargetId={targetId}
        targetLabel={targetLabel}
        onSubmitted={onSubmitted}
      />
    </>
  );
}
