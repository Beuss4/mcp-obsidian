import { spawn } from 'child_process';
import { homedir } from 'os';
import path from 'path';
import fs from 'fs';
import { Errors } from './errors.js';

// The semantic index lives with the knowledge-management skill, not in this repo: it is shared
// by the CLI (`wiki_manager.py ask`) and by this MCP server, and there must be exactly one of it.
const SKILL_DIR = path.join(homedir(), '.claude', 'skills', 'knowledge-management');
const VENV_PYTHON = path.join(SKILL_DIR, '.venv', 'bin', 'python');
const SCRIPT = path.join(SKILL_DIR, 'wiki_semantic.py');

// Generous: covers the one-off case where the index is cold and has to be built from scratch
// (~60s for ~400 pages). A warm query returns in about two seconds.
const TIMEOUT_MS = 180000;

export async function askVault(question, { project, limit = 8, excerpts = 1, vaultPath } = {}) {
  if (!question || !question.trim()) {
    throw Errors.invalidParams('question must be a non-empty string');
  }
  for (const p of [VENV_PYTHON, SCRIPT]) {
    if (!fs.existsSync(p)) {
      throw Errors.internalError(
        `semantic search not installed: ${p} missing. Set it up with:\n` +
        `  uv venv ${SKILL_DIR}/.venv && uv pip install --python ${VENV_PYTHON} fastembed\n` +
        `  ${VENV_PYTHON} ${SCRIPT} index`
      );
    }
  }

  const argv = ['ask', question, '--json', '-k', String(limit), '--hits', String(excerpts)];
  if (project) argv.push('--project', project);

  const env = { ...process.env };
  if (vaultPath) env.WIKI_VAULT = vaultPath;

  // Actionable warnings from the indexer reach the caller; progress chatter does not.
  //
  // Until 2026-08-14 stderr was collected and then discarded on success (see below), which
  // made every warning the indexer could raise invisible to the only audience that could act
  // on it. A live example: a project `.mcp.json` pointed the vault at one project's own
  // `.agent/wiki`, so the corpus held ZERO project pages — the search returned one unrelated
  // result and looked like a successful answer for three and a half weeks.
  //
  // The filter is deliberate, not laziness. stderr also carries ordinary progress
  // ("ℹ️ wiki changed since last index — refreshing", "⏳ another session is indexing",
  // per-batch embedding counts), and a healthy call is NOT silent on this channel. Surfacing
  // all of it would attach a note to every successful search, which gets muted within a day —
  // and a muted warning looks like a working one, leaving us worse off than the discarded
  // channel. So: only lines whose first non-space character is ⚠️. Verified in
  // wiki_semantic.py that ⚠️-on-stderr is used exclusively for conditions needing a human.
  const WARN = '⚠️';
  const pickWarnings = (text) =>
    text.split('\n').map(l => l.trim()).filter(l => l.startsWith(WARN));

  let warnings = [];
  const stdout = await new Promise((resolve, reject) => {
    const child = spawn(VENV_PYTHON, [SCRIPT, ...argv], { env });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(Errors.internalError(`ask-vault timed out after ${TIMEOUT_MS / 1000}s`));
    }, TIMEOUT_MS);

    child.stdout.on('data', d => { out += d; });
    // stderr carries progress ("refreshing index…") and model warnings — informational only,
    // and deliberately not merged into stdout, which must stay parseable JSON.
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => { clearTimeout(timer); reject(Errors.internalError(e.message)); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(Errors.internalError(`ask-vault failed (exit ${code}): ${err.trim().slice(-800)}`));
        return;
      }
      warnings = pickWarnings(err);
      resolve(out);
    });
  });

  let results;
  try {
    results = JSON.parse(stdout);
  } catch {
    throw Errors.internalError(`ask-vault returned unparseable output: ${stdout.slice(0, 400)}`);
  }
  // `notes` is omitted entirely on a healthy call — an always-present field would be read as
  // decoration and stop being read at all.
  return warnings.length
    ? { question, count: results.length, results, notes: warnings }
    : { question, count: results.length, results };
}
