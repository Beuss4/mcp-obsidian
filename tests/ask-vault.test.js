import { describe, it, expect } from 'vitest';
import { askVault } from '../src/ask-vault.js';
import { toolDefinitions } from '../src/toolDefinitions.js';

describe('ask-vault tool definition', () => {
  const def = toolDefinitions.find(t => t.name === 'ask-vault');

  it('is registered', () => {
    expect(def).toBeDefined();
    expect(def.inputSchema.required).toEqual(['question']);
  });

  it('is listed before search-vault', () => {
    // Ordering is load-bearing: an agent scanning the tool list should meet the semantic
    // search first, since reaching for keyword search by default is the problem this solves.
    const names = toolDefinitions.map(t => t.name);
    expect(names.indexOf('ask-vault')).toBeLessThan(names.indexOf('search-vault'));
  });

  it('tells the agent to ask a question rather than keywords', () => {
    expect(def.description).toMatch(/plain language/i);
    expect(def.inputSchema.properties.question.description).toMatch(/not keywords/i);
  });

  it('accepts an optional project filter and result limits', () => {
    expect(def.inputSchema.properties).toHaveProperty('project');
    expect(def.inputSchema.properties.limit.default).toBe(8);
    expect(def.inputSchema.properties.excerpts.default).toBe(1);
  });
});

describe('askVault argument validation', () => {
  it('rejects an empty question', async () => {
    await expect(askVault('')).rejects.toBeDefined();
  });

  it('rejects a whitespace-only question', async () => {
    await expect(askVault('   ')).rejects.toBeDefined();
  });
});
