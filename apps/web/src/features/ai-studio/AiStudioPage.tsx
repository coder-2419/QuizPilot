import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  FileUp,
  HelpCircle,
  Laptop,
  Settings2,
  ShieldCheck,
  Sparkles,
  Wand2,
} from 'lucide-react';
import type {
  AIConfigSummary,
  AIInsightsSummary,
  AIProviderId,
  DifficultyLevel,
  Question,
  QuestionBank,
  QuestionType,
  Quiz,
} from '@quizpilot/shared';
import {
  aiExplainOutputSchema,
  aiGenerateQuestionsResponseSchema,
  aiInsightsLlmOutputSchema,
  aiQualityReviewOutputSchema,
  buildAIInsightsSummary,
  buildExplainQuestionPrompt,
  buildGenerateQuestionsPrompt,
  buildGroundedInsightsPrompt,
  buildQualityReviewPrompt,
  estimateAITokensAndCost,
  toExtractedQuestionDrafts,
  type AIExplainOutput,
  type AIQuestionQualityIssue,
  type GroundedAnalyticsInput,
  type TokenCostEstimate,
} from '@quizpilot/shared/ai-prompts';
import { useAuth } from '../auth/AuthContext.js';
import {
  DEFAULT_OLLAMA_BASE_URL,
  generateOllamaStructured,
} from '../../lib/ollamaClient.js';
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
  Input,
  Label,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '../../components/ui/index.js';
import { aiStudioApi } from './api.js';
import { ConsentDialog } from './ConsentDialog.js';
import {
  GeneratedDraftsReview,
  type ReviewableDraft,
} from './GeneratedDraftsReview.js';
import {
  ProviderSetupCard,
  type LocalOllamaConfig,
} from './ProviderSetupCard.js';

const OLLAMA_STORAGE_KEY = 'qp_ollama_config';

const DEFAULT_OLLAMA_CONFIG: LocalOllamaConfig = {
  enabled: false,
  baseUrl: DEFAULT_OLLAMA_BASE_URL,
  model: 'llama3.2',
};

const EMPTY_CLOUD_CONFIG: AIConfigSummary = {
  enabled: false,
  provider: null,
  mode: null,
  maskedHint: null,
  baseUrl: null,
  model: null,
  updatedAt: null,
};

const QUESTION_TYPE_OPTIONS: Array<{ value: QuestionType; label: string }> = [
  { value: 'single_mcq', label: 'Single MCQ' },
  { value: 'multi_mcq', label: 'Multi MCQ' },
  { value: 'true_false', label: 'True / False' },
  { value: 'short_answer', label: 'Short Answer' },
  { value: 'numeric', label: 'Numeric' },
];

function loadSavedOllamaConfig(): LocalOllamaConfig {
  try {
    const raw = localStorage.getItem(OLLAMA_STORAGE_KEY);
    if (!raw) return DEFAULT_OLLAMA_CONFIG;
    const parsed = JSON.parse(raw) as Partial<LocalOllamaConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      baseUrl:
        typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
          ? parsed.baseUrl
          : DEFAULT_OLLAMA_BASE_URL,
      model:
        typeof parsed.model === 'string' && parsed.model.trim()
          ? parsed.model
          : 'llama3.2',
    };
  } catch {
    return DEFAULT_OLLAMA_CONFIG;
  }
}

function TokenEstimatePill({
  estimate,
}: {
  estimate: TokenCostEstimate;
}): React.ReactElement {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
      <span className="font-medium text-slate-800">Pre-Flight Estimate:</span>
      <span className="font-mono">
        ~{estimate.estimatedInputTokens.toLocaleString()} in / ~
        {estimate.estimatedOutputTokens.toLocaleString()} out tokens
      </span>
      <Badge variant={estimate.isLocalFree ? 'success' : 'outline'}>
        {estimate.isLocalFree
          ? '$0.00 (On-Device)'
          : estimate.pricingKnown
            ? `~$${estimate.estimatedCostUsd.toFixed(4)} USD`
            : 'Custom pricing'}
      </Badge>
      {!estimate.withinContextLimit ? (
        <Badge variant="danger">Exceeds context window</Badge>
      ) : null}
      {estimate.warnings.map((w, i) => (
        <span key={i} className="text-amber-700">
          {w}
        </span>
      ))}
    </div>
  );
}

