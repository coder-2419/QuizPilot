import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  ClipboardList,
  FileUp,
  LogIn,
  Radio,
  Ticket,
} from 'lucide-react';
import { useAuth } from '../auth/AuthContext.js';
import { MathText } from '../../components/MathText.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/index.js';

const SAMPLE_MATH_STEM = String.raw`Evaluate the definite integral and identify the exact value:

$$\int_{0}^{\pi} \sin(x)\,dx = 2$$

Inline symbolic expressions like $E = mc^2$ and $\nabla \cdot \mathbf{E} = \frac{\rho}{\varepsilon_0}$ render via KaTeX with DOMPurify sanitization.`;

const QUICK_WORKFLOWS = [
  {
    title: 'Question Banks',
    description:
      'Create versioned banks, shared reading stimuli, and search across tags and topics.',
    to: '/banks',
    icon: BookOpen,
    badge: 'Milestone 2',
  },
  {
    title: 'Universal Import',
    description:
      'Extract questions and crop diagrams locally from PDF, DOCX, and scanned images.',
    to: '/import',
    icon: FileUp,
    badge: 'Milestone 3',
  },
  {
    title: 'Quiz Builder',
    description:
      'Build practice, scheduled, or live quizzes with immutable version snapshots.',
    to: '/quizzes',
    icon: ClipboardList,
    badge: 'Milestone 2',
  },
  {
    title: 'Live Sessions',
    description:
      'Run synchronized classroom quizzes backed by WebSocket Hibernation and DO SQLite.',
    to: '/live',
    icon: Radio,
    badge: 'Milestone 5',
  },
];

export function DashboardPage(): React.ReactElement {
  const { actor, loading } = useAuth();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Workspace Dashboard
          </h1>
          <p className="text-sm text-slate-600">
            Manage question banks, publish assessments, or join a live session.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Link to="/join">
            <Button variant="outline">
              <Ticket className="h-4 w-4 text-indigo-600" />
              Join with Code
            </Button>
          </Link>
          {!loading && !actor ? (
            <Link to="/login">
              <Button variant="primary">
                <LogIn className="h-4 w-4" />
                Sign In
              </Button>
            </Link>
          ) : null}
        </div>
      </div>

      {!loading && !actor ? (
        <Alert variant="info" title="Sign in or join as a guest">
          You are browsing in anonymous preview mode. Use{' '}
          <Link to="/login" className="font-medium underline">
            Account Sign-In
          </Link>{' '}
          (local dev login, magic link, or OAuth) to create banks and quizzes, or
          enter a quiz code on{' '}
          <Link to="/join" className="font-medium underline">
            Join with Code
          </Link>
          .
        </Alert>
      ) : null}

      {actor ? (
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div className="space-y-1">
              <CardTitle>Active Session</CardTitle>
              <CardDescription>
                Signed in as <strong>{actor.name}</strong>
                {actor.email ? ` (${actor.email})` : ''}
              </CardDescription>
            </div>
            <Badge variant={actor.isGuest ? 'warning' : 'success'}>
              {actor.isGuest ? 'Guest Token' : `Role: ${actor.role}`}
            </Badge>
          </CardHeader>
        </Card>
      ) : null}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {QUICK_WORKFLOWS.map((item) => {
          const Icon = item.icon;
          return (
            <Card key={item.to} className="flex flex-col justify-between">
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-800">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <CardTitle>{item.title}</CardTitle>
                  </div>
                  <Badge variant="outline">{item.badge}</Badge>
                </div>
                <CardDescription className="pt-1">
                  {item.description}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Link
                  to={item.to}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-indigo-700 hover:text-indigo-900"
                >
                  Open {item.title}
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>STEM &amp; Markdown Rendering Preview</CardTitle>
          <CardDescription>
            Verified KaTeX + DOMPurify pipeline for stems, shared stimuli, and
            answer explanations.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4">
            <MathText content={SAMPLE_MATH_STEM} />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default DashboardPage;
