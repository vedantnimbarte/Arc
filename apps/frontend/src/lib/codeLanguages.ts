import type { LanguageSupport } from '@codemirror/language';
import { HighlightStyle } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { pathToLanguageId } from '@arc/editor';

// Shared by the editor and by anything else that shows code in ARC's colours
// (the agent chat's code blocks), so both highlight the same way.

/**
 * Map filename → CodeMirror language extension. The `pathToLanguageId`
 * helper (in `@arc/editor`) does the pure extension→id mapping; this
 * function lazy-imports the matching `@codemirror/lang-*` package so each
 * language ships as its own Vite chunk.
 */
export async function loadLanguage(path: string): Promise<LanguageSupport | null> {
  const id = pathToLanguageId(path);
  if (id === null || id === 'plain') return null;
  switch (id) {
    case 'javascript':
      return (await import('@codemirror/lang-javascript')).javascript({ jsx: false });
    case 'javascript-jsx':
      return (await import('@codemirror/lang-javascript')).javascript({ jsx: true });
    case 'typescript':
      return (await import('@codemirror/lang-javascript')).javascript({ typescript: true });
    case 'typescript-jsx':
      return (await import('@codemirror/lang-javascript')).javascript({ jsx: true, typescript: true });
    case 'json':
      return (await import('@codemirror/lang-json')).json();
    case 'html':
      return (await import('@codemirror/lang-html')).html();
    case 'css':
      return (await import('@codemirror/lang-css')).css();
    case 'markdown':
      return (await import('@codemirror/lang-markdown')).markdown();
    case 'python':
      return (await import('@codemirror/lang-python')).python();
    case 'rust':
      return (await import('@codemirror/lang-rust')).rust();
    case 'cpp':
      return (await import('@codemirror/lang-cpp')).cpp();
    case 'go':
      return (await import('@codemirror/lang-go')).go();
    case 'yaml':
      return (await import('@codemirror/lang-yaml')).yaml();
    case 'sql':
      return (await import('@codemirror/lang-sql')).sql();
    case 'xml':
      return (await import('@codemirror/lang-xml')).xml();
    case 'php':
      return (await import('@codemirror/lang-php')).php();
    case 'java':
      return (await import('@codemirror/lang-java')).java();
  }
}

/**
 * Arc's syntax colours, tuned for the pane background (#1c1f23, `--bg-base`).
 * Every colour clears 4.5:1 there (ratio noted); comments were lifted from
 * #6f7682 (3.6:1) to pass.
 */
export const SYNTAX = {
  text: '#e8eaed', // 13.7
  comment: '#828995', // 4.7
  keyword: '#c3a6ff', // 8.1
  string: '#9fe0a8', // 10.8
  constant: '#f0a958', // 8.3 — numbers, booleans, null, regexps
  func: '#8ec5ff', // 9.1
  type: '#7ec8d0', // 8.7
  property: '#d4d6dc', // 11.4
  punctuation: '#a2a8b2', // 6.9
  tag: '#ff8a8a', // 7.3
  attribute: '#f0a958', // 8.3
  invalid: '#ff5252', // 5.2
} as const;

export const arcHighlight = HighlightStyle.define([
  {
    tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword, t.definitionKeyword, t.self],
    color: SYNTAX.keyword,
  },

  { tag: [t.string, t.special(t.string), t.attributeValue], color: SYNTAX.string },
  {
    tag: [t.number, t.bool, t.null, t.atom, t.regexp, t.escape, t.constant(t.variableName)],
    color: SYNTAX.constant,
  },

  { tag: [t.comment, t.lineComment, t.blockComment], color: SYNTAX.comment, fontStyle: 'italic' },

  {
    tag: [t.variableName, t.standard(t.variableName), t.definition(t.variableName), t.local(t.variableName)],
    color: SYNTAX.text,
  },
  { tag: [t.propertyName, t.definition(t.propertyName)], color: SYNTAX.property },
  {
    tag: [
      t.function(t.variableName),
      t.function(t.propertyName),
      t.definition(t.function(t.variableName)),
      t.macroName,
    ],
    color: SYNTAX.func,
  },
  {
    tag: [t.className, t.definition(t.className), t.typeName, t.definition(t.typeName), t.namespace],
    color: SYNTAX.type,
  },

  { tag: t.tagName, color: SYNTAX.tag },
  { tag: t.attributeName, color: SYNTAX.attribute },

  {
    tag: [t.operator, t.punctuation, t.separator, t.bracket, t.brace, t.paren, t.squareBracket, t.angleBracket],
    color: SYNTAX.punctuation,
  },

  // Markdown source
  { tag: t.heading, color: SYNTAX.func, fontWeight: '600' },
  { tag: [t.link, t.url], color: SYNTAX.func, textDecoration: 'underline' },
  { tag: t.emphasis, fontStyle: 'italic', color: SYNTAX.text },
  { tag: t.strong, fontWeight: '600', color: SYNTAX.text },
  { tag: t.monospace, color: SYNTAX.constant, fontFamily: 'inherit' },

  { tag: t.invalid, color: SYNTAX.invalid, textDecoration: 'underline' },
]);

/** Editor chrome in the UI's own tokens (src/index.css): accent for the caret
 *  and selection, bg-panel for anything that floats. Spread into each
 *  editor's `EditorView.theme`. */
export const editorChromeTheme = {
  '.cm-gutters': {
    backgroundColor: 'transparent',
    color: 'var(--fg-subtle)',
    border: 'none',
  },
  '.cm-activeLine': { backgroundColor: 'var(--surface-1)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--surface-1)', color: 'var(--fg-muted)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'rgb(var(--accent))', borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection':
    { backgroundColor: 'rgb(var(--accent) / 0.28)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
    backgroundColor: 'rgb(var(--accent) / 0.16)',
    outline: '1px solid rgb(var(--accent) / 0.45)',
  },
  '.cm-nonmatchingBracket, &.cm-focused .cm-nonmatchingBracket': { color: SYNTAX.invalid },
  '.cm-searchMatch': {
    backgroundColor: 'rgb(var(--accent) / 0.14)',
    outline: '1px solid rgb(var(--accent) / 0.35)',
  },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'rgb(var(--accent) / 0.34)' },
  '.cm-selectionMatch': { backgroundColor: 'rgb(var(--accent) / 0.10)' },
  '.cm-placeholder': { color: 'var(--fg-subtle)' },
  '.cm-tooltip': {
    backgroundColor: 'rgb(var(--bg-panel))',
    border: '1px solid var(--border-strong)',
    borderRadius: '8px',
    color: 'rgb(var(--fg-base))',
  },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--accent-soft)',
    color: 'rgb(var(--fg-base))',
  },
  '.cm-panels': { backgroundColor: 'rgb(var(--bg-panel))', color: 'rgb(var(--fg-base))' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border-strong)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--border-strong)' },
  '.cm-panel input, .cm-panel button': { color: 'rgb(var(--fg-base))' },
} as const;

/** Old name, still imported by the chat's code blocks. */
export const catppuccinHighlight = arcHighlight;
