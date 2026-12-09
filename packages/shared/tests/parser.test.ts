import { describe, expect, it } from 'vitest';
import {
  computeContentHash,
  extractDocxXmlText,
  extractOmmlLatex,
  parseExamDocument,
  pdfJsItemsToLayoutItems,
  reconstructPdfReadingOrder,
  validateImportFileDescriptor,
  validateMagicBytes,
  type PdfLayoutItem,
} from '../src/parser.js';

describe('@quizpilot/shared/parser', () => {
  describe('Magic-byte MIME validation & legacy .doc rejection', () => {
    it('detects PDF, PNG, JPEG, WEBP, and DOCX ZIP signatures accurately', () => {
      const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
      expect(validateMagicBytes(pdfBytes, 'application/pdf', 'paper.pdf')).toEqual({
        ok: true,
        detectedMime: 'application/pdf',
      });

      const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
      expect(validateMagicBytes(pngBytes, 'image/png', 'diagram.png')).toEqual({
        ok: true,
        detectedMime: 'image/png',
      });

      const jpgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
      expect(validateMagicBytes(jpgBytes, 'image/jpeg', 'scan.jpg')).toEqual({
        ok: true,
        detectedMime: 'image/jpeg',
      });

      const webpBytes = new Uint8Array([
        0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
      ]);
      expect(validateMagicBytes(webpBytes, 'image/webp', 'crop.webp')).toEqual({
        ok: true,
        detectedMime: 'image/webp',
      });

      const docxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
      expect(
        validateMagicBytes(
          docxBytes,
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'exam.docx'
        )
      ).toEqual({
        ok: true,
        detectedMime:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
    });

    it('rejects legacy OLE2 .doc files with clear conversion guidance', () => {
      const ole2Bytes = new Uint8Array([
        0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00,
      ]);
      const res = validateMagicBytes(ole2Bytes, 'application/msword', 'old_exam.doc');
      expect(res.ok).toBe(false);
      expect(res.errorCode).toBe('LEGACY_DOC_UNSUPPORTED');
      expect(res.errorMessage).toContain('.docx');
      expect(res.errorMessage).toContain('.pdf');

      const descRes = validateImportFileDescriptor({
        filename: 'legacy.doc',
        mimeType: 'application/msword',
        sizeBytes: 2048,
      });
      expect(descRes.ok).toBe(false);
      expect(descRes.errorCode).toBe('LEGACY_DOC_UNSUPPORTED');
    });

    it('rejects mismatched signatures and disguised executables', () => {
      const fakePdf = new Uint8Array([0x4d, 0x5a, 0x90, 0x00]); // MZ executable header
      const res = validateMagicBytes(fakePdf, 'application/pdf', 'malware.pdf');
      expect(res.ok).toBe(false);
      expect(res.errorCode).toBe('UNSUPPORTED_FILE_TYPE');

      const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const mismatch = validateMagicBytes(pngBytes, 'application/pdf', 'wrong.pdf');
      expect(mismatch.ok).toBe(false);
      expect(mismatch.errorCode).toBe('MIME_MISMATCH');
    });
  });

  describe('computeContentHash', () => {
    it('produces deterministic SHA-256 hex invariant to whitespace and case', async () => {
      const h1 = await computeContentHash({
        type: 'single_mcq',
        stemMd: 'What is   the derivative of $x^2$?',
        options: [{ textMd: '2x' }, { textMd: 'x' }],
      });
      const h2 = await computeContentHash({
        type: 'single_mcq',
        stemMd: '  what is the derivative of $x^2$? ',
        options: ['2x', 'x'],
      });
      const h3 = await computeContentHash({
        type: 'single_mcq',
        stemMd: 'What is the derivative of $x^3$?',
        options: ['3x^2', 'x^2'],
      });

      expect(h1).toMatch(/^[a-f0-9]{64}$/);
      expect(h1).toBe(h2);
      expect(h1).not.toBe(h3);
    });
  });

  describe('Multi-column PDF reading-order reconstruction', () => {
    it('reconstructs full-width header, left column, then right column from (x, y) coords', () => {
      const items: PdfLayoutItem[] = [
        // Full-width top header (y=760)
        { str: 'PHYSICS MIDTERM EXAMINATION', x: 140, y: 760, width: 320, height: 14 },
        // Interleaved y rows for left column (x: 40..250) and right column (x: 320..540)
        { str: '1. SI unit of force?', x: 40, y: 700, width: 140, height: 11 },
        { str: '3. Speed of light?', x: 320, y: 700, width: 130, height: 11 },
        { str: 'A) Joule', x: 40, y: 680, width: 70, height: 11 },
        { str: 'B) Newton', x: 130, y: 680, width: 75, height: 11 },
        { str: 'A) 3e8 m/s', x: 320, y: 680, width: 80, height: 11 },
        { str: 'B) 3e6 m/s', x: 420, y: 680, width: 80, height: 11 },
        { str: '2. SI unit of energy?', x: 40, y: 640, width: 150, height: 11 },
        { str: '4. Unit of charge?', x: 320, y: 640, width: 130, height: 11 },
        { str: 'A) Watt', x: 40, y: 620, width: 65, height: 11 },
        { str: 'B) Joule', x: 130, y: 620, width: 70, height: 11 },
        { str: 'A) Coulomb', x: 320, y: 620, width: 85, height: 11 },
        { str: 'B) Ampere', x: 420, y: 620, width: 85, height: 11 },
      ];

      const res = reconstructPdfReadingOrder(items, { pageWidth: 600 });
      expect(res.columnCount).toBe(2);
      expect(res.multiColumnUncertain).toBe(false);

      const lines = res.text.split('\n');
      expect(lines[0]).toBe('PHYSICS MIDTERM EXAMINATION');
      expect(lines[1]).toBe('1. SI unit of force?');
      expect(lines[3]).toBe('2. SI unit of energy?');
      expect(lines[5]).toBe('3. Speed of light?');
      expect(lines[7]).toBe('4. Unit of charge?');
    });

    it('keeps single-column layout when wide stems cross center above inline options', () => {
      const pdfJsRaw = [
        { str: '1. Evaluate the definite integral of f(x) from 0 to 1 carefully.', transform: [1, 0, 0, 1, 50, 720], width: 480, height: 12 },
        { str: 'A) 1/2', transform: [1, 0, 0, 1, 50, 700], width: 50, height: 11 },
        { str: 'B) 1/3', transform: [1, 0, 0, 1, 180, 700], width: 50, height: 11 },
        { str: 'C) 1/4', transform: [1, 0, 0, 1, 310, 700], width: 50, height: 11 },
        { str: 'D) 1', transform: [1, 0, 0, 1, 440, 700], width: 40, height: 11 },
        { str: '2. Which theorem guarantees continuity implies integrability?', transform: [1, 0, 0, 1, 50, 660], width: 470, height: 12 },
        { str: 'A) Riemann', transform: [1, 0, 0, 1, 50, 640], width: 70, height: 11 },
        { str: 'B) Fermat', transform: [1, 0, 0, 1, 200, 640], width: 70, height: 11 },
      ];

      const layoutItems = pdfJsItemsToLayoutItems(pdfJsRaw);
      const res = reconstructPdfReadingOrder(layoutItems, { pageWidth: 600 });
      expect(res.columnCount).toBe(1);
      expect(res.text).toContain('A) 1/2   B) 1/3   C) 1/4   D) 1');
    });

    it('flags multi_column_uncertain when gutter is very narrow or body items bleed across center', () => {
      const items: PdfLayoutItem[] = [
        { str: '1. Left question stem', x: 40, y: 700, width: 230, height: 11 },
        { str: '2. Right question stem', x: 280, y: 700, width: 230, height: 11 },
        { str: 'A) Opt 1', x: 40, y: 680, width: 100, height: 11 },
        { str: 'A) Opt R1', x: 280, y: 680, width: 100, height: 11 },
        { str: 'B) Opt 2', x: 40, y: 660, width: 100, height: 11 },
        { str: 'B) Opt R2', x: 280, y: 660, width: 100, height: 11 },
      ];
      const parsed = parseExamDocument({
        sourceFileId: 'f_tight_cols',
        pdfPages: [{ page: 1, items, pageWidth: 550 }],
      });
      expect(parsed.warnings).toContain('multi_column_uncertain');
      expect(parsed.drafts[0]!.warnings).toContain('multi_column_uncertain');
    });
  });

  describe('Word OMML <m:oMath> extraction', () => {
    it('extracts fractions, exponents, radicals, integrals, delimiters, and matrices cleanly', () => {
      const docXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
  <w:body>
    <w:p>
      <w:r><w:t xml:space="preserve">1. Evaluate </w:t></w:r>
      <m:oMath>
        <m:nary>
          <m:naryPr><m:chr m:val="∫"/></m:naryPr>
          <m:sub><m:r><m:t>0</m:t></m:r></m:sub>
          <m:sup><m:r><m:t>1</m:t></m:r></m:sup>
          <m:e>
            <m:f>
              <m:num><m:sSup><m:e><m:r><m:t>x</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup></m:num>
              <m:den><m:rad><m:e><m:r><m:t>x+1</m:t></m:r></m:e></m:rad></m:den>
            </m:f>
          </m:e>
        </m:nary>
      </m:oMath>
      <w:r><w:t xml:space="preserve"> dx. [3 marks]</w:t></w:r>
    </w:p>
    <w:p><w:r><w:t>A) 0   B) 1/2   C) 1   D) 2</w:t></w:r></w:p>
    <w:p><w:r><w:t>Answer: B</w:t></w:r></w:p>
  </w:body>
</w:document>`;

      const extracted = extractDocxXmlText(docXml);
      expect(extracted.mathCount).toBe(1);
      expect(extracted.warnings).toEqual([]);
      expect(extracted.text).toContain(
        '1. Evaluate $\\int_{0}^{1} \\frac{x^{2}}{\\sqrt{x+1}}$ dx. [3 marks]'
      );

      const parsed = parseExamDocument({
        sourceFileId: 'file_docx_1',
        docxXml: docXml,
      });
      expect(parsed.drafts).toHaveLength(1);
      expect(parsed.drafts[0]!.marks).toBe(3);
      expect(parsed.drafts[0]!.stemMd).toContain('\\frac{x^{2}}{\\sqrt{x+1}}');
      expect(parsed.drafts[0]!.options).toHaveLength(4);
      expect(parsed.drafts[0]!.answerKey).toEqual({
        type: 'single_mcq',
        correctOptionId: 'b',
      });
    });

    it('flags unparsed OMML tags without crashing or altering surrounding text', () => {
      const omml = `<m:oMath><m:customUnsupported><m:r><m:t>z</m:t></m:r></m:customUnsupported></m:oMath>`;
      const res = extractOmmlLatex(omml);
      expect(res.latex).toBe('z');
      expect(res.unparsedTags).toContain('m:customUnsupported');

      const docXml = `<w:document xmlns:w="w" xmlns:m="m"><w:body><w:p><w:r><w:t>1. Check </w:t></w:r>${omml}</w:p></w:body></w:document>`;
      const parsed = parseExamDocument({ sourceFileId: 'f_unp', docxXml: docXml });
      expect(parsed.warnings).toContain('unparsed_math');
      expect(parsed.drafts[0]!.warnings).toContain('unparsed_math');
      expect(parsed.drafts[0]!.warnings).toContain('missing_answer_key');
    });
  });

  describe('Two-stage Exact Extraction & Answer-Key Matching', () => {
    it('extracts mixed question boundaries, inline/multiline options, marks, explanations, passages, and end-of-paper key', () => {
      const examText = `
Directions (Q1-Q2): Read the passage carefully.
A particle moves along the x-axis with velocity $v(t) = 3t^2 - 6t$ m/s.

1. What is the acceleration at $t = 2$ s? [+4, -1]
A) $0\\text{ m/s}^2$   B) $6\\text{ m/s}^2$   C) $12\\text{ m/s}^2$   D) $-6\\text{ m/s}^2$
Explanation: Differentiate $v(t)$ to get $a(t) = 6t - 6$.

