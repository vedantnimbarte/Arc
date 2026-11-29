import { describe, expect, it } from 'vitest';
import type { ClaudeChatItem } from '../../../state/claudeCode';
import { agentErrorMessage, groupTools, modelLabel, toolLine } from '../toolRows';

const tool = (name: string, input: unknown, isError = false): ClaudeChatItem => ({
  kind: 'tool',
  id: Math.random().toString(),
  name,
  input,
  isError,
});

describe('toolLine', () => {
  it('reads as a verb and a folder-relative detail', () => {
    expect(toolLine('Bash', { command: 'pnpm test' })).toEqual({ verb: 'Ran', detail: 'pnpm test' });
    expect(toolLine('Edit', { file_path: 'C:\\repo\\src\\a.ts' }, 'C:\\repo')).toEqual({
      verb: 'Edited',
      detail: 'src/a.ts',
    });
    expect(toolLine('echo done', {}).verb).toBe('Echo done');
  });
});

describe('groupTools', () => {
  it('folds runs of the same kind, never failures', () => {
    const chat: ClaudeChatItem[] = [
      { kind: 'user', text: 'go' },
      tool('Read', { file_path: '/r/a' }),
      tool('Read', { file_path: '/r/b' }),
      tool('Read', { file_path: '/r/c' }),
      tool('Edit', { file_path: '/r/a', old_string: 'x', new_string: 'y\nz' }),
      tool('Write', { file_path: '/r/d', content: 'q' }),
      tool('Bash', { command: 'false' }, true),
      tool('Bash', { command: 'ls' }),
    ];
    const out = groupTools(chat);
    expect(out.map((e) => (e.kind === 'group' ? e.label : e.item.kind))).toEqual([
      'user',
      'Read 3 files',
      'Edited 2 files',
      'tool',
      'tool',
    ]);
    const edits = out[2]!;
    expect(edits.kind === 'group' && [edits.add, edits.del, edits.key]).toEqual([3, 1, 4]);
  });
});

describe('modelLabel', () => {
  it('names Claude ids the way people say them', () => {
    expect(modelLabel('claude-opus-5-5')).toBe('Opus 5.5');
    expect(modelLabel('claude-sonnet-4-5-20250929')).toBe('Sonnet 4.5');
    expect(modelLabel('claude-opus-4[1m]')).toBe('Opus 4 (1M context)');
    expect(modelLabel('gpt-5')).toBe('gpt-5');
  });
});

describe('agentErrorMessage', () => {
  it('rewords limits and sign-in only', () => {
    expect(agentErrorMessage('API Error: 429 rate_limit_error')).toMatch(/busy or out of usage/);
    expect(agentErrorMessage('Invalid API key · Please run /login')).toMatch(/signed in/);
    expect(agentErrorMessage('ENOENT reading login.ts')).toBeUndefined();
  });
});
