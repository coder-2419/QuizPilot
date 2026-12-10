import * as React from 'react';
import { cn } from '../lib/cn.js';

export interface ShapeMarkerProps {
  index: number;
  className?: string;
}

export function ShapeMarker({ index, className }: ShapeMarkerProps): React.ReactElement {
  const shape = index % 4;
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={cn('h-4 w-4 shrink-0', className)}
    >
      {shape === 0 ? (
        <polygon points="12,3 22,20 2,20" />
      ) : shape === 1 ? (
        <polygon points="12,2 22,12 12,22 2,12" />
      ) : shape === 2 ? (
        <circle cx="12" cy="12" r="9" />
      ) : (
        <rect x="4" y="4" width="16" height="16" rx="3" />
      )}
    </svg>
  );
}
