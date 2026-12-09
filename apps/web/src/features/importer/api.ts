import type {
  ExtractedQuestionDraft,
  ImportBatch,
  ImportFile,
  ImportMergeStrategy,
  QuestionBank,
} from '@quizpilot/shared';
import { apiRequest } from '../../lib/api.js';

export interface CreateBatchFileInput {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  pageCount?: number | null;
  headerBase64?: string;
}

export interface CreateBatchResponse {
  batch: ImportBatch;
  files: ImportFile[];
}

export interface GetBatchResponse {
  batch: ImportBatch;
  files: ImportFile[];
}

export interface UpdateImportFileResponse {
  batch: ImportBatch;
  file: ImportFile;
}

export interface CropUploadResponse {
  assetKey: string;
  url: string;
  contentType: string;
  sizeBytes: number;
  expiresAt: string | null;
}

export interface FinalizeDraftPayload extends ExtractedQuestionDraft {
  approved: boolean;
}

export interface FinalizeBatchResponse {
  batchId: string;
  mergeStrategy: ImportMergeStrategy;
  banks: Array<{
    id: string;
    title: string;
    sourceFileId: string | null;
    importedCount: number;
    created: boolean;
  }>;
  importedCount: number;
  skippedUnapprovedCount: number;
}

export interface PurgeExpiredResponse {
  ok: boolean;
  purgedBlobs: number;
  purgedFiles: number;
  purgedBatches: number;
  purgedAt: string;
}

export const importerApi = {
  listBatches: () =>
    apiRequest<{ batches: ImportBatch[] }>('/api/imports/batches'),

  getBatch: (batchId: string) =>
    apiRequest<GetBatchResponse>(`/api/imports/batches/${encodeURIComponent(batchId)}`),

  createBatch: (payload: {
    targetBankId?: string | null;
    mergeStrategy: ImportMergeStrategy;
    files: CreateBatchFileInput[];
  }) =>
    apiRequest<CreateBatchResponse>('/api/imports/batches', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateFileStatus: (
    batchId: string,
    fileId: string,
    payload: {
      status: ImportFile['status'];
      pageCount?: number | null;
      extractedCount?: number;
      errorMessage?: string | null;
    }
  ) =>
    apiRequest<UpdateImportFileResponse>(
      `/api/imports/batches/${encodeURIComponent(batchId)}/files/${encodeURIComponent(fileId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  uploadCrop: (
    batchId: string,
    fileId: string,
    blob: Blob,
    filename = 'crop.png'
  ) => {
    const formData = new FormData();
    formData.append('file', blob, filename);
    return apiRequest<CropUploadResponse>(
      `/api/imports/batches/${encodeURIComponent(batchId)}/files/${encodeURIComponent(fileId)}/crop`,
      {
        method: 'POST',
        body: formData,
      }
    );
  },

  finalizeBatch: (
    batchId: string,
    payload: {
      targetBankId?: string | null;
      newBankTitle?: string;
      mergeStrategy: ImportMergeStrategy;
      drafts: FinalizeDraftPayload[];
    }
  ) =>
    apiRequest<FinalizeBatchResponse>(
      `/api/imports/batches/${encodeURIComponent(batchId)}/finalize`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  purgeExpired: () =>
    apiRequest<PurgeExpiredResponse>('/api/imports/purge-expired', {
      method: 'POST',
    }),

  listBanks: async (): Promise<QuestionBank[]> => {
    try {
      const res = await apiRequest<{ banks: QuestionBank[] }>('/api/banks');
      return res.banks ?? [];
    } catch {
      return [];
    }
  },

  getAssetUrl: (assetKey: string): string =>
    `/api/imports/assets?key=${encodeURIComponent(assetKey)}`,
};
