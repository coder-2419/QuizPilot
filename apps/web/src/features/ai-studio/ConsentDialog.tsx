import * as React from 'react';
import { ShieldAlert } from 'lucide-react';
import type { AIProviderId } from '@quizpilot/shared';
import type { TokenCostEstimate } from '@quizpilot/shared/ai-prompts';
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/index.js';

export interface ConsentDialogProps {
  open: boolean;
  provider: AIProviderId;
  model: string;
  estimate: TokenCostEstimate;
  actionLabel: string;
  onCancel: () => void;
  onConfirm: (rememberForSession: boolean) => void;
}

export function ConsentDialog({
  open,
  provider,
  model,
  estimate,
  actionLabel,
  onCancel,
  onConfirm,
}: ConsentDialogProps): React.ReactElement | null {
  const [rememberSession, setRememberSession] = React.useState(true);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent onClose={onCancel}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-amber-600" />
            External AI Processing Disclosure
          </DialogTitle>
          <DialogDescription>
            Review before sending quiz content or source material off-device.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-sm text-slate-700">
          <Alert variant="warning" title="Off-Device Transmission">
            This action will transmit your prompt and source text through QuizPilot&apos;s
            proxy to external provider <strong className="uppercase">{provider}</strong>{' '}
            (<code className="text-xs">{model}</code>). Your API key stays encrypted and is
            never exposed to client state.
          </Alert>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-600">Action</span>
              <span className="font-medium text-slate-900">{actionLabel}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Estimated Tokens (In / Out)</span>
              <span className="font-mono text-slate-900">
                ~{estimate.estimatedInputTokens.toLocaleString()} / ~
                {estimate.estimatedOutputTokens.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Estimated Cost</span>
              <span className="font-mono text-slate-900">
                {estimate.pricingKnown
                  ? `~$${estimate.estimatedCostUsd.toFixed(4)} USD`
                  : 'Custom / Unknown pricing'}
              </span>
            </div>
          </div>

          <label className="flex items-start gap-2.5 pt-1 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={rememberSession}
              onChange={(e) => setRememberSession(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600"
            />
            <span>
              Remember external-processing approval for this browser session (you can
              disconnect or switch to local Ollama at any time).
            </span>
          </label>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => onConfirm(rememberSession)}>
            Approve &amp; Run
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