export function AiStudioPage(): React.ReactElement {
  const { actor } = useAuth();
  const canUseCloudProxy = Boolean(
    actor && !actor.isGuest && (actor.role === 'creator' || actor.role === 'admin')
  );

  // Engine & Provider State
  const [cloudConfig, setCloudConfig] =
    React.useState<AIConfigSummary>(EMPTY_CLOUD_CONFIG);
  const [ollamaConfig, setOllamaConfig] = React.useState<LocalOllamaConfig>(() =>
    loadSavedOllamaConfig()
  );
  const [activeEngine, setActiveEngine] = React.useState<
    'none' | 'cloud' | 'ollama'
  >(() => (loadSavedOllamaConfig().enabled ? 'ollama' : 'none'));
  const [showSetup, setShowSetup] = React.useState<boolean>(true);
  const [activeTab, setActiveTab] = React.useState<string>('generate');

  // External-processing consent dialog state for Cloud BYOK
  const [sessionExternalConsent, setSessionExternalConsent] =
    React.useState<boolean>(false);
  const [pendingConsentAction, setPendingConsentAction] = React.useState<{
    actionLabel: string;
    estimate: TokenCostEstimate;
    run: () => Promise<void>;
  } | null>(null);

  // Shared Bank & Quiz catalogs
  const [banks, setBanks] = React.useState<QuestionBank[]>([]);
  const [quizzes, setQuizzes] = React.useState<Quiz[]>([]);

  // Tab 1: Generator state
  const [genTopic, setGenTopic] = React.useState('');
  const [genSubject, setGenSubject] = React.useState('');
  const [genDifficulty, setGenDifficulty] =
    React.useState<DifficultyLevel>('medium');
  const [genTypes, setGenTypes] = React.useState<QuestionType[]>(['single_mcq']);
  const [genCount, setGenCount] = React.useState<number>(3);
  const [genContext, setGenContext] = React.useState('');
  const [genBusy, setGenBusy] = React.useState(false);
  const [genError, setGenError] = React.useState<string | null>(null);
  const [reviewDrafts, setReviewDrafts] = React.useState<ReviewableDraft[]>([]);

  // Tab 2: Explain & Difficulty state
  const [explainBankId, setExplainBankId] = React.useState('');
  const [explainBankQuestions, setExplainBankQuestions] = React.useState<
    Question[]
  >([]);
  const [explainStem, setExplainStem] = React.useState('');
  const [explainSelectedQuestion, setExplainSelectedQuestion] =
    React.useState<Question | null>(null);
  const [explainBusy, setExplainBusy] = React.useState(false);
  const [explainError, setExplainError] = React.useState<string | null>(null);
  const [explainResult, setExplainResult] =
    React.useState<AIExplainOutput | null>(null);

  // Tab 3: Quality & Ambiguity review state
  const [qualityBankId, setQualityBankId] = React.useState('');
  const [qualityQuestions, setQualityQuestions] = React.useState<Question[]>([]);
  const [selectedQualityIds, setSelectedQualityIds] = React.useState<string[]>(
    []
  );
  const [qualityBusy, setQualityBusy] = React.useState(false);
  const [qualityError, setQualityError] = React.useState<string | null>(null);
  const [qualitySummary, setQualitySummary] = React.useState<string | null>(
    null
  );
  const [qualityIssues, setQualityIssues] = React.useState<
    AIQuestionQualityIssue[]
  >([]);

  // Tab 4: Grounded Analytics Insights state
  const [insightsQuizId, setInsightsQuizId] = React.useState<string>('');
  const [insightsAudience, setInsightsAudience] = React.useState<
    'creator' | 'student'
  >('creator');
  const [insightsBusy, setInsightsBusy] = React.useState(false);
  const [insightsError, setInsightsError] = React.useState<string | null>(null);
  const [insightsResult, setInsightsResult] =
    React.useState<AIInsightsSummary | null>(null);
  const [groundedStats, setGroundedStats] =
    React.useState<GroundedAnalyticsInput | null>(null);

  // Load initial AI config, banks, and quizzes when signed in as creator/admin
  React.useEffect(() => {
    if (!canUseCloudProxy) return;

    let cancelled = false;
    void (async () => {
      try {
        const [cfgRes, banksRes, quizzesRes] = await Promise.all([
          aiStudioApi.getConfig(),
          aiStudioApi.listBanks().catch(() => ({ banks: [] as QuestionBank[] })),
          aiStudioApi.listQuizzes().catch(() => ({ quizzes: [] as Quiz[] })),
        ]);
        if (cancelled) return;
        setCloudConfig(cfgRes.config);
        setBanks(banksRes.banks);
        setQuizzes(quizzesRes.quizzes);
        if (banksRes.banks.length > 0) {
          setExplainBankId((prev) => prev || banksRes.banks[0]!.id);
          setQualityBankId((prev) => prev || banksRes.banks[0]!.id);
        }
        if (cfgRes.config.enabled && !ollamaConfig.enabled) {
          setActiveEngine('cloud');
          setShowSetup(false);
        } else if (ollamaConfig.enabled) {
          setActiveEngine('ollama');
        }
      } catch {
        // Ignore initial load error; user can configure manually
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [canUseCloudProxy, ollamaConfig.enabled]);

  // Persist non-secret Ollama settings locally
  const handleOllamaUpdated = (next: LocalOllamaConfig) => {
    setOllamaConfig(next);
    try {
      if (next.enabled) {
        localStorage.setItem(OLLAMA_STORAGE_KEY, JSON.stringify(next));
      } else {
        localStorage.removeItem(OLLAMA_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  };

  // Load questions when explainBankId changes
  React.useEffect(() => {
    if (!canUseCloudProxy || !explainBankId) {
      setExplainBankQuestions([]);
      return;
    }
    let cancelled = false;
    void aiStudioApi
      .listBankQuestions(explainBankId, 30)
      .then((res) => {
        if (!cancelled) setExplainBankQuestions(res.items);
      })
      .catch(() => {
        if (!cancelled) setExplainBankQuestions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [canUseCloudProxy, explainBankId]);

  // Load questions when qualityBankId changes
  React.useEffect(() => {
    if (!canUseCloudProxy || !qualityBankId) {
      setQualityQuestions([]);
      setSelectedQualityIds([]);
      return;
    }
    let cancelled = false;
    void aiStudioApi
      .listBankQuestions(qualityBankId, 30)
      .then((res) => {
        if (cancelled) return;
        setQualityQuestions(res.items);
        setSelectedQualityIds(res.items.slice(0, 10).map((q) => q.id));
      })
      .catch(() => {
        if (!cancelled) {
          setQualityQuestions([]);
          setSelectedQualityIds([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [canUseCloudProxy, qualityBankId]);

  const activeProviderId: AIProviderId =
    activeEngine === 'ollama'
      ? 'ollama'
      : cloudConfig.provider ?? 'openai';
  const activeModel =
    activeEngine === 'ollama'
      ? ollamaConfig.model
      : cloudConfig.model ?? 'gpt-4o-mini';

  const isEngineReady =
    (activeEngine === 'cloud' && cloudConfig.enabled) ||
    (activeEngine === 'ollama' && ollamaConfig.enabled);

  // Live deterministic pre-flight estimates
  const generateEstimate = React.useMemo(
    () =>
      estimateAITokensAndCost({
        provider: activeProviderId,
        model: activeModel,
        rawText: `${genTopic}\n${genSubject}\n${genContext}`,
        estimatedOutputTokens: Math.max(600, genCount * 320),
      }),
    [activeProviderId, activeModel, genTopic, genSubject, genContext, genCount]
  );

  const explainEstimate = React.useMemo(
    () =>
      estimateAITokensAndCost({
        provider: activeProviderId,
        model: activeModel,
        rawText: explainStem,
        estimatedOutputTokens: 900,
      }),
    [activeProviderId, activeModel, explainStem]
  );

  const selectedQualityBatch = React.useMemo(
    () =>
      qualityQuestions.filter((q) => selectedQualityIds.includes(q.id)).slice(0, 30),
    [qualityQuestions, selectedQualityIds]
  );

  const qualityEstimate = React.useMemo(
    () =>
      estimateAITokensAndCost({
        provider: activeProviderId,
        model: activeModel,
        rawText: selectedQualityBatch
          .map((q) => q.currentVersion?.stemMd ?? '')
          .join('\n'),
        estimatedOutputTokens: Math.max(600, selectedQualityBatch.length * 140),
      }),
    [activeProviderId, activeModel, selectedQualityBatch]
  );

  const insightsEstimate = React.useMemo(
    () =>
      estimateAITokensAndCost({
        provider: activeProviderId,
        model: activeModel,
        rawText: groundedStats
          ? JSON.stringify(groundedStats)
          : `quiz:${insightsQuizId || 'overview'}`,
        estimatedOutputTokens: 900,
      }),
    [activeProviderId, activeModel, groundedStats, insightsQuizId]
  );

  const runWithConsentGuard = (
    actionLabel: string,
    estimate: TokenCostEstimate,
    runner: () => Promise<void>
  ) => {
    if (activeEngine === 'cloud' && !sessionExternalConsent) {
      setPendingConsentAction({
        actionLabel,
        estimate,
        run: runner,
      });
      return;
    }
    void runner();
  };

  const toggleGenType = (type: QuestionType) => {
    setGenTypes((prev) => {
      if (prev.includes(type)) {
        return prev.length > 1 ? prev.filter((t) => t !== type) : prev;
      }
      return [...prev, type];
    });
  };

  // Action 1: Generate Questions (into Mandatory Review)
  const executeGenerateQuestions = async () => {
    setGenBusy(true);
    setGenError(null);
    try {
      if (activeEngine === 'ollama') {
        const prompt = buildGenerateQuestionsPrompt({
          topic: genTopic.trim(),
          subject: genSubject.trim() || undefined,
          difficulty: genDifficulty,
          questionTypes: genTypes,
          count: genCount,
          sourceContext: genContext.trim() || undefined,
        });
        const res = await generateOllamaStructured(
          prompt,
          aiGenerateQuestionsResponseSchema,
          {
            baseUrl: ollamaConfig.baseUrl,
            model: ollamaConfig.model,
          }
        );
        const drafts = toExtractedQuestionDrafts(res.data, {
          sourceFileId: 'ai_studio',
          defaultSubject: genSubject.trim() || null,
          defaultTopic: genTopic.trim(),
        });
        setReviewDrafts(drafts.map((draft) => ({ draft, status: 'pending' })));
      } else {
        const res = await aiStudioApi.generateQuestions({
          topic: genTopic.trim(),
          subject: genSubject.trim() || undefined,
          difficulty: genDifficulty,
          questionTypes: genTypes,
          count: genCount,
          sourceContext: genContext.trim() || undefined,
        });
        setReviewDrafts(
          res.drafts.map((draft) => ({ draft, status: 'pending' }))
        );
      }
    } catch (err) {
      setGenError(
        err instanceof Error ? err.message : 'Failed to generate question drafts.'
      );
    } finally {
      setGenBusy(false);
    }
  };

  // Action 2: Explain & Difficulty
  const executeExplain = async () => {
    setExplainBusy(true);
    setExplainError(null);
    try {
      const payload = {
        questionId: explainSelectedQuestion?.id,
        stemMd: explainStem.trim(),
        options: explainSelectedQuestion?.currentVersion?.options,
        answerKey:
          explainSelectedQuestion?.currentVersion?.answerKey ?? undefined,
      };

      if (activeEngine === 'ollama') {
        const prompt = buildExplainQuestionPrompt(payload);
        const res = await generateOllamaStructured(
          prompt,
          aiExplainOutputSchema,
          {
            baseUrl: ollamaConfig.baseUrl,
            model: ollamaConfig.model,
          }
        );
        setExplainResult(res.data);
      } else {
        const res = await aiStudioApi.explainQuestion(payload);
        setExplainResult(res.explanation);
      }
    } catch (err) {
      setExplainError(
        err instanceof Error ? err.message : 'Failed to generate explanation.'
      );
    } finally {
      setExplainBusy(false);
    }
  };

  // Action 3: Quality & Ambiguity Check
  const executeQualityReview = async () => {
    const batch = selectedQualityBatch
      .filter((q) => Boolean(q.currentVersion))
      .map((q) => ({
        id: q.id,
        type: q.currentVersion!.type,
        stemMd: q.currentVersion!.stemMd,
        options: q.currentVersion!.options,
        answerKey: q.currentVersion!.answerKey,
      }));

    if (batch.length === 0) {
      setQualityError('Select at least one bank question to review.');
      return;
    }

    setQualityBusy(true);
    setQualityError(null);
    try {
      if (activeEngine === 'ollama') {
        const prompt = buildQualityReviewPrompt({ questions: batch });
        const res = await generateOllamaStructured(
          prompt,
          aiQualityReviewOutputSchema,
          {
            baseUrl: ollamaConfig.baseUrl,
            model: ollamaConfig.model,
          }
        );
        setQualitySummary(res.data.summary);
        setQualityIssues(res.data.issues);
      } else {
        const res = await aiStudioApi.reviewQuality({ questions: batch });
        setQualitySummary(res.review.summary);
        setQualityIssues(res.issues);
      }
    } catch (err) {
      setQualityError(
        err instanceof Error ? err.message : 'Failed to run quality review.'
      );
    } finally {
      setQualityBusy(false);
    }
  };

  // Action 4: Grounded Analytics Insights
  const executeInsights = async () => {
    setInsightsBusy(true);
    setInsightsError(null);
    try {
      const scope = insightsQuizId ? 'quiz' : 'overview';
      if (activeEngine === 'ollama') {
        const statsRes = await aiStudioApi.getGroundedStats({
          quizId: insightsQuizId || undefined,
          scope,
          audience: insightsAudience,
        });
        if (statsRes.stats.completedAttempts === 0) {
          throw new Error(
            'No completed attempts found yet. Grounded AI insights require real submitted attempt data.'
          );
        }
        setGroundedStats(statsRes.stats);
        const prompt = buildGroundedInsightsPrompt(statsRes.stats);
        const res = await generateOllamaStructured(
          prompt,
          aiInsightsLlmOutputSchema,
          {
            baseUrl: ollamaConfig.baseUrl,
            model: ollamaConfig.model,
          }
        );
        setInsightsResult(buildAIInsightsSummary(res.data, 'ollama'));
      } else {
        const res = await aiStudioApi.generateInsights({
          quizId: insightsQuizId || undefined,
          scope,
          audience: insightsAudience,
        });
        setGroundedStats(res.groundedStats);
        setInsightsResult(res.insights);
      }
    } catch (err) {
      setInsightsError(
        err instanceof Error
          ? err.message
          : 'Failed to summarize grounded analytics.'
      );
    } finally {
      setInsightsBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Optional AI Studio
            </h1>
            <Badge variant="outline">Optional Assistant</Badge>
          </div>
          <p className="text-sm text-slate-600">
            Draft questions into Mandatory Review, generate explanations, audit
            distractor quality, or summarize grounded analytics with Cloud BYOK or
            Local Ollama.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {activeEngine === 'cloud' && cloudConfig.enabled ? (
            <Badge variant="indigo" className="py-1 px-3">
              <ShieldCheck className="h-3.5 w-3.5" />
              Cloud BYOK: {cloudConfig.provider} ({cloudConfig.maskedHint})
            </Badge>
          ) : activeEngine === 'ollama' && ollamaConfig.enabled ? (
            <Badge variant="success" className="py-1 px-3">
              <Laptop className="h-3.5 w-3.5" />
              Local Ollama: {ollamaConfig.model}
            </Badge>
          ) : (
            <Badge variant="default" className="py-1 px-3">
              AI Disabled (Manual Mode)
            </Badge>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowSetup((v) => !v)}
          >
            <Settings2 className="h-4 w-4" />
            {showSetup ? 'Hide Provider Setup' : 'Configure AI Provider'}
          </Button>
        </div>
      </div>

      {/* Mandatory "AI is Optional" Banner */}
      <Alert
        variant="info"
        title="AI is 100% Optional — Manual Workflows Always Work"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>
            QuizPilot&apos;s Question Banks, PDF/DOCX/OCR Importer, Quiz Builder,
            Live Rooms, and Deterministic Grading operate with zero AI dependency. AI
            never grades official submissions.
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/banks">
              <Button size="sm" variant="outline">
                <BookOpen className="h-3.5 w-3.5" />
                Question Banks
              </Button>
            </Link>
            <Link to="/import">
              <Button size="sm" variant="outline">
                <FileUp className="h-3.5 w-3.5" />
                Exact Importer
              </Button>
            </Link>
            <Link to="/quizzes">
              <Button size="sm" variant="outline">
                <ClipboardList className="h-3.5 w-3.5" />
                Quizzes
              </Button>
            </Link>
          </div>
        </div>
      </Alert>

      {/* Dual Engine Selector when both are configured */}
      {cloudConfig.enabled && ollamaConfig.enabled ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs">
          <span className="font-medium text-slate-700">Active Execution Path:</span>
          <Button
            size="sm"
            variant={activeEngine === 'cloud' ? 'primary' : 'outline'}
            onClick={() => setActiveEngine('cloud')}
          >
            Cloud BYOK ({cloudConfig.provider})
          </Button>
          <Button
            size="sm"
            variant={activeEngine === 'ollama' ? 'primary' : 'outline'}
            onClick={() => setActiveEngine('ollama')}
          >
            Local Ollama ({ollamaConfig.model})
          </Button>
        </div>
      ) : null}

      {/* Provider Configuration Panel */}
      {showSetup ? (
        <ProviderSetupCard
          canUseCloudProxy={canUseCloudProxy}
          cloudConfig={cloudConfig}
          ollamaConfig={ollamaConfig}
          activeEngine={activeEngine}
          onActiveEngineChange={setActiveEngine}
          onCloudConfigUpdated={(cfg) => {
            setCloudConfig(cfg);
            setSessionExternalConsent(false);
          }}
          onOllamaConfigUpdated={handleOllamaUpdated}
        />
      ) : null}

      {/* AI Studio Capabilities Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="flex-wrap">
          <TabsTrigger value="generate">
            <span className="inline-flex items-center gap-1.5">
              <Wand2 className="h-3.5 w-3.5" />
              Generate Questions
            </span>
          </TabsTrigger>
          <TabsTrigger value="explain">
            <span className="inline-flex items-center gap-1.5">
              <HelpCircle className="h-3.5 w-3.5" />
              Explain &amp; Difficulty
            </span>
          </TabsTrigger>
          <TabsTrigger value="quality">
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5" />
              Quality &amp; Ambiguity Check
            </span>
          </TabsTrigger>
          <TabsTrigger value="insights">
            <span className="inline-flex items-center gap-1.5">
              <BarChart3 className="h-3.5 w-3.5" />
              Grounded Insights
            </span>
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Generate Questions + Inline Mandatory Review */}
        <TabsContent value="generate" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-indigo-600" />
                Draft Question Generator
              </CardTitle>
              <CardDescription>
                Generate draft questions from a topic or source snippet. All drafts
                land in Mandatory Human Review tagged{' '}
                <code>extractionMode: ai_generated</code>.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-2">
                  <Label htmlFor="gen-topic">Topic / Learning Objective</Label>
                  <Input
                    id="gen-topic"
                    value={genTopic}
                    onChange={(e) => setGenTopic(e.target.value)}
                    placeholder="e.g., Kinematics and Projectile Motion"
                  />
                </div>
                <div>
                  <Label htmlFor="gen-subject">Subject (Optional)</Label>
                  <Input
                    id="gen-subject"
                    value={genSubject}
                    onChange={(e) => setGenSubject(e.target.value)}
                    placeholder="e.g., Physics"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <Label htmlFor="gen-difficulty">Difficulty</Label>
                  <select
                    id="gen-difficulty"
                    value={genDifficulty}
                    onChange={(e) =>
                      setGenDifficulty(e.target.value as DifficultyLevel)
                    }
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                  >
                    <option value="easy">Easy</option>
                    <option value="medium">Medium</option>
                    <option value="hard">Hard</option>
                  </select>
                </div>

                <div>
                  <Label htmlFor="gen-count">Question Count (1–20)</Label>
                  <Input
                    id="gen-count"
                    type="number"
                    min={1}
                    max={20}
                    value={genCount}
                    onChange={(e) =>
                      setGenCount(
                        Math.min(20, Math.max(1, Number(e.target.value) || 1))
                      )
                    }
                  />
                </div>

                <div>
                  <Label>Question Types</Label>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {QUESTION_TYPE_OPTIONS.map((opt) => {
                      const active = genTypes.includes(opt.value);
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => toggleGenType(opt.value)}
                          className={`rounded-md border px-2 py-1 text-xs font-medium cursor-pointer transition-colors ${
                            active
                              ? 'border-indigo-600 bg-indigo-50 text-indigo-800'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div>
                <Label htmlFor="gen-context">
                  Source Material / Notes (Optional, wrapped in untrusted delimiters)
                </Label>
                <Textarea
                  id="gen-context"
                  rows={4}
                  value={genContext}
                  onChange={(e) => setGenContext(e.target.value)}
                  placeholder="Paste lecture notes, syllabus excerpts, or reading passages..."
                />
              </div>

              <TokenEstimatePill estimate={generateEstimate} />

              {genError ? <Alert variant="error">{genError}</Alert> : null}

              <div className="flex items-center gap-3">
                <Button
                  type="button"
                  variant="primary"
                  isLoading={genBusy}
                  disabled={!isEngineReady || !genTopic.trim()}
                  onClick={() =>
                    runWithConsentGuard(
                      `Generate ${genCount} draft question(s)`,
                      generateEstimate,
                      executeGenerateQuestions
                    )
                  }
                >
                  <Wand2 className="h-4 w-4" />
                  Generate Drafts for Review
                </Button>
                {!isEngineReady ? (
                  <span className="text-xs text-slate-500">
                    Connect Cloud BYOK or Local Ollama above to run AI generation.
                  </span>
                ) : null}
              </div>
            </CardContent>
          </Card>

          <GeneratedDraftsReview
            items={reviewDrafts}
            banks={banks}
            onBanksUpdated={setBanks}
            onUpdateItems={setReviewDrafts}
          />
        </TabsContent>

        {/* Tab 2: Explain & Difficulty Assistant */}
        <TabsContent value="explain" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Explanation &amp; Difficulty Assistant</CardTitle>
              <CardDescription>
                Draft student-friendly step-by-step explanations and calibrate
                difficulty tags for existing or draft questions.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {canUseCloudProxy && banks.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <Label htmlFor="explain-bank">Pick from Question Bank</Label>
                    <select
                      id="explain-bank"
                      value={explainBankId}
                      onChange={(e) => {
                        setExplainBankId(e.target.value);
                        setExplainSelectedQuestion(null);
                      }}
                      className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                    >
                      {banks.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.title}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="explain-question">Load Bank Question</Label>
                    <select
                      id="explain-question"
                      value={explainSelectedQuestion?.id ?? ''}
                      onChange={(e) => {
                        const q =
                          explainBankQuestions.find(
                            (item) => item.id === e.target.value
                          ) ?? null;
                        setExplainSelectedQuestion(q);
                        if (q?.currentVersion?.stemMd) {
                          setExplainStem(q.currentVersion.stemMd);
                        }
                      }}
                      className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                    >
                      <option value="">-- Enter manually below --</option>
                      {explainBankQuestions.map((q) => (
                        <option key={q.id} value={q.id}>
                          {(q.currentVersion?.stemMd ?? q.id).slice(0, 80)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : null}

              <div>
                <Label htmlFor="explain-stem">Question Stem (Markdown / KaTeX)</Label>
                <Textarea
                  id="explain-stem"
                  rows={4}
                  value={explainStem}
                  onChange={(e) => setExplainStem(e.target.value)}
                  placeholder="Enter or load a question stem to explain..."
                />
              </div>

              <TokenEstimatePill estimate={explainEstimate} />

              {explainError ? <Alert variant="error">{explainError}</Alert> : null}

              <Button
                type="button"
                variant="primary"
                isLoading={explainBusy}
                disabled={!isEngineReady || !explainStem.trim()}
                onClick={() =>
                  runWithConsentGuard(
                    'Generate explanation & difficulty analysis',
                    explainEstimate,
                    executeExplain
                  )
                }
              >
                <HelpCircle className="h-4 w-4" />
                Draft Explanation &amp; Difficulty
              </Button>

              {explainResult ? (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="indigo" className="capitalize">
                      Suggested Difficulty: {explainResult.suggestedDifficulty}
                    </Badge>
                    <span className="text-xs text-slate-600">
                      {explainResult.difficultyRationale}
                    </span>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-white p-3.5">
                    <MathText content={explainResult.explanationMd} />
                  </div>
                  {explainResult.keyConcepts.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="font-medium text-slate-700">
                        Key Concepts:
                      </span>
                      {explainResult.keyConcepts.map((c, idx) => (
                        <Badge key={idx} variant="outline">
                          {c}
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                  {explainResult.commonMisconceptions.length > 0 ? (
                    <div className="text-xs text-slate-700 space-y-1">
                      <span className="font-medium block">
                        Common Misconceptions:
                      </span>
                      <ul className="list-disc pl-5 space-y-0.5">
                        {explainResult.commonMisconceptions.map((m, idx) => (
                          <li key={idx}>{m}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab 3: Quality, Distractor & Semantic Duplicate Review */}
        <TabsContent value="quality" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Ambiguity, Distractor &amp; Semantic Duplicate Check</CardTitle>
              <CardDescription>
                Augments QuizPilot&apos;s deterministic n-gram duplicate detector by
                flagging ambiguous phrasing, weak distractors, missing keys, and
                semantic duplicates.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {!canUseCloudProxy ? (
                <Alert variant="info">
                  Sign in as a creator or admin to select questions from your
                  Question Banks for AI quality review.
                </Alert>
              ) : banks.length === 0 ? (
                <Alert variant="info">
                  Create a Question Bank and add questions first to run a batch
                  quality check.
                </Alert>
              ) : (
                <>
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div className="flex-1 min-w-[220px]">
                      <Label htmlFor="quality-bank">Question Bank</Label>
                      <select
                        id="quality-bank"
                        value={qualityBankId}
                        onChange={(e) => setQualityBankId(e.target.value)}
                        className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                      >
                        {banks.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.title} ({b.questionCount ?? 0} questions)
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setSelectedQualityIds(
                            qualityQuestions.slice(0, 30).map((q) => q.id)
                          )
                        }
                      >
                        Select Up to 30
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setSelectedQualityIds([])}
                      >
                        Clear
                      </Button>
                    </div>
                  </div>

                  {qualityQuestions.length > 0 ? (
                    <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                      {qualityQuestions.map((q) => {
                        const checked = selectedQualityIds.includes(q.id);
                        return (
                          <label
                            key={q.id}
                            className="flex items-start gap-2.5 px-3 py-2 text-xs hover:bg-slate-50 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setSelectedQualityIds((prev) =>
                                  prev.includes(q.id)
                                    ? prev.filter((id) => id !== q.id)
                                    : [...prev, q.id].slice(0, 30)
                                )
                              }
                              className="mt-0.5"
                            />
                            <div className="min-w-0 flex-1">
                              <span className="font-medium text-slate-900 line-clamp-1">
                                {q.currentVersion?.stemMd ?? q.id}
                              </span>
                              <span className="text-slate-500">
                                {q.currentVersion?.type} •{' '}
                                {q.currentVersion?.difficulty}
                              </span>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">
                      No questions found in this bank yet.
                    </p>
                  )}

                  <TokenEstimatePill estimate={qualityEstimate} />

                  {qualityError ? (
                    <Alert variant="error">{qualityError}</Alert>
                  ) : null}

                  <Button
                    type="button"
                    variant="primary"
                    isLoading={qualityBusy}
                    disabled={!isEngineReady || selectedQualityBatch.length === 0}
                    onClick={() =>
                      runWithConsentGuard(
                        `Review ${selectedQualityBatch.length} question(s) for ambiguity & weak distractors`,
                        qualityEstimate,
                        executeQualityReview
                      )
                    }
                  >
                    <AlertTriangle className="h-4 w-4" />
                    Audit Selected Questions ({selectedQualityBatch.length})
                  </Button>
                </>
              )}

              {qualitySummary ? (
                <div className="space-y-3 pt-2">
                  <Alert
                    variant={qualityIssues.length === 0 ? 'success' : 'info'}
                    title="Quality Audit Summary"
                  >
                    {qualitySummary}
                  </Alert>

                  {qualityIssues.map((issue, idx) => (
                    <div
                      key={`${issue.questionId}-${issue.code}-${idx}`}
                      className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-1.5 text-sm"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant={
                            issue.severity === 'error'
                              ? 'danger'
                              : issue.severity === 'warning'
                                ? 'warning'
                                : 'indigo'
                          }
                        >
                          {issue.severity}
                        </Badge>
                        <Badge variant="outline">{issue.code}</Badge>
                        <span className="font-mono text-xs text-slate-500">
                          Question: {issue.questionId}
                          {issue.relatedQuestionId
                            ? ` ↔ ${issue.relatedQuestionId}`
                            : ''}
                        </span>
                      </div>
                      <p className="text-slate-800">{issue.message}</p>
                      {issue.suggestion ? (
                        <p className="text-xs text-emerald-800 bg-emerald-50 rounded px-2.5 py-1.5">
                          <strong>Suggestion:</strong> {issue.suggestion}
                        </p>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab 4: Grounded Analytics Insights */}
        <TabsContent value="insights" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Grounded Performance Insights</CardTitle>
              <CardDescription>
                Summarizes real server-computed D1 aggregates (completed attempts,
                served-count accuracy, topic breakdown). AI never grades or alters
                official scores.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {!canUseCloudProxy ? (
                <Alert variant="info">
                  Sign in as a creator or admin to summarize quiz and cohort
                  analytics from D1.
                </Alert>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <Label htmlFor="insights-quiz">Analytics Scope</Label>
                      <select
                        id="insights-quiz"
                        value={insightsQuizId}
                        onChange={(e) => setInsightsQuizId(e.target.value)}
                        className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                      >
                        <option value="">
                          All Owned Quizzes (Creator Overview)
                        </option>
                        {quizzes.map((qz) => (
                          <option key={qz.id} value={qz.id}>
                            {qz.title} ({qz.mode})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <Label htmlFor="insights-audience">Summary Perspective</Label>
                      <select
                        id="insights-audience"
                        value={insightsAudience}
                        onChange={(e) =>
                          setInsightsAudience(
                            e.target.value as 'creator' | 'student'
                          )
                        }
                        className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                      >
                        <option value="creator">
                          Instructor / Cohort Teaching Brief
                        </option>
                        <option value="student">
                          Student Revision Recommendations
                        </option>
                      </select>
                    </div>
                  </div>

                  <TokenEstimatePill estimate={insightsEstimate} />

                  {insightsError ? (
                    <Alert variant="error">{insightsError}</Alert>
                  ) : null}

                  <Button
                    type="button"
                    variant="primary"
                    isLoading={insightsBusy}
                    disabled={!isEngineReady}
                    onClick={() =>
                      runWithConsentGuard(
                        'Summarize server-computed D1 analytics aggregates',
                        insightsEstimate,
                        executeInsights
                      )
                    }
                  >
                    <BarChart3 className="h-4 w-4" />
                    Generate Grounded Insights
                  </Button>
                </>
              )}

              {groundedStats ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <span className="text-xs text-slate-500 block">
                      Completed Attempts
                    </span>
                    <span className="text-lg font-bold text-slate-900">
                      {groundedStats.completedAttempts}
                    </span>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <span className="text-xs text-slate-500 block">
                      Average Score
                    </span>
                    <span className="text-lg font-bold text-slate-900">
                      {groundedStats.averageScore} / {groundedStats.maxScore}
                    </span>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <span className="text-xs text-slate-500 block">
                      Median Score
                    </span>
                    <span className="text-lg font-bold text-slate-900">
                      {groundedStats.medianScore}
                    </span>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <span className="text-xs text-slate-500 block">
                      Topics Tracked
                    </span>
                    <span className="text-lg font-bold text-slate-900">
                      {groundedStats.topicBreakdown.length}
                    </span>
                  </div>
                </div>
              ) : null}

              {insightsResult ? (
                <div className="rounded-xl border border-indigo-200 bg-white p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-base font-semibold text-slate-900">
                      {insightsResult.headline}
                    </h3>
                    <Badge variant="indigo" className="uppercase">
                      {insightsResult.provider}
                    </Badge>
                  </div>

                  {insightsResult.strengths.length > 0 ? (
                    <div className="space-y-1.5">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                        Observed Strengths
                      </h4>
                      <ul className="space-y-1 text-sm text-slate-700">
                        {insightsResult.strengths.map((s, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <CheckCircle2 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                            <span>{s}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {insightsResult.focusTopics.length > 0 ? (
                    <div className="space-y-2">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                        Topic Focus &amp; Recommendations
                      </h4>
                      <div className="space-y-2">
                        {insightsResult.focusTopics.map((topic, idx) => {
                          const pct = Math.round(topic.accuracyRate * 100);
                          return (
                            <div
                              key={idx}
                              className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5"
                            >
                              <div className="flex items-center justify-between text-sm">
                                <span className="font-medium text-slate-900">
                                  {topic.topic}
                                </span>
                                <Badge
                                  variant={
                                    pct >= 75
                                      ? 'success'
                                      : pct >= 50
                                        ? 'warning'
                                        : 'danger'
                                  }
                                >
                                  {pct}% accuracy
                                </Badge>
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                                <div
                                  className="h-full bg-indigo-600 rounded-full"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <p className="text-xs text-slate-600">
                                {topic.recommendation}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* External-Processing Consent Dialog */}
      {pendingConsentAction ? (
        <ConsentDialog
          open={true}
          provider={activeProviderId}
          model={activeModel}
          estimate={pendingConsentAction.estimate}
          actionLabel={pendingConsentAction.actionLabel}
          onCancel={() => setPendingConsentAction(null)}
          onConfirm={(remember) => {
            const action = pendingConsentAction;
            if (remember) {
              setSessionExternalConsent(true);
            }
            setPendingConsentAction(null);
            void action.run();
          }}
        />
      ) : null}
    </div>
  );
}

export default AiStudioPage;
