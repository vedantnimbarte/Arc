import { describe, expect, it } from 'vitest';

// These colour tokens are full rgba() strings (see tailwind.config.ts), so
// Tailwind can't apply an opacity modifier to them: `border-border-hairline/60`
// generates nothing, and the border falls back to the default light grey —
// a stray near-white line on the dark UI. Use the token as it is, or pick a
// lighter/darker token (edge-1/edge-2, surface-1..3) instead.
const RAW_TOKENS =
  'border-(?:subtle|strong|hairline)|fg-(?:muted|subtle)|bg-subtle|accent-soft|accent-glow|surface-[123]|edge-[12]|scrim-[12]';
const BROKEN = new RegExp(
  `(?:^|[\\s"'\`:])(?:border|ring|bg|text|divide|placeholder|outline|from|to|via)-(?:${RAW_TOKENS})/\\d+`,
  'g',
);

const sources = import.meta.glob('../../**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

describe('colour tokens', () => {
  it('never put an opacity modifier on an rgba token', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(100);
    // The pattern itself must still match the broken form.
    expect(' border-border-hairline/60'.match(BROKEN)).not.toBeNull();
    const hits = Object.entries(sources)
      .filter(([path]) => !path.includes('__tests__'))
      .flatMap(([path, text]) => (text.match(BROKEN) ?? []).map((m) => `${path}: ${m.trim()}`));
    expect(hits).toEqual([]);
  });
});
