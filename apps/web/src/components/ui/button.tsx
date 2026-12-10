import * as React from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '../../lib/cn.js';

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'outline'
  | 'ghost'
  | 'destructive'
  | 'arcade'
  | 'gold';

export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  isLoading?: boolean;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-violet-600 text-white hover:bg-violet-500 active:translate-y-[2px] shadow-[0_3px_0_0_#4c1d95] active:shadow-[0_1px_0_0_#4c1d95]',
  secondary:
    'bg-indigo-950 text-white hover:bg-indigo-900 active:translate-y-[2px] shadow-[0_3px_0_0_#0f0720] active:shadow-[0_1px_0_0_#0f0720]',
  arcade:
    'bg-teal-500 text-white hover:bg-teal-400 active:translate-y-[2px] shadow-[0_4px_0_0_#0f766e] active:shadow-[0_1px_0_0_#0f766e]',
  gold:
    'bg-amber-400 text-slate-950 font-bold hover:bg-amber-300 active:translate-y-[2px] shadow-[0_4px_0_0_#b45309] active:shadow-[0_1px_0_0_#b45309]',
  outline:
    'border-2 border-violet-200 bg-white text-slate-800 hover:bg-violet-50 hover:border-violet-300 active:translate-y-[1px] shadow-[0_2px_0_0_#ddd6fe]',
  ghost:
    'bg-transparent text-slate-700 hover:bg-violet-100/70 hover:text-violet-950 active:bg-violet-200/70',
  destructive:
    'bg-rose-600 text-white hover:bg-rose-500 active:translate-y-[2px] shadow-[0_3px_0_0_#9f1239] active:shadow-[0_1px_0_0_#9f1239]',
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs rounded-lg gap-1.5',
  md: 'h-9.5 px-4 text-sm rounded-xl gap-2',
  lg: 'h-11.5 px-6 text-sm rounded-xl gap-2 font-semibold',
  icon: 'h-9.5 w-9.5 rounded-xl justify-center',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = 'primary',
      size = 'md',
      isLoading = false,
      disabled,
      children,
      type = 'button',
      ...props
    },
    ref
  ) => {
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || isLoading}
        className={cn(
          'inline-flex items-center justify-center font-semibold transition-all duration-100 cursor-pointer select-none disabled:opacity-50 disabled:cursor-not-allowed disabled:translate-y-0',
          variantClasses[variant],
          sizeClasses[size],
          className
        )}
        {...props}
      >
        {isLoading ? (
          <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
        ) : null}
        {children}
      </button>
    );
  }
);
Button.displayName = 'Button';
