import * as React from 'react';
import { cn } from '../../lib/cn.js';

export interface LabelProps
  extends React.LabelHTMLAttributes<HTMLLabelElement> {}

export function Label({
  className,
  ...props
}: LabelProps): React.ReactElement {
  return (
    <label
      className={cn(
        'block text-xs font-medium text-slate-700 mb-1.5',
        className
      )}
      {...props}
    />
  );
}

export interface InputProps
  extends React.InputHTMLAttributes<HTMLInputElement> {
  hasError?: boolean;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, hasError = false, ...props }, ref) => (
    <input
      ref={ref}
      aria-invalid={hasError || undefined}
      className={cn(
        'w-full h-9 rounded-lg border bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 transition-colors duration-150 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed',
        hasError
          ? 'border-rose-400 focus:border-rose-500'
          : 'border-slate-300 hover:border-slate-400 focus:border-indigo-600',
        className
      )}
      {...props}
    />
  )
);
Input.displayName = 'Input';

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  hasError?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, hasError = false, ...props }, ref) => (
    <textarea
      ref={ref}
      aria-invalid={hasError || undefined}
      className={cn(
        'w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 transition-colors duration-150 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed',
        hasError
          ? 'border-rose-400 focus:border-rose-500'
          : 'border-slate-300 hover:border-slate-400 focus:border-indigo-600',
        className
      )}
      {...props}
    />
  )
);
Textarea.displayName = 'Textarea';
