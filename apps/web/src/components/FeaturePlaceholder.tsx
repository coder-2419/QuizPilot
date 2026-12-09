import * as React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from './ui/index.js';

export interface FeaturePlaceholderProps {
  title: string;
  description: string;
  milestone: string;
  capabilities: string[];
  icon: React.ComponentType<{ className?: string }>;
  primaryAction?: { label: string; to: string };
}

export function FeaturePlaceholder({
  title,
  description,
  milestone,
  capabilities,
  icon: Icon,
  primaryAction,
}: FeaturePlaceholderProps): React.ReactElement {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200">
              <Icon className="h-5 w-5" aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {title}
            </h1>
          </div>
          <p className="text-sm text-slate-600 max-w-2xl leading-relaxed pt-1">
            {description}
          </p>
        </div>
        <Badge variant="indigo">{milestone}</Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Module Ready for Implementation</CardTitle>
          <CardDescription>
            This workspace route, layout shell, and shared domain contracts are
            wired and ready for the upcoming milestone deliverables:
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <ul className="space-y-2 text-sm text-slate-700 list-disc pl-5">
            {capabilities.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>

          {primaryAction ? (
            <div className="pt-2">
              <Link to={primaryAction.to}>
                <Button variant="outline">
                  {primaryAction.label}
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
