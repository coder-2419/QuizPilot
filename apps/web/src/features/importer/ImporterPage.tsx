import * as React from 'react';
import { Link } from 'react-router-dom';
import type {
  ImportBatch,
  ImportFile,
  ImportMergeStrategy,
} from '@quizpilot/shared';
import { validateMagicBytes } from '@quizpilot/shared/parser';
import {
  AlertCircle,
  CheckCircle2,
  FileCheck2,
  FileText,
  FileUp,
  History,
  Loader2,
  Play,
  ShieldCheck,
  Trash2,
  UploadCloud,
} from 'lucide-react';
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
} from '../../components/ui/index.js';
import { useAuth } from '../auth/AuthContext.js';
import { importerApi, type FinalizeBatchResponse } from './api.js';
import type { LocalSourceFileContext } from './PageCropper.js';
import {
  ReviewWorkspace,
  type ReviewDraftItem,
} from './ReviewWorkspace.js';
import { ImportWorkerClient } from './workerClient.js';

interface StagedLocalFile {
  localId: string;
  file: File;
  buffer: ArrayBuffer;
  headerBase64: string;
  precheckOk: boolean;
  precheckError: string | null;
  detectedMime: string | null;
}

interface FileProgressState {
  stage: string;
  progress: number;
  usedOcrPages: number[];
  embeddedImageCount?: number;
}

