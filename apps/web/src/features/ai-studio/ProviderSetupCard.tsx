import * as React from 'react';
import {
  Check,
  Cloud,
  Copy,
  KeyRound,
  Laptop,
  PlugZap,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  AIConfigSummary,
  AIKeyStorageMode,
  AIProviderId,
} from '@quizpilot/shared';
import {
  DEFAULT_OLLAMA_BASE_URL,
  getOllamaCorsInstructions,
  testOllamaConnection,
  type OllamaConnectionResult,
} from '../../lib/ollamaClient.js';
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
} from '../../components/ui/index.js';
import { aiStudioApi } from './api.js';

export type CloudProviderId = Exclude<AIProviderId, 'ollama'>;
export type CloudStorageMode = Exclude<AIKeyStorageMode, 'browser_local'>;

export interface LocalOllamaConfig {
  enabled: boolean;
  baseUrl: string;
  model: string;
}

const CLOUD_PROVIDER_OPTIONS: Array<{
  id: CloudProviderId;
  label: string;
  defaultModel: string;
  suggestions: string[];
}> = [
  {
    id: 'openai',
    label: 'OpenAI',
    defaultModel: 'gpt-4o-mini',
    suggestions: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1'],
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    defaultModel: 'gemini-2.5-flash',
    suggestions: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    defaultModel: 'claude-sonnet-4-20250514',
    suggestions: [
      'claude-sonnet-4-20250514',
      'claude-3-5-haiku-latest',
      'claude-3-5-sonnet-latest',
    ],
  },
  {
    id: 'groq',
    label: 'Groq',
    defaultModel: 'llama-3.3-70b-versatile',
    suggestions: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    defaultModel: 'openai/gpt-4o-mini',
    suggestions: [
      'openai/gpt-4o-mini',
      'anthropic/claude-3.5-sonnet',
      'google/gemini-2.0-flash-001',
    ],
  },
  {
    id: 'custom_openai',
    label: 'Custom OpenAI-Compatible',
    defaultModel: 'gpt-4o-mini',
    suggestions: ['gpt-4o-mini', 'qwen2.5-72b-instruct'],
  },
];

export interface ProviderSetupCardProps {
  canUseCloudProxy: boolean;
  cloudConfig: AIConfigSummary;
  ollamaConfig: LocalOllamaConfig;
  activeEngine: 'none' | 'cloud' | 'ollama';
  onActiveEngineChange: (engine: 'none' | 'cloud' | 'ollama') => void;
  onCloudConfigUpdated: (config: AIConfigSummary) => void;
  onOllamaConfigUpdated: (config: LocalOllamaConfig) => void;
}

