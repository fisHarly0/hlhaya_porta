// Provider endpoints and plan defaults follow the licensed Magpie snapshot named in THIRD_PARTY_NOTICES.
import {
  assertPreset,
  type PresetEndpoints,
  type PresetRegion,
  type ProviderPreset,
  type PresetKind,
  type ResolvedPreset,
} from './preset-types.js';

type Definition = {
  id: string;
  name: string;
  endpoints: PresetEndpoints;
  noList?: boolean;
  models?: string[];
};
const ep = (chat?: string, anthropic?: string, responses?: string): PresetEndpoints => ({
  ...(chat && { chat }),
  ...(anthropic && { anthropic }),
  ...(responses && { responses }),
});
function region(
  id: string,
  name: string,
  endpoints: PresetEndpoints,
  models?: string[],
  noList = false,
): Definition {
  return { id, name, endpoints, models, noList };
}
function vendor(
  id: string,
  name: string,
  endpoints: PresetEndpoints,
  catalog = id,
  kind: PresetKind = 'vendor',
  regions: Definition[] = [region('default', 'Default', endpoints)],
  headerHints: string[] = [],
  regionLabel: 'Region' | 'Plan' = 'Region',
): ProviderPreset {
  return {
    id,
    name,
    kind,
    noKey: kind === 'local',
    regionLabel,
    defaultRegionId: regions[0].id,
    headerHints,
    regions: regions.map((r) => {
      const urls = r.endpoints;
      const listUrl =
        urls.gemini && id === 'google'
          ? urls.gemini + '/models'
          : urls.chat
            ? urls.chat + '/models'
            : urls.responses
              ? urls.responses + '/models'
              : urls.anthropic + '/v1/models';
      return {
        id: r.id,
        name: r.name,
        ...urls,
        listUrl,
        noList: r.noList ?? false,
        models: r.models ?? [],
        catalog: catalog
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      };
    }),
  };
}
function plans(
  id: string,
  name: string,
  catalog: string,
  rows: Definition[],
  label: 'Region' | 'Plan' = 'Plan',
) {
  return vendor(id, name, rows[0].endpoints, catalog, 'vendor', rows, [], label);
}
const same = (base: string, a?: string) => ep(base, a, base);
const glm = (id: string, name: string, host: string) =>
  plans(id, name, 'zhipuai', [
    region('api', 'Pay as you go', ep(host + '/api/paas/v4', host + '/api/anthropic')),
    region('coding', 'Coding Plan', ep(host + '/api/coding/paas/v4', host + '/api/anthropic')),
  ]);
const step = (id: string, name: string, host: string, catalog: string) =>
  plans(id, name, catalog, [
    region('plan', 'Step Plan', ep(host + '/step_plan/v1', host + '/step_plan')),
    region('api', 'Pay as you go', ep(host + '/v1', host)),
  ]);
const xiaomi = (id: string, name: string, host: string) =>
  region(id, name, same(host + '/v1', host + '/anthropic'));
const baiduModels =
  'qianfan-code-latest deepseek-v4.1-flash deepseek-v4-pro deepseek-v4-pro-0813 deepseek-v4-flash deepseek-v4-flash-0731 deepseek-v3.2 glm-5.3 glm-5.3-flash glm-5.2 glm-5.1 glm-5'.split(
    ' ',
  );
const tencentModels =
  'tc-code-latest glm-5.3 glm-5.3-flash glm-5.2 glm-5.1 glm-5 kimi-k3 kimi-k2.7-code deepseek-v4-pro-202606 deepseek-v4-flash-202605 minimax-m3 minimax-m2.7 hy4-preview hy3'.split(
    ' ',
  );
const huaweiModels = 'glm-5.3 glm-5.1 kimi-k2.6 deepseek-v4.1-flash deepseek-v4-flash'.split(' ');
const arkModels =
  'ark-code-latest doubao-seed-evolving doubao-seed-2.1-pro doubao-seed-2.1-lite doubao-seed-2.0-mini minimax-m3 glm-5.3 glm-5.3-flash deepseek-v4.1-flash deepseek-v4-flash deepseek-v4-pro kimi-k2.7-code kimi-k2.8-preview kimi-k3'.split(
    ' ',
  );
const bedrockModels =
  'global.anthropic.claude-opus-5-5 global.anthropic.claude-sonnet-5-5 global.anthropic.claude-sonnet-5 global.anthropic.claude-opus-5 global.anthropic.claude-fable-5-1 global.anthropic.claude-opus-4-8 global.anthropic.claude-opus-4-7 global.anthropic.claude-haiku-4-5-20251001-v1:0 global.openai.gpt-6-astra global.openai.gpt-6-sol global.openai.gpt-6-luna openai.gpt-oss-120b-1:0 openai.gpt-oss-20b-1:0 qwen.qwen3-coder-480b-a35b-v1:0 deepseek.v3.2 moonshotai.kimi-k2.5 zai.glm-5 minimax.minimax-m2.5'.split(
    ' ',
  );