Q2) At which times is the particle momentarily at rest? (Select all)
(a) t = 0
(b) t = 1
(c) t = 2
(d) t = 3

(3) Is momentum always conserved in an inelastic collision? [2 marks]
1) True
2) False

4. Compute the value of $\\frac{15}{3} + 7$.

5. What is the chemical symbol for Gold?
Answer: Au

6. Unanswered open question for human review?
A) Alpha
B) Beta

Answer Key
1. B  2. A, C  3. True  4. 12 ± 0.1
`;

      const res = parseExamDocument({
        sourceFileId: 'file_pdf_1',
        text: examText,
        defaultSubject: 'Physics',
      });

      expect(res.drafts).toHaveLength(6);

      // Q1: inline options, marks/negMarks, explanation, passage group, matched key B
      const q1 = res.drafts[0]!;
      expect(q1.groupTempId).toBe('grp_1');
      expect(q1.stimulusMd).toContain('velocity $v(t) = 3t^2 - 6t$');
      expect(q1.stemMd).toBe('What is the acceleration at $t = 2$ s?');
      expect(q1.marks).toBe(4);
      expect(q1.negativeMarks).toBe(1);
      expect(q1.options.map((o) => o.id)).toEqual(['a', 'b', 'c', 'd']);
      expect(q1.answerKey).toEqual({ type: 'single_mcq', correctOptionId: 'b' });
      expect(q1.explanationMd).toBe('Differentiate $v(t)$ to get $a(t) = 6t - 6$.');
      expect(q1.extractionMode).toBe('exact');
      expect(q1.warnings).toEqual([]);

      // Q2: multi_mcq matched to A, C and still shares passage group
      const q2 = res.drafts[1]!;
      expect(q2.groupTempId).toBe('grp_1');
      expect(q2.type).toBe('multi_mcq');
      expect(q2.answerKey).toEqual({
        type: 'multi_mcq',
        correctOptionIds: ['a', 'c'],
      });

      // Q3: true_false with numbered 1)/2) options & outside Q1-Q2 range
      const q3 = res.drafts[2]!;
      expect(q3.groupTempId).toBeNull();
      expect(q3.type).toBe('true_false');
      expect(q3.marks).toBe(2);
      expect(q3.answerKey).toEqual({ type: 'true_false', correctBoolean: true });

      // Q4: numeric with tolerance
      const q4 = res.drafts[3]!;
      expect(q4.type).toBe('numeric');
      expect(q4.answerKey).toEqual({
        type: 'numeric',
        targetValue: 12,
        tolerance: 0.1,
        unit: null,
      });

      // Q5: inline short answer
      const q5 = res.drafts[4]!;
      expect(q5.type).toBe('short_answer');
      expect(q5.answerKey).toEqual({
        type: 'short_answer',
        acceptedAnswers: ['Au'],
      });

      // Q6: missing answer key NEVER invented
      const q6 = res.drafts[5]!;
      expect(q6.answerKey).toBeNull();
      expect(q6.warnings).toContain('missing_answer_key');
      expect(res.stats.missingAnswerKeyCount).toBe(1);
    });

    it('supports horizontal tabular answer-key grids and refuses invalid option letters', () => {
      const text = `
1. First question?
A) One  B) Two  C) Three  D) Four

2. Second question?
A) Yes  B) No

Answer Key
1   2
C   E
`;
      const res = parseExamDocument({ sourceFileId: 'file_tab', text });
      expect(res.drafts[0]!.answerKey).toEqual({
        type: 'single_mcq',
        correctOptionId: 'c',
      });
      // E does not exist on a 2-option question -> never fabricates
      expect(res.drafts[1]!.answerKey).toBeNull();
      expect(res.drafts[1]!.warnings).toContain('missing_answer_key');
      expect(res.drafts[1]!.warnings).toContain('low_confidence');
    });
  });
});
