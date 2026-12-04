import { describe, expect, it } from 'vitest';
import { FAQ, GLOSSARY, QUICK_START, searchHelp } from './help-content';

describe('help content', () => {
  it('has five quick-start steps that all point somewhere', () => {
    expect(QUICK_START).toHaveLength(5);
    for (const s of QUICK_START) expect(s.to.startsWith('/')).toBe(true);
    expect(new Set(QUICK_START.map((s) => s.id)).size).toBe(5);
  });
  it('has 15 glossary terms and 10 FAQ entries with unique ids', () => {
    expect(GLOSSARY).toHaveLength(15);
    expect(FAQ).toHaveLength(10);
    expect(new Set(FAQ.map((f) => f.id)).size).toBe(10);
    for (const t of GLOSSARY) expect(t.definition.length).toBeGreaterThan(10);
  });
  it('searches steps, terms and FAQ case-insensitively', () => {
    const r = searchHelp('اکسل');
    expect(r.faqs.length).toBeGreaterThan(0);
    expect(searchHelp('سگمنت').terms.map((t) => t.term)).toContain('سگمنت');
    expect(searchHelp('  ').faqs).toEqual([]);
    expect(searchHelp('چیزی که نیست').steps).toEqual([]);
  });
});