const baidu = 'https://qianfan.baidubce.com',
  maas = 'https://api.modelarts-maas.com',
  ark = 'https://ark.cn-beijing.volces.com/api';
const relay = (id: string, name: string, endpoints: PresetEndpoints, catalog = id, hints: string[] = []) =>
  vendor(id, name, endpoints, catalog, 'relay', undefined, hints);
const table: ProviderPreset[] = [
  vendor(
    'anthropic',
    'Anthropic',
    ep(undefined, 'https://api.anthropic.com'),
    'anthropic',
    'vendor',
    undefined,
    ['anthropic-workspace-id'],
  ),
  vendor('openai', 'OpenAI', same('https://api.openai.com/v1')),
  vendor('google', 'Google Gemini', {
    chat: 'https://generativelanguage.googleapis.com/v1beta/openai',
    gemini: 'https://generativelanguage.googleapis.com/v1beta',
  }),
  vendor('xai', 'xAI', same('https://api.x.ai/v1', 'https://api.x.ai')),
  vendor('deepseek', 'DeepSeek', same('https://api.deepseek.com/v1', 'https://api.deepseek.com/anthropic')),
  vendor('mistral', 'Mistral', ep('https://api.mistral.ai/v1')),
  vendor('groq', 'Groq', same('https://api.groq.com/openai/v1')),
  plans(
    'bedrock',
    'Amazon Bedrock',
    'amazon-bedrock',
    'us-east-1 us-east-2 us-west-2 eu-central-1 eu-west-1 eu-west-3 ap-northeast-1 ap-southeast-1 ap-southeast-2 ap-south-1'
      .split(' ')
      .map((id) => {
        const base = 'https://bedrock-runtime.' + id + '.amazonaws.com';
        return region(id, id, same(base + '/openai/v1', base + '/anthropic'), bedrockModels, true);
      }),
    'Region',
  ),
  relay(
    'openrouter',
    'OpenRouter',
    ep('https://openrouter.ai/api/v1', 'https://openrouter.ai/api'),
    'openrouter',
    ['HTTP-Referer', 'X-OpenRouter-Title'],
  ),
  relay('together', 'Together AI', ep('https://api.together.xyz/v1'), 'togetherai'),
  relay('fireworks', 'Fireworks', ep('https://api.fireworks.ai/inference/v1'), 'fireworks-ai'),
  relay('nvidia', 'NVIDIA NIM', ep('https://integrate.api.nvidia.com/v1')),
  vendor(
    'moonshot',
    'Kimi',
    ep('https://api.moonshot.ai/v1', 'https://api.moonshot.ai/anthropic'),
    'moonshotai',
  ),
  vendor(
    'moonshot-cn',
    'Kimi (China)',
    ep('https://api.moonshot.cn/v1', 'https://api.moonshot.cn/anthropic'),
    'moonshotai',
  ),
  vendor(
    'kimi-code',
    'Kimi Code',
    ep('https://api.kimi.ai/coding/v1', 'https://api.kimi.ai/coding'),
    'kimi-code-plan-global',
  ),
  vendor(
    'kimi-code-cn',
    'Kimi Code (China)',
    ep('https://api.kimi.com/coding/v1', 'https://api.kimi.com/coding'),
    'kimi-code-plan-cn',
  ),
  glm('zhipu', 'Zhipu GLM', 'https://open.bigmodel.cn'),
  glm('zai', 'Z.ai', 'https://api.z.ai'),
  vendor('minimax', 'MiniMax', ep('https://api.minimax.io/v1', 'https://api.minimax.io/anthropic')),
  vendor(
    'minimax-cn',
    'MiniMax (China)',
    ep('https://api.minimaxi.com/v1', 'https://api.minimaxi.com/anthropic'),
    'minimax',
  ),
  step('stepfun', 'StepFun', 'https://api.stepfun.ai', 'stepfun-ai-step-plan,stepfun-ai'),
  step('stepfun-cn', 'StepFun (China)', 'https://api.stepfun.com', 'stepfun-step-plan,stepfun'),
  plans('xiaomi', 'Xiaomi MiMo', 'xiaomi-token-plan-cn,xiaomi', [
    xiaomi('plan-cn', 'Plan · China', 'https://token-plan-cn.xiaomimimo.com'),
    xiaomi('plan-sgp', 'Plan · Singapore', 'https://token-plan-sgp.xiaomimimo.com'),
    xiaomi('plan-ams', 'Plan · Europe', 'https://token-plan-ams.xiaomimimo.com'),
    xiaomi('api', 'Pay as you go', 'https://api.xiaomimimo.com'),
  ]),
  plans('baidu-qianfan', 'Baidu Qianfan', 'baidu-qianfan', [
    region(
      'personal',
      'Token Plan Personal',
      same(baidu + '/v2/tokenplan/personal', baidu + '/anthropic/tokenplan/personal'),
      baiduModels,
      true,
    ),
    region(
      'team',
      'Token Plan Enterprise',
      same(baidu + '/v2/tokenplan/team', baidu + '/anthropic/tokenplan/team'),
      baiduModels,
      true,
    ),
    region('api', 'Pay as you go', same(baidu + '/v2', baidu + '/anthropic')),
  ]),
  plans('tencent-token-plan', 'Tencent Cloud Token Plan', 'tencent-token-plan', [
    region(
      'plan',
      'Token Plan',
      ep('https://api.lkeap.cloud.tencent.com/plan/v3', 'https://api.lkeap.cloud.tencent.com/plan/anthropic'),
      tencentModels,
    ),
  ]),
  plans('huaweicloud', 'Huawei Cloud MaaS', 'huaweicloud', [
    region('plan', 'Token Plan', ep(maas + '/plan/v2', maas + '/plan/anthropic'), huaweiModels),
    region('api', 'Pay as you go', ep(maas + '/openai/v1', maas + '/anthropic')),
  ]),
  plans('volcengine', 'Volcengine Ark', 'volcengine', [
    region('coding', 'Coding Plan', same(ark + '/coding/v3', ark + '/coding'), arkModels),
    region('agent', 'Agent Plan', same(ark + '/plan/v3', ark + '/plan'), arkModels),
    region('api', 'Pay as you go', same(ark + '/v3')),
  ]),
  vendor(
    'qwen',
    'Qwen',
    ep(
      'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
      'https://dashscope-intl.aliyuncs.com/apps/anthropic',
    ),
    'alibaba',
  ),
  vendor(
    'qwen-cn',
    'Qwen (China)',
    ep('https://dashscope.aliyuncs.com/compatible-mode/v1', 'https://dashscope.aliyuncs.com/apps/anthropic'),
    'alibaba',
  ),
  relay('siliconflow', 'SiliconFlow', ep('https://api.siliconflow.cn/v1')),
  relay('modelscope', 'ModelScope', same('https://api-inference.modelscope.cn/v1')),
  relay('aihubmix', 'AiHubMix', ep('https://aihubmix.com/v1', 'https://aihubmix.com')),
  relay('302ai', '302.AI', ep('https://api.302.ai/v1', 'https://api.302.ai')),
  vendor('ollama', 'Ollama', ep('http://localhost:11434/v1', 'http://localhost:11434'), 'ollama', 'local'),
  vendor('lmstudio', 'LM Studio', ep('http://localhost:1234/v1'), 'lmstudio', 'local'),
  vendor(
    'magpie-local',
    'Magpie (local)',
    { ...same('http://127.0.0.1:3425/v1', 'http://127.0.0.1:3425'), gemini: 'http://127.0.0.1:3425/v1beta' },
    '',
    'local',
  ),
];
for (const [globalId, chinaId] of [
  ['moonshot', 'moonshot-cn'],
  ['kimi-code', 'kimi-code-cn'],
  ['minimax', 'minimax-cn'],
  ['qwen', 'qwen-cn'],
]) {
  const global = table.find((p) => p.id === globalId)!,
    china = table.find((p) => p.id === chinaId)!;
  const regions = [
    { ...global.regions[0], id: 'global', name: 'Global' },
    { ...china.regions[0], id: 'china', name: 'China' },
  ];
  global.regions = regions;
  china.regions = regions;
  global.defaultRegionId = 'global';
  china.defaultRegionId = 'china';
}
export function providerPresets(): ProviderPreset[] {
  return structuredClone(table);
}
export function resolvePreset(presetId: string, regionId?: string): ResolvedPreset {
  const p = table.find((value) => value.id === presetId);
  assertPreset(p, 'UNKNOWN_PRESET');
  const r = p.regions.find((value) => value.id === (regionId ?? p.defaultRegionId));
  assertPreset(r, 'UNKNOWN_PRESET_REGION');
  return {
    ...structuredClone(r),
    id: p.id,
    name: p.name,
    regionId: r.id,
    regionName: r.name,
    kind: p.kind,
    noKey: p.noKey,
    headerHints: [...p.headerHints],
  };
}
