import path from 'node:path';
import { aiderSettings } from './yaml.js';
import { continueModel, jsonField } from './jsonc.js';
import { envField, tomlField } from './toml-env.js';
import { ConfigText, requireSwitch, type CliChange, type CliId } from './surgical-config.js';

export const paths: Record<CliId, string[]> = {
  continue: ['.continue/config.json'],
  aider: ['.aider.conf.yml'],
  codex: ['.codex/config.toml', '.codex/porta-models.json'],
  claude: ['.claude/settings.json'],
  gemini: ['.gemini/settings.json', '.gemini/.env'],
  opencode: ['.config/opencode/opencode.jsonc', '.config/opencode/opencode.json'],
};
const codexTable = ['model_providers', 'porta'];
const levels = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
export function validateChange(change: CliChange) {
  requireSwitch(
    Object.hasOwn(paths, change.client) && ['gateway', 'native'].includes(change.mode),
    'INVALID_CLI_CHANGE',
  );
  if (change.mode === 'native') return;
  requireSwitch(
    typeof change.model === 'string' &&
      /^[\w][\w./:-]{0,239}$/.test(change.model) &&
      !['__proto__', 'constructor', 'prototype'].includes(change.model) &&
      !change.model.startsWith('porta-gw-'),
    'INVALID_CLI_MODEL',
  );
  const supported = change.supportedReasoningLevels;
  requireSwitch(
    !supported ||
      (Array.isArray(supported) && supported.length <= 5 && supported.every((l) => levels.has(l))),
    'INVALID_CLI_EFFORT',
  );
  requireSwitch(
    !change.effort ||
      (levels.has(change.effort) &&
        (!supported || supported.includes(change.effort)) &&
        !['continue', 'aider'].includes(change.client) &&
        !(change.client === 'codex' && change.effort === 'max')),
    'INVALID_CLI_EFFORT',
  );
}
function modelInfo(change: CliChange) {
  const available = (change.supportedReasoningLevels ?? (change.effort ? [change.effort] : [])).filter(
    (l) => l !== 'max',
  );
  return {
    slug: change.model,
    display_name: change.model,
    description: 'Porta local inference gateway',
    base_instructions: '',
    default_reasoning_level: change.effort ?? available[0] ?? null,
    supported_reasoning_levels: available.map((effort) => ({ effort, description: effort })),
    shell_type: 'unified_exec',
    visibility: 'list',
    supported_in_api: true,
    priority: 1,
    support_verbosity: false,
    default_verbosity: null,
    apply_patch_tool_type: 'freeform',
    truncation_policy: { mode: 'tokens', limit: 10000 },
    experimental_supported_tools: [],
    input_modalities: ['text'],
    service_tiers: [],
  };
}
export function renderFile(
  doc: ConfigText,
  relative: string,
  change: CliChange,
  home: string,
  endpoint: string,
  token: string,
) {
  const model = change.model!;
  if (change.client === 'codex') {
    if (relative.endsWith('.json')) {
      jsonField(doc, ['models'], [modelInfo(change)]);
      return;
    }
    for (const [k, v] of Object.entries({
      name: 'Porta',
      base_url: endpoint + '/v1',
      wire_api: 'responses',
      experimental_bearer_token: token,
    }))
      tomlField(doc, codexTable, k, v);
    tomlField(doc, [], 'model_provider', 'porta');
    tomlField(doc, [], 'model', model);
    tomlField(doc, [], 'model_catalog_json', path.join(home, '.codex', 'porta-models.json'));
    tomlField(doc, [], 'model_reasoning_effort', change.effort ?? null);
  } else if (change.client === 'claude') {
    jsonField(doc, ['model'], model);
    for (const [key, value] of Object.entries({
      ANTHROPIC_BASE_URL: endpoint,
      ANTHROPIC_AUTH_TOKEN: token,
      ANTHROPIC_MODEL: model,
      ANTHROPIC_SMALL_FAST_MODEL: model,
      ANTHROPIC_DEFAULT_OPUS_MODEL: model,
      ANTHROPIC_DEFAULT_SONNET_MODEL: model,
      ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
      ANTHROPIC_DEFAULT_FABLE_MODEL: model,
    }))
      jsonField(doc, ['env', key], value);
    jsonField(doc, ['env', 'ANTHROPIC_API_KEY'], null);
    jsonField(doc, ['effortLevel'], change.effort === 'max' ? null : (change.effort ?? null));
    jsonField(doc, ['env', 'CLAUDE_CODE_EFFORT_LEVEL'], change.effort === 'max' ? 'max' : null);
  } else if (change.client === 'gemini') {
    if (relative.endsWith('.env')) {
      envField(doc, 'GOOGLE_GEMINI_BASE_URL', endpoint);
      envField(doc, 'GEMINI_API_KEY', token);
    } else {
      jsonField(doc, ['security', 'auth', 'selectedType'], 'gemini-api-key');
      jsonField(doc, ['model', 'name'], model);
    }
  } else if (change.client === 'continue') {
    continueModel(doc, { model, apiBase: endpoint + '/v1', apiKey: token });
  } else if (change.client === 'aider') {
    aiderSettings(doc, {
      'openai-api-base': endpoint + '/v1',
      'openai-api-key': token,
      model: 'openai/' + model,
    });
  } else {
    const p = ['provider', 'porta'];
    jsonField(doc, [...p, 'npm'], '@ai-sdk/openai-compatible');
    jsonField(doc, [...p, 'name'], 'Porta');
    jsonField(doc, [...p, 'options', 'baseURL'], endpoint + '/v1');
    jsonField(doc, [...p, 'options', 'apiKey'], token);
    jsonField(doc, [...p, 'models', model, 'name'], model);
    if (change.effort) jsonField(doc, [...p, 'models', model, 'options', 'reasoningEffort'], change.effort);
    jsonField(doc, ['model'], 'porta/' + model);
    jsonField(doc, ['small_model'], 'porta/' + model);
  }
}
export function keepCodexProvider(doc: ConfigText, endpoint: string) {
  for (const [k, v] of Object.entries({ name: 'Porta', base_url: endpoint + '/v1', wire_api: 'responses' }))
    tomlField(doc, codexTable, k, v, true);
}
