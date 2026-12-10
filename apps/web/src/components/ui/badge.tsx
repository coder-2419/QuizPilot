import * as React from 'react';
import { cn } from '../../lib/cn.js';

export type BadgeVariant =
  | 'default'
  | 'indigo'
  | 'navy'
  | 'success'
  | 'warning'
  | 'danger'
  | 'outline';

const badgeStyles: Record<BadgeVariant, string> = {
  default: 'bg-slate-100 text-slate-700 border-slate-200',
  indigo: 'bg-violet-100/80 text-violet-900 border-violet-200',
  navy: 'bg-indigo-950 text-white border-indigo-950',
  success: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  warning: 'bg-amber-100/80 text-amber-900 border-amber-200',
  danger: 'bg-rose-50 text-rose-800 border-rose-200',
  outline: 'bg-white text-slate-700 border-violet-200',
};

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

export function Badge({
  className,
  variant = 'default',
  ...props
}: BadgeProps): React.ReactElement {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold leading-none whitespace-nowrap',
        badgeStyles[variant],
        className
      )}
      {...props}
    />
  );
}
