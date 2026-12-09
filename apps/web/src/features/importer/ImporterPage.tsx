import * as React from 'react';
import { FileUp } from 'lucide-react';
import { FeaturePlaceholder } from '../../components/FeaturePlaceholder.js';

export function ImporterPage(): React.ReactElement {
  return (
    <FeaturePlaceholder
      title="Universal Question Importer"
      description="Extract verbatim questions, math formulas, answer-key grids, and cropped diagrams directly inside browser Web Workers."
      milestone="Milestone 3"
      icon={FileUp}
      capabilities={[
        'Client-side PDF.js layout extraction, Mammoth.js DOCX + OMML math, and Tesseract.js OCR',
        'Side-by-side source page viewer with interactive bounding-box diagram cropper',
        'Mandatory keyboard-driven review workspace (Approve / Edit / Reject / Skip)',
        'Merge uploaded papers into one combined bank or separate per-file banks',
      ]}
      primaryAction={{ label: 'View Question Banks', to: '/banks' }}
    />
  );
}

export default ImporterPage;