export function ProviderSetupCard({
  canUseCloudProxy,
  cloudConfig,
  ollamaConfig,
  activeEngine,
  onActiveEngineChange,
  onCloudConfigUpdated,
  onOllamaConfigUpdated,
}: ProviderSetupCardProps): React.ReactElement {
  const [setupTab, setSetupTab] = React.useState<'cloud' | 'ollama'>(
    activeEngine === 'ollama' ? 'ollama' : 'cloud'
  );

  // Cloud BYOK form state
  const [provider, setProvider] = React.useState<CloudProviderId>(
    cloudConfig.provider && cloudConfig.provider !== 'ollama'
      ? cloudConfig.provider
      : 'openai'
  );
  const [storageMode, setStorageMode] = React.useState<CloudStorageMode>(
    cloudConfig.mode && cloudConfig.mode !== 'browser_local'
      ? cloudConfig.mode
      : 'ephemeral_cookie'
  );
  const [model, setModel] = React.useState<string>(
    cloudConfig.model || 'gpt-4o-mini'
  );
  const [baseUrl, setBaseUrl] = React.useState<string>(
    cloudConfig.baseUrl || ''
  );
  const [apiKey, setApiKey] = React.useState<string>('');
  const [consentChecked, setConsentChecked] = React.useState<boolean>(false);
  const [cloudBusy, setCloudBusy] = React.useState(false);
  const [cloudTestResult, setCloudTestResult] = React.useState<{
    ok: boolean;
    message: string;
    models?: string[];
  } | null>(null);
  const [cloudError, setCloudError] = React.useState<string | null>(null);

  // Local Ollama form state
  const [ollamaUrl, setOllamaUrl] = React.useState<string>(
    ollamaConfig.baseUrl || DEFAULT_OLLAMA_BASE_URL
  );
  const [ollamaModel, setOllamaModel] = React.useState<string>(
    ollamaConfig.model || 'llama3.2'
  );
  const [ollamaBusy, setOllamaBusy] = React.useState(false);
  const [ollamaStatus, setOllamaStatus] =
    React.useState<OllamaConnectionResult | null>(null);
  const [copiedCommand, setCopiedCommand] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (cloudConfig.enabled && cloudConfig.provider && cloudConfig.provider !== 'ollama') {
      setProvider(cloudConfig.provider);
      if (cloudConfig.mode && cloudConfig.mode !== 'browser_local') {
        setStorageMode(cloudConfig.mode);
      }
      if (cloudConfig.model) setModel(cloudConfig.model);
      setBaseUrl(cloudConfig.baseUrl ?? '');
    }
  }, [cloudConfig]);

  const selectedProviderMeta =
    CLOUD_PROVIDER_OPTIONS.find((p) => p.id === provider) ??
    CLOUD_PROVIDER_OPTIONS[0]!;

  const corsGuide = React.useMemo(() => getOllamaCorsInstructions(), []);

  const handleProviderChange = (nextProvider: CloudProviderId) => {
    setProvider(nextProvider);
    const meta = CLOUD_PROVIDER_OPTIONS.find((p) => p.id === nextProvider);
    if (meta) {
      setModel(meta.defaultModel);
    }
    setCloudTestResult(null);
    setCloudError(null);
  };

  const handleSaveCloud = async (e: React.FormEvent) => {
    e.preventDefault();
    setCloudError(null);
    setCloudTestResult(null);
    setCloudBusy(true);

    try {
      const res = await aiStudioApi.saveConfig({
        provider,
        mode: storageMode,
        apiKey: apiKey.trim() || undefined,
        baseUrl: provider === 'custom_openai' ? baseUrl.trim() : null,
        model: model.trim() || selectedProviderMeta.defaultModel,
        consentExternalProcessing: consentChecked,
      });
      setApiKey('');
      onCloudConfigUpdated(res.config);
      onActiveEngineChange('cloud');
      setCloudTestResult({
        ok: true,
        message: `Saved ${res.config.provider} (${res.config.mode === 'ephemeral_cookie' ? 'ephemeral HttpOnly cookie' : 'encrypted D1'}) with key ${res.config.maskedHint}.`,
      });
    } catch (err) {
      setCloudError(
        err instanceof Error ? err.message : 'Failed to save cloud configuration.'
      );
    } finally {
      setCloudBusy(false);
    }
  };

  const handleTestCloud = async () => {
    setCloudError(null);
    setCloudTestResult(null);
    setCloudBusy(true);
    try {
      const res = await aiStudioApi.testConnection({
        provider,
        apiKey: apiKey.trim() || undefined,
        baseUrl: provider === 'custom_openai' ? baseUrl.trim() || null : null,
        model: model.trim() || selectedProviderMeta.defaultModel,
      });
      setCloudTestResult({
        ok: res.ok,
        message: res.ok
          ? `Connected to ${provider} in ${res.latencyMs}ms (${res.models.length} model(s) discovered).`
          : res.error || 'Connection test failed.',
        models: res.models,
      });
    } catch (err) {
      setCloudError(
        err instanceof Error ? err.message : 'Connection test failed.'
      );
    } finally {
      setCloudBusy(false);
    }
  };

  const handleDisconnectCloud = async () => {
    setCloudError(null);
    setCloudTestResult(null);
    setCloudBusy(true);
    try {
      const res = await aiStudioApi.disconnectConfig();
      setApiKey('');
      onCloudConfigUpdated(res.config);
      if (ollamaConfig.enabled) {
        onActiveEngineChange('ollama');
      } else {
        onActiveEngineChange('none');
      }
      setCloudTestResult({
        ok: true,
        message: 'Disconnected Cloud BYOK and wiped ephemeral cookie & D1 record.',
      });
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : 'Failed to disconnect.');
    } finally {
      setCloudBusy(false);
    }
  };

  const handleTestOllama = async () => {
    setOllamaBusy(true);
    const res = await testOllamaConnection(ollamaUrl);
    setOllamaStatus(res);
    if (res.ok && res.models.length > 0 && !res.models.includes(ollamaModel)) {
      setOllamaModel(res.models[0]!);
    }
    setOllamaBusy(false);
  };

  const handleActivateOllama = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUrl = ollamaUrl.trim() || DEFAULT_OLLAMA_BASE_URL;
    const trimmedModel = ollamaModel.trim() || 'llama3.2';
    onOllamaConfigUpdated({
      enabled: true,
      baseUrl: trimmedUrl,
      model: trimmedModel,
    });
    onActiveEngineChange('ollama');
    if (!ollamaStatus) {
      await handleTestOllama();
    }
  };

  const handleDisconnectOllama = () => {
    onOllamaConfigUpdated({
      enabled: false,
      baseUrl: DEFAULT_OLLAMA_BASE_URL,
      model: 'llama3.2',
    });
    setOllamaStatus(null);
    if (cloudConfig.enabled) {
      onActiveEngineChange('cloud');
    } else {
      onActiveEngineChange('none');
    }
  };

  const copyCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCommand(cmd);
      setTimeout(() => setCopiedCommand(null), 1800);
    } catch {
      // Clipboard API unavailable; ignore gracefully
    }
  };

  return (
    <Card>
      <CardHeader className="pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-indigo-600" />
              AI Provider Connection (Optional)
            </CardTitle>
            <CardDescription>
              Choose Cloud BYOK (server-proxied, encrypted keys) or Local Ollama
              (browser-direct on your machine).
            </CardDescription>
          </div>
          <div className="flex items-center gap-1.5 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setSetupTab('cloud')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                setupTab === 'cloud'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Cloud className="h-3.5 w-3.5" />
              Cloud BYOK
            </button>
            <button
              type="button"
              onClick={() => setSetupTab('ollama')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                setupTab === 'ollama'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Laptop className="h-3.5 w-3.5" />
              Local Ollama
            </button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {setupTab === 'cloud' ? (
          !canUseCloudProxy ? (
            <Alert variant="info" title="Creator or Admin Sign-In Required for Cloud BYOK">
              Sign in as a creator or admin to store encrypted Cloud BYOK keys on the
              server proxy. Or switch to <strong>Local Ollama</strong> to run models
              directly from your browser.
            </Alert>
          ) : (
            <form onSubmit={(e) => void handleSaveCloud(e)} className="space-y-4">
              {cloudConfig.enabled ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50/60 px-3.5 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="indigo" className="uppercase">
                      {cloudConfig.provider}
                    </Badge>
                    <span className="font-medium text-slate-900">
                      Model: {cloudConfig.model}
                    </span>
                    <span className="font-mono text-slate-600">
                      Key: {cloudConfig.maskedHint}
                    </span>
                    <Badge variant="outline">
                      {cloudConfig.mode === 'ephemeral_cookie'
                        ? 'Ephemeral Cookie'
                        : 'Encrypted D1'}
                    </Badge>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleDisconnectCloud()}
                    disabled={cloudBusy}
                    className="text-rose-700 border-rose-200 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Disconnect &amp; Wipe
                  </Button>
                </div>
              ) : null}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="ai-cloud-provider">Cloud Provider</Label>
                  <select
                    id="ai-cloud-provider"
                    value={provider}
                    onChange={(e) =>
                      handleProviderChange(e.target.value as CloudProviderId)
                    }
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-indigo-600"
                  >
                    {CLOUD_PROVIDER_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <Label htmlFor="ai-cloud-model">Model</Label>
                  <Input
                    id="ai-cloud-model"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder={selectedProviderMeta.defaultModel}
                    list="ai-cloud-model-suggestions"
                    required
                  />
                  <datalist id="ai-cloud-model-suggestions">
                    {(cloudTestResult?.models?.length
                      ? cloudTestResult.models
                      : selectedProviderMeta.suggestions
                    ).map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="ai-cloud-key">
                    API Key {cloudConfig.enabled ? '(leave blank to keep existing)' : ''}
                  </Label>
                  <Input
                    id="ai-cloud-key"
                    type="password"
                    autoComplete="off"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={
                      cloudConfig.maskedHint
                        ? `Saved (${cloudConfig.maskedHint}) — enter to replace`
                        : 'Paste your provider API key'
                    }
                  />
                </div>

                {provider === 'custom_openai' ? (
                  <div>
                    <Label htmlFor="ai-cloud-baseurl">
                      Custom HTTPS Base URL (SSRF-Protected)
                    </Label>
                    <Input
                      id="ai-cloud-baseurl"
                      type="url"
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      placeholder="https://api.your-llm-host.com/v1"
                      required
                    />
                  </div>
                ) : (
                  <div className="flex items-end">
                    <p className="text-xs text-slate-500 pb-2">
                      Keys are AES-GCM encrypted server-side and never returned in API
                      responses or browser storage.
                    </p>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <Label>BYOK Credential Storage Mode</Label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label
                    className={`flex items-start gap-2.5 rounded-lg border p-3 cursor-pointer text-xs ${
                      storageMode === 'ephemeral_cookie'
                        ? 'border-indigo-600 bg-indigo-50/50'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <input
                      type="radio"
                      name="ai-storage-mode"
                      checked={storageMode === 'ephemeral_cookie'}
                      onChange={() => setStorageMode('ephemeral_cookie')}
                      className="mt-0.5"
                    />
                    <div>
                      <span className="font-semibold text-slate-900">
                        Ephemeral HttpOnly Cookie (Recommended)
                      </span>
                      <p className="mt-0.5 text-slate-600">
                        AES-GCM encrypted session cookie (24h TTL). Never written to D1.
                      </p>
                    </div>
                  </label>

                  <label
                    className={`flex items-start gap-2.5 rounded-lg border p-3 cursor-pointer text-xs ${
                      storageMode === 'persistent_encrypted'
                        ? 'border-indigo-600 bg-indigo-50/50'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <input
                      type="radio"
                      name="ai-storage-mode"
                      checked={storageMode === 'persistent_encrypted'}
                      onChange={() => setStorageMode('persistent_encrypted')}
                      className="mt-0.5"
                    />
                    <div>
                      <span className="font-semibold text-slate-900">
                        Persistent Encrypted (Opt-In)
                      </span>
                      <p className="mt-0.5 text-slate-600">
                        Stored AES-GCM encrypted in D1 across sessions until disconnected.
                      </p>
                    </div>
                  </label>
                </div>
              </div>

              <label className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-xs text-amber-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-amber-400"
                />
                <span>
                  I understand that prompts, questions, and source snippets sent through
                  Cloud BYOK leave this device and are processed by{' '}
                  <strong className="uppercase">{provider}</strong>. AI outputs are
                  advisory only and never grade official submissions.
                </span>
              </label>

              {cloudError ? <Alert variant="error">{cloudError}</Alert> : null}
              {cloudTestResult ? (
                <Alert variant={cloudTestResult.ok ? 'success' : 'error'}>
                  {cloudTestResult.message}
                </Alert>
              ) : null}

              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  type="submit"
                  variant="primary"
                  isLoading={cloudBusy}
                  disabled={!consentChecked}
                >
                  <ShieldCheck className="h-4 w-4" />
                  Save Cloud BYOK
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleTestCloud()}
                  disabled={cloudBusy}
                >
                  <PlugZap className="h-4 w-4" />
                  Test Connection
                </Button>
              </div>
            </form>
          )
        ) : (
          <form onSubmit={(e) => void handleActivateOllama(e)} className="space-y-4">
            <Alert variant="success" title="100% Local & On-Device">
              Browser calls <code className="text-xs">{ollamaUrl}</code> directly. No
              prompts, source text, or credentials touch QuizPilot&apos;s servers or any
              third-party cloud.
            </Alert>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="ai-ollama-url">Local Ollama Endpoint</Label>
                <Input
                  id="ai-ollama-url"
                  type="url"
                  value={ollamaUrl}
                  onChange={(e) => setOllamaUrl(e.target.value)}
                  placeholder="http://localhost:11434"
                  required
                />
              </div>

              <div>
                <Label htmlFor="ai-ollama-model">Installed Model Name</Label>
                {ollamaStatus?.models?.length ? (
                  <select
                    id="ai-ollama-model"
                    value={ollamaModel}
                    onChange={(e) => setOllamaModel(e.target.value)}
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-indigo-600"
                  >
                    {ollamaStatus.models.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                ) : (
                  <Input
                    id="ai-ollama-model"
                    value={ollamaModel}
                    onChange={(e) => setOllamaModel(e.target.value)}
                    placeholder="llama3.2"
                    required
                  />
                )}
              </div>
            </div>

            {ollamaStatus ? (
              <Alert
                variant={ollamaStatus.ok ? 'success' : 'warning'}
                title={
                  ollamaStatus.ok
                    ? `Ollama Ready (${ollamaStatus.latencyMs}ms)`
                    : 'Ollama Connection Issue'
                }
              >
                {ollamaStatus.ok
                  ? `Detected ${ollamaStatus.models.length} local model(s): ${ollamaStatus.models.slice(0, 6).join(', ') || 'none pulled yet'}.`
                  : ollamaStatus.error}
              </Alert>
            ) : null}

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">
                  Browser CORS Setup Helper ({corsGuide.envVar})
                </span>
                <Badge variant="outline" className="font-mono text-[11px]">
                  Origin: {corsGuide.origin}
                </Badge>
              </div>
              <p className="text-xs text-slate-600">{corsGuide.note}</p>
              <div className="space-y-1.5">
                {corsGuide.commands.map((item) => (
                  <div
                    key={item.platform}
                    className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <span className="block text-[11px] font-medium text-slate-500">
                        {item.platform}
                      </span>
                      <code className="block truncate text-xs text-slate-900">
                        {item.command}
                      </code>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => void copyCommand(item.command)}
                      aria-label={`Copy ${item.platform} command`}
                    >
                      {copiedCommand === item.command ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </Button>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Button type="submit" variant="primary">
                <Laptop className="h-4 w-4" />
                Use Local Ollama
              </Button>
              <Button
                type="button"
                variant="outline"
                isLoading={ollamaBusy}
                onClick={() => void handleTestOllama()}
              >
                <PlugZap className="h-4 w-4" />
                Test /api/tags
              </Button>
              {ollamaConfig.enabled ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={handleDisconnectOllama}
                  className="text-rose-700 hover:bg-rose-50"
                >
                  <Trash2 className="h-4 w-4" />
                  Disconnect Ollama
                </Button>
              ) : null}
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