const OCR_LANGUAGES = [
  { code: 'eng', label: 'English (eng)' },
  { code: 'hin', label: 'Hindi (hin)' },
  { code: 'spa', label: 'Spanish (spa)' },
  { code: 'fra', label: 'French (fra)' },
  { code: 'deu', label: 'German (deu)' },
  { code: 'chi_sim', label: 'Chinese Simplified (chi_sim)' },
  { code: 'jpn', label: 'Japanese (jpn)' },
  { code: 'ara', label: 'Arabic (ara)' },
  { code: 'por', label: 'Portuguese (por)' },
  { code: 'rus', label: 'Russian (rus)' },
];

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ImporterPage(): React.ReactElement {
  const { actor, loading: authLoading } = useAuth();
  const workerClientRef = React.useRef<ImportWorkerClient | null>(null);
  if (!workerClientRef.current) {
    workerClientRef.current = new ImportWorkerClient();
  }

  React.useEffect(() => {
    const client = workerClientRef.current;
    return () => {
      client?.dispose();
    };
  }, []);

  const [activeTab, setActiveTab] = React.useState<'upload' | 'review' | 'history'>('upload');
  const [dragOver, setDragOver] = React.useState(false);

  const [stagedFiles, setStagedFiles] = React.useState<StagedLocalFile[]>([]);
  const [mergeStrategy, setMergeStrategy] = React.useState<ImportMergeStrategy>('combined');
  const [ocrEnabled, setOcrEnabled] = React.useState(true);
  const [forceOcr, setForceOcr] = React.useState(false);
  const [ocrLanguage, setOcrLanguage] = React.useState('eng');
  const [defaultSubject, setDefaultSubject] = React.useState('');
  const [defaultTopic, setDefaultTopic] = React.useState('');

  const [extracting, setExtracting] = React.useState(false);
  const [batchError, setBatchError] = React.useState<string | null>(null);

  const [activeBatch, setActiveBatch] = React.useState<ImportBatch | null>(null);
  const [batchFiles, setBatchFiles] = React.useState<ImportFile[]>([]);
  const [localFilesById, setLocalFilesById] = React.useState<
    Record<string, LocalSourceFileContext>
  >({});
  const [progressByFileId, setProgressByFileId] = React.useState<
    Record<string, FileProgressState>
  >({});
  const [drafts, setDrafts] = React.useState<ReviewDraftItem[]>([]);

  const [recentBatches, setRecentBatches] = React.useState<ImportBatch[]>([]);
  const [loadingBatches, setLoadingBatches] = React.useState(false);
  const [purging, setPurging] = React.useState(false);
  const [purgeNotice, setPurgeNotice] = React.useState<string | null>(null);

  const isCreatorOrAdmin =
    actor?.role === 'creator' || actor?.role === 'admin';

  const loadRecentBatches = React.useCallback(async () => {
    if (!isCreatorOrAdmin) return;
    setLoadingBatches(true);
    try {
      const res = await importerApi.listBatches();
      setRecentBatches(res.batches);
    } catch {
      // ignore initial fetch failure if offline
    } finally {
      setLoadingBatches(false);
    }
  }, [isCreatorOrAdmin]);

  React.useEffect(() => {
    void loadRecentBatches();
  }, [loadRecentBatches]);

  const handleAddFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const prepared: StagedLocalFile[] = [];
    for (const file of incoming) {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const headerSlice = bytes.subarray(0, Math.min(64, bytes.length));
      const check = validateMagicBytes(bytes, file.type || null, file.name);
      prepared.push({
        localId: `${file.name}_${file.size}_${Math.random().toString(36).slice(2, 8)}`,
        file,
        buffer,
        headerBase64: bytesToBase64(headerSlice),
        precheckOk: check.ok,
        precheckError: check.ok ? null : (check.errorMessage ?? 'Unsupported file.'),
        detectedMime: check.detectedMime,
      });
    }

    setStagedFiles((prev) => [...prev, ...prepared].slice(0, 25));
    setBatchError(null);
  };

  const handleStartBatch = async () => {
    if (stagedFiles.length === 0) return;

    setExtracting(true);
    setBatchError(null);
    setDrafts([]);
    setProgressByFileId({});

    try {
      const created = await importerApi.createBatch({
        mergeStrategy,
        files: stagedFiles.map((sf) => ({
          filename: sf.file.name,
          mimeType: sf.detectedMime || sf.file.type || 'application/octet-stream',
          sizeBytes: sf.file.size,
          headerBase64: sf.headerBase64,
        })),
      });

      setActiveBatch(created.batch);
      setBatchFiles(created.files);

      const localMap: Record<string, LocalSourceFileContext> = {};
      created.files.forEach((f, idx) => {
        const sf = stagedFiles[idx];
        if (sf) {
          localMap[f.id] = {
            id: f.id,
            filename: f.filename,
            mimeType: f.mimeType,
            pageCount: f.pageCount,
            buffer: sf.buffer,
          };
        }
      });
      setLocalFilesById(localMap);

      const collectedDrafts: ReviewDraftItem[] = [];

      // Process each file independently so one file error never aborts sibling files
      for (let idx = 0; idx < created.files.length; idx++) {
        const remoteFile = created.files[idx]!;
        const local = stagedFiles[idx];
        if (!local || remoteFile.status === 'failed') {
          continue;
        }

        setBatchFiles((prev) =>
          prev.map((f) =>
            f.id === remoteFile.id ? { ...f, status: 'extracting' } : f
          )
        );
        setProgressByFileId((prev) => ({
          ...prev,
          [remoteFile.id]: {
            stage: 'Starting Web Worker...',
            progress: 5,
            usedOcrPages: [],
          },
        }));

        try {
          await importerApi.updateFileStatus(created.batch.id, remoteFile.id, {
            status: 'extracting',
          });

          const res = await workerClientRef.current!.extractFile(
            {
              fileId: remoteFile.id,
              filename: remoteFile.filename,
              mimeType: remoteFile.mimeType,
              buffer: local.buffer,
              ocrEnabled,
              forceOcr,
              ocrLanguage,
              defaultSubject: defaultSubject.trim() || null,
              defaultTopic: defaultTopic.trim() || null,
            },
            (prog) => {
              setProgressByFileId((prev) => ({
                ...prev,
                [remoteFile.id]: {
                  stage: prog.stage,
                  progress: prog.progress,
                  usedOcrPages: prev[remoteFile.id]?.usedOcrPages ?? [],
                },
              }));
            }
          );

          setLocalFilesById((prev) => ({
            ...prev,
            [remoteFile.id]: {
              ...prev[remoteFile.id]!,
              mimeType: res.detectedMime,
              pageCount: res.pageCount,
            },
          }));

          const updated = await importerApi.updateFileStatus(
            created.batch.id,
            remoteFile.id,
            {
              status: 'ready_for_review',
              pageCount: res.pageCount,
              extractedCount: res.drafts.length,
            }
          );

          setActiveBatch(updated.batch);
          setBatchFiles((prev) =>
            prev.map((f) => (f.id === remoteFile.id ? updated.file : f))
          );
          setProgressByFileId((prev) => ({
            ...prev,
            [remoteFile.id]: {
              stage: `Extracted ${res.drafts.length} draft(s)`,
              progress: 100,
              usedOcrPages: res.usedOcrPages,
              embeddedImageCount: res.embeddedImageCount,
            },
          }));

          for (const d of res.drafts) {
            collectedDrafts.push({
              ...d,
              reviewStatus: 'pending',
            });
          }
        } catch (err) {
          const message =
            err instanceof Error ? err.message : 'Client-side extraction failed.';
          const failedUpdate = await importerApi
            .updateFileStatus(created.batch.id, remoteFile.id, {
              status: 'failed',
              errorMessage: message,
            })
            .catch(() => null);

          if (failedUpdate) {
            setActiveBatch(failedUpdate.batch);
            setBatchFiles((prev) =>
              prev.map((f) => (f.id === remoteFile.id ? failedUpdate.file : f))
            );
          } else {
            setBatchFiles((prev) =>
              prev.map((f) =>
                f.id === remoteFile.id
                  ? { ...f, status: 'failed', errorMessage: message }
                  : f
              )
            );
          }
        }
      }

      setDrafts(collectedDrafts);
      void loadRecentBatches();
      if (collectedDrafts.length > 0) {
        setActiveTab('review');
      }
    } catch (err) {
      setBatchError(
        err instanceof Error ? err.message : 'Failed to initialize import batch.'
      );
    } finally {
      setExtracting(false);
    }
  };

  const handlePurgeExpired = async () => {
    setPurging(true);
    setPurgeNotice(null);
    try {
      const res = await importerApi.purgeExpired();
      setPurgeNotice(
        `Purged ${res.purgedBlobs} expired blob(s), ${res.purgedFiles} staging file(s), and ${res.purgedBatches} unapproved batch(es).`
      );
      void loadRecentBatches();
    } catch (err) {
      setPurgeNotice(
        err instanceof Error ? err.message : 'Failed to purge expired staging data.'
      );
    } finally {
      setPurging(false);
    }
  };

  const handleFinalized = (res: FinalizeBatchResponse) => {
    setBatchFiles((prev) =>
      prev.map((f) => {
        const matchedBank = res.banks.find((b) => b.sourceFileId === f.id);
        if (matchedBank || (res.mergeStrategy === 'combined' && f.status === 'ready_for_review')) {
          return { ...f, status: 'approved' };
        }
        return f;
      })
    );
    void loadRecentBatches();
  };

  if (authLoading) {
    return (
      <div className="py-12 flex items-center justify-center text-sm text-slate-500 gap-2">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading Universal Importer...
      </div>
    );
  }

  if (!actor || !isCreatorOrAdmin) {
    return (
      <Card className="max-w-xl mx-auto mt-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileUp className="h-5 w-5 text-indigo-600" />
            Creator Sign-In Required
          </CardTitle>
          <CardDescription>
            Universal Question Bank Import is available to Creators and Administrators.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Alert variant="info">
            Sign in with a Creator or Admin account to extract PDFs, DOCX equations,
            and scanned images into versioned question banks.
          </Alert>
          <Link to="/login">
            <Button variant="primary">Go to Sign In</Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Universal Question Importer
            </h1>
            <Badge variant="indigo">
              <ShieldCheck className="h-3 w-3" />
              Exact Extraction · Client Web Worker
            </Badge>
          </div>
          <p className="text-sm text-slate-600 max-w-2xl">
            Parse multi-column PDFs, Word (.docx) OMML equations, and scanned images
            entirely in browser Web Workers. Every question goes through mandatory
            human review before saving to any question bank.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          isLoading={purging}
          onClick={() => void handlePurgeExpired()}
        >
          <Trash2 className="h-3.5 w-3.5" />
          Purge Expired Staging
        </Button>
      </div>

      {purgeNotice ? (
        <Alert variant="info" title="Staging Cleanup">
          {purgeNotice}
        </Alert>
      ) : null}

      {batchError ? (
        <Alert variant="error" title="Import Batch Error">
          {batchError}
        </Alert>
      ) : null}

      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as 'upload' | 'review' | 'history')}
      >
        <TabsList>
          <TabsTrigger value="upload">1. Upload &amp; Extract</TabsTrigger>
          <TabsTrigger value="review">
            2. Mandatory Review ({drafts.length})
          </TabsTrigger>
          <TabsTrigger value="history">
            Recent Batches ({recentBatches.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="upload" className="space-y-5">
          {/* Multi-file Dropzone */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Select Exam Papers, Word Documents, or Scanned Pages
              </CardTitle>
              <CardDescription>
                Supports PDF (<code>.pdf</code>), Word (<code>.docx</code> with OMML math),
                and images (<code>.png</code>, <code>.jpg</code>, <code>.webp</code>) up to 50 MB each.
                Legacy binary <code>.doc</code> files are flagged with conversion guidance without blocking other files.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  void handleAddFiles(e.dataTransfer.files);
                }}
                className={
                  dragOver
                    ? 'rounded-xl border-2 border-dashed border-indigo-600 bg-indigo-50/70 p-8 text-center transition-colors'
                    : 'rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 p-8 text-center hover:border-indigo-400 transition-colors'
                }
              >
                <UploadCloud className="h-9 w-9 text-indigo-600 mx-auto mb-2.5" />
                <p className="text-sm font-medium text-slate-900">
                  Drag and drop multiple papers here, or browse files
                </p>
                <p className="text-xs text-slate-500 mt-1 mb-4">
                  Up to 25 files per batch · Extracted verbatim without AI rewriting
                </p>
                <label className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 cursor-pointer">
                  <FileUp className="h-4 w-4" />
                  Choose Files
                  <input
                    type="file"
                    multiple
                    accept=".pdf,.docx,.doc,.png,.jpg,.jpeg,.webp,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/png,image/jpeg,image/webp"
                    className="sr-only"
                    onChange={(e) => {
                      if (e.target.files) {
                        void handleAddFiles(e.target.files);
                      }
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>

              {/* Extraction Settings */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
                <div>
                  <Label htmlFor="imp-merge-strategy">Bank Merge Strategy</Label>
                  <select
                    id="imp-merge-strategy"
                    value={mergeStrategy}
                    onChange={(e) =>
                      setMergeStrategy(e.target.value as ImportMergeStrategy)
                    }
                    className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900"
                  >
                    <option value="combined">Combined into One Bank</option>
                    <option value="separate">Separate Bank per File</option>
                  </select>
                </div>

                <div>
                  <Label htmlFor="imp-ocr-lang">OCR Language Pack</Label>
                  <select
                    id="imp-ocr-lang"
                    value={ocrLanguage}
                    disabled={!ocrEnabled}
                    onChange={(e) => setOcrLanguage(e.target.value)}
                    className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 disabled:bg-slate-100"
                  >
                    {OCR_LANGUAGES.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <Label htmlFor="imp-default-subject">Default Subject (Optional)</Label>
                  <Input
                    id="imp-default-subject"
                    value={defaultSubject}
                    onChange={(e) => setDefaultSubject(e.target.value)}
                    placeholder="e.g. Physics"
                  />
                </div>

                <div>
                  <Label htmlFor="imp-default-topic">Default Topic (Optional)</Label>
                  <Input
                    id="imp-default-topic"
                    value={defaultTopic}
                    onChange={(e) => setDefaultTopic(e.target.value)}
                    placeholder="e.g. Kinematics"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ocrEnabled}
                    onChange={(e) => setOcrEnabled(e.target.checked)}
                    className="rounded border-slate-300 cursor-pointer"
                  />
                  <span>
                    Enable Tesseract OCR for images &amp; scanned PDF pages
                  </span>
                </label>

                {ocrEnabled ? (
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={forceOcr}
                      onChange={(e) => setForceOcr(e.target.checked)}
                      className="rounded border-slate-300 cursor-pointer"
                    />
                    <span>Force OCR on all PDF pages (even with text layer)</span>
                  </label>
                ) : null}
              </div>

              {/* Pre-extraction staged queue */}
              {stagedFiles.length > 0 && batchFiles.length === 0 ? (
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-slate-700">
                      Staged Files ({stagedFiles.length})
                    </p>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={extracting}
                      onClick={() => setStagedFiles([])}
                    >
                      Clear All
                    </Button>
                  </div>

                  <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
                    {stagedFiles.map((sf) => (
                      <div
                        key={sf.localId}
                        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-2">
                            <FileText className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                            <span className="font-medium text-slate-900 truncate">
                              {sf.file.name}
                            </span>
                            <span className="text-slate-500 tabular-nums">
                              ({formatBytes(sf.file.size)})
                            </span>
                            <Badge
                              variant={sf.precheckOk ? 'success' : 'danger'}
                              className="text-[10px]"
                            >
                              {sf.precheckOk
                                ? sf.detectedMime ?? 'Valid'
                                : 'Will Isolate Error'}
                            </Badge>
                          </div>
                          {sf.precheckError ? (
                            <p className="text-rose-700 pl-5">{sf.precheckError}</p>
                          ) : null}
                        </div>

                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={extracting}
                          onClick={() =>
                            setStagedFiles((prev) =>
                              prev.filter((item) => item.localId !== sf.localId)
                            )
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5 text-slate-500" />
                        </Button>
                      </div>
                    ))}
                  </div>

                  <div className="flex justify-end pt-2">
                    <Button
                      variant="primary"
                      size="lg"
                      isLoading={extracting}
                      onClick={() => void handleStartBatch()}
                    >
                      <Play className="h-4 w-4" />
                      Extract All Files in Web Worker
                    </Button>
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>

          {/* Active Batch Per-File Status & Error Isolation */}
          {activeBatch && batchFiles.length > 0 ? (
            <Card>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">
                      Batch Extraction Status
                    </CardTitle>
                    <CardDescription>
                      Batch ID: <code>{activeBatch.id}</code> · Staging TTL expires{' '}
                      {new Date(activeBatch.expiresAt).toLocaleDateString()}
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="indigo">
                      {drafts.length} Draft{drafts.length === 1 ? '' : 's'} Ready
                    </Badge>
                    {!extracting ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setActiveBatch(null);
                          setBatchFiles([]);
                          setStagedFiles([]);
                          setDrafts([]);
                        }}
                      >
                        New Upload
                      </Button>
                    ) : null}
                    {drafts.length > 0 ? (
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => setActiveTab('review')}
                      >
                        Open Review Workspace →
                      </Button>
                    ) : null}
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-2.5">
                {batchFiles.map((file) => {
                  const prog = progressByFileId[file.id];
                  return (
                    <div
                      key={file.id}
                      className="rounded-lg border border-slate-200 bg-white p-3 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {file.status === 'failed' ? (
                            <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
                          ) : file.status === 'ready_for_review' ||
                            file.status === 'approved' ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                          ) : (
                            <Loader2 className="h-4 w-4 text-indigo-600 animate-spin shrink-0" />
                          )}
                          <span className="text-sm font-medium text-slate-900 truncate">
                            {file.filename}
                          </span>
                          <span className="text-xs text-slate-500 tabular-nums">
                            {formatBytes(file.sizeBytes)}
                          </span>
                          {file.pageCount ? (
                            <Badge variant="outline">{file.pageCount} pages</Badge>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-2">
                          <Badge
                            variant={
                              file.status === 'failed'
                                ? 'danger'
                                : file.status === 'approved' ||
                                    file.status === 'ready_for_review'
                                  ? 'success'
                                  : 'indigo'
                            }
                            className="capitalize"
                          >
                            {file.status.replace(/_/g, ' ')}
                          </Badge>
                          <Badge variant="default" className="tabular-nums">
                            {file.extractedCount} extracted
                          </Badge>
                          {file.approvedCount > 0 ? (
                            <Badge variant="success" className="tabular-nums">
                              {file.approvedCount} approved
                            </Badge>
                          ) : null}
                        </div>
                      </div>

                      {prog && file.status === 'extracting' ? (
                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px] text-slate-600">
                            <span>{prog.stage}</span>
                            <span className="tabular-nums">{prog.progress}%</span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full bg-indigo-600 transition-all duration-200"
                              style={{ width: `${prog.progress}%` }}
                            />
                          </div>
                        </div>
                      ) : null}

                      {prog && prog.usedOcrPages.length > 0 ? (
                        <p className="text-[11px] text-slate-500">
                          OCR ran on page(s): {prog.usedOcrPages.join(', ')}
                        </p>
                      ) : null}

                      {prog &&
                      prog.embeddedImageCount &&
                      prog.embeddedImageCount > 0 ? (
                        <p className="text-[11px] text-amber-700">
                          Detected {prog.embeddedImageCount} embedded image(s) inside DOCX — attach diagram images manually in Review Workspace if needed.
                        </p>
                      ) : null}

                      {file.errorMessage ? (
                        <Alert variant="error" className="py-2">
                          {file.errorMessage}
                        </Alert>
                      ) : null}
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          ) : null}
        </TabsContent>

        <TabsContent value="review">
          {!activeBatch || drafts.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center space-y-3">
                <FileCheck2 className="h-10 w-10 text-slate-400 mx-auto" />
                <p className="text-sm font-medium text-slate-900">
                  No extracted question drafts in review queue yet
                </p>
                <p className="text-xs text-slate-600">
                  Upload one or more PDF, DOCX, or image papers in Step 1 to populate
                  the Mandatory Review Workspace.
                </p>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => setActiveTab('upload')}
                >
                  Go to Upload &amp; Extract
                </Button>
              </CardContent>
            </Card>
          ) : (
            <ReviewWorkspace
              batchId={activeBatch.id}
              files={batchFiles}
              localFilesById={localFilesById}
              drafts={drafts}
              onChangeDrafts={setDrafts}
              mergeStrategy={mergeStrategy}
              onChangeMergeStrategy={setMergeStrategy}
              workerClient={workerClientRef.current}
              onFinalized={handleFinalized}
            />
          )}
        </TabsContent>

        <TabsContent value="history">
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <History className="h-4 w-4 text-indigo-600" />
                Recent Import Batches
              </CardTitle>
              <CardDescription>
                Staging files and unapproved diagram crops expire automatically after 7 days.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {loadingBatches ? (
                <div className="py-8 text-center text-sm text-slate-500">
                  Loading batch history...
                </div>
              ) : recentBatches.length === 0 ? (
                <div className="py-8 text-center text-sm text-slate-500">
                  No import batches recorded yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {recentBatches.map((b) => (
                    <div
                      key={b.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
                    >
                      <div className="space-y-0.5">
                        <p className="font-mono text-slate-900">{b.id}</p>
                        <p className="text-slate-500">
                          {new Date(b.createdAt).toLocaleString()} · Strategy:{' '}
                          <span className="capitalize">{b.mergeStrategy}</span> ·
                          Expires {new Date(b.expiresAt).toLocaleDateString()}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant="outline">{b.totalFiles} files</Badge>
                        <Badge variant="default">{b.extractedCount} extracted</Badge>
                        <Badge variant="success">{b.approvedCount} approved</Badge>
                        <Badge
                          variant={
                            b.status === 'completed'
                              ? 'success'
                              : b.status === 'failed'
                                ? 'danger'
                                : 'indigo'
                          }
                          className="capitalize"
                        >
                          {b.status.replace(/_/g, ' ')}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

export default ImporterPage;
