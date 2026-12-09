import * as React from 'react';
import katex from 'katex';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { cn } from '../lib/cn.js';

export interface MathTextProps {
  content: string;
  inline?: boolean;
  className?: string;
}

const MATH_TOKEN_PREFIX = '@@QPMATH_';
const MATH_TOKEN_SUFFIX = '@@';

function renderKatexFragment(expr: string, displayMode: boolean): string {
  return katex.renderToString(expr.trim(), {
    displayMode,
    throwOnError: false,
    strict: false,
    output: 'htmlAndMathml',
  });
}

function renderSafeMathMarkdown(source: string, inline: boolean): string {
  const mathTokens: string[] = [];
  const codeTokens: string[] = [];

  // 1. Protect fenced & inline code blocks from math parsing.
  let protectedText = source.replace(/```[\s\S]*?```|`[^`\n]+`/g, (match) => {
    const idx = codeTokens.push(match) - 1;
    return `@@QPCODE_${idx}@@`;
  });

  // 2. Replace display math ($$...$$ and \[...\]) before inline math.
  protectedText = protectedText.replace(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g, (_m, a: string, b: string) => {
    const html = renderKatexFragment(a ?? b ?? '', true);
    const idx = mathTokens.push(html) - 1;
    return `${MATH_TOKEN_PREFIX}${idx}${MATH_TOKEN_SUFFIX}`;
  });

  // 3. Replace inline math ($...$ and \(...\)), ignoring escaped \$ and currency-like spaces.
  protectedText = protectedText.replace(
    /(?<!\\)\$(?!\s)([^$\n]+?)(?<!\s)\$|\\\((.+?)\\\)/g,
    (_m, a: string, b: string) => {
      const html = renderKatexFragment(a ?? b ?? '', false);
      const idx = mathTokens.push(html) - 1;
      return `${MATH_TOKEN_PREFIX}${idx}${MATH_TOKEN_SUFFIX}`;
    }
  );

  // 4. Restore code blocks before Markdown parses them.
  protectedText = protectedText.replace(/@@QPCODE_(\d+)@@/g, (_m, idxStr: string) => {
    return codeTokens[Number(idxStr)] ?? '';
  });

  const parsedHtml = inline
    ? (marked.parseInline(protectedText, { breaks: true }) as string)
    : (marked.parse(protectedText, { breaks: true, gfm: true }) as string);

  // 5. Restore rendered KaTeX HTML fragments.
  const combinedHtml = parsedHtml.replace(
    /@@QPMATH_(\d+)@@/g,
    (_m, idxStr: string) => mathTokens[Number(idxStr)] ?? ''
  );

  return DOMPurify.sanitize(combinedHtml, {
    USE_PROFILES: { html: true, mathMl: true },
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'style'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover'],
  });
}

export function MathText({
  content,
  inline = false,
  className,
}: MathTextProps): React.ReactElement {
  const sanitizedHtml = React.useMemo(
    () => renderSafeMathMarkdown(content, inline),
    [content, inline]
  );

  if (inline) {
    return (
      <span
        className={cn('math-prose', className)}
        dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
      />
    );
  }

  return (
    <div
      className={cn('math-prose text-slate-800 leading-relaxed', className)}
      dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
    />
  );
}
