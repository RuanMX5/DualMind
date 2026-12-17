// Markdown de las respuestas con bloques de código con botón de copiar.
import { memo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { IconCheck, IconCopy } from '../lib/icons.jsx';

export function useCopy(timeout = 1600) {
  const [copied, setCopied] = useState(false);
  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), timeout);
    } catch {
      setCopied(false);
    }
  };
  return [copied, copy];
}

function nodeText(node) {
  if (!node) return '';
  if (node.type === 'text') return node.value;
  return (node.children || []).map(nodeText).join('');
}

function CodeBlock({ node, children }) {
  const [copied, copy] = useCopy();
  const codeNode = node?.children?.find((c) => c.tagName === 'code');
  const className = (codeNode?.properties?.className || []).join(' ');
  const lang = /language-([\w+#.-]+)/.exec(className)?.[1] || '';
  const raw = nodeText(codeNode).replace(/\n$/, '');
  return (
    <div className="group/code my-4 overflow-hidden rounded-xl border border-white/[0.07] bg-[#0a0a0c]">
      <div className="flex items-center justify-between border-b border-white/[0.05] bg-white/[0.02] px-3.5 py-1.5">
        <span className="font-mono text-[11.5px] lowercase text-ink-500">{lang || 'texto'}</span>
        <button
          onClick={() => copy(raw)}
          className="flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11.5px] text-ink-500 transition-colors hover:bg-white/[0.06] hover:text-ink-200"
        >
          {copied ? <IconCheck size={13} className="text-emerald-400" /> : <IconCopy size={13} />}
          {copied ? 'Copiado' : 'Copiar'}
        </button>
      </div>
      <pre className="overflow-x-auto px-4 py-3.5 font-mono text-[13px] leading-[1.6]">{children}</pre>
    </div>
  );
}

const components = {
  pre: CodeBlock,
  a({ href, children }) {
    return (
      <a
        href={href}
        onClick={(e) => {
          e.preventDefault();
          if (href) window.api.openExternal(href);
        }}
        title={href}
      >
        {children}
      </a>
    );
  },
  table({ children }) {
    return (
      <div className="my-4 overflow-x-auto rounded-xl border border-white/[0.07]">
        <table className="!my-0">{children}</table>
      </div>
    );
  },
  img({ src, alt }) {
    return <img src={src} alt={alt || ''} className="max-h-96 rounded-lg" />;
  },
};

const remarkPlugins = [remarkGfm];
const rehypePlugins = [[rehypeHighlight, { detect: true, ignoreMissing: true }]];

function MarkdownImpl({ text }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}

// Memo: los bloques ya terminados no se vuelven a parsear en cada token.
export const Markdown = memo(MarkdownImpl);
