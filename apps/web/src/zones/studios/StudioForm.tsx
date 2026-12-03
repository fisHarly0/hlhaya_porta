import { useState } from 'react';
import type { StudioAsset, StudioChannel, StudioRef, StudioRequest } from '@hlhaya-porta/contracts';
import { Button } from '../../ui';
export interface RecipeDraft {
  channelId: string;
  model: string;
  template: string;
  prompt: string;
  negative: string;
  seed: string;
  params: string;
  doc: string;
  start: string;
  end: string;
  first: string;
  last: string;
  reference: string;
  mask: string;
  from?: string;
  originalRefs?: StudioRef[];
}
export function initialDraft(channels: StudioChannel[], firstFrameId = '', prompt = ''): RecipeDraft {
  const firstChannel = channels[0];
  return {
    channelId: firstChannel?.channelId ?? '',
    model: firstChannel?.models[0] ?? '',
    template: firstChannel?.workflowTemplateIds[0] ?? '',
    prompt,
    negative: '',
    seed: '',
    params: '',
    doc: '',
    start: '',
    end: '',
    first: firstFrameId,
    last: '',
    reference: '',
    mask: '',
  };
}
export function originalDraft(job: StudioRequest, from: string, channels: StudioChannel[]): RecipeDraft {
  const ref = (role: string) => job.references.find((r) => r.role === role)?.assetId ?? '';
  return {
    ...initialDraft(channels),
    channelId: job.channelId,
    model: job.model,
    template: job.workflowTemplateId ?? '',
    prompt: job.prompt,
    negative: job.negativePrompt ?? '',
    seed: job.seed?.toString() ?? '',
    params: job.params ? JSON.stringify(job.params) : '',
    doc: job.document?.relativePath ?? '',
    start: job.document?.startLine?.toString() ?? '',
    end: job.document?.endLine?.toString() ?? '',
    first: ref('first_frame'),
    last: ref('last_frame'),
    reference: ref('style_ref') || ref('subject_ref'),
    mask: ref('mask'),
    from,
    originalRefs: job.references,
  };
}
export function buildRequest(
  d: RecipeDraft,
  sessionId: string,
  kind: StudioRequest['kind'],
  assets: StudioAsset[],
  channels: StudioChannel[],
): StudioRequest {
  const ch = channels.find((c) => c.channelId === d.channelId && c.models.includes(d.model));
  if (!ch) throw Error('请选择当前宿主登记的渠道与模型');
  if (!d.prompt.trim()) throw Error('请填写生成提示词');
  const ref = (id: string, role: StudioRef['role']): StudioRef[] => {
    if (!id) return [];
    const a = assets.find((x) => x.id === id && x.kind === 'image');
    if (!a) throw Error('参考图已不属于当前资产列表');
    return [{ assetId: id, role, expectedSha256: a.sha256 }];
  };
  const num = (s: string) => {
    if (!s.trim()) return;
    const n = Number(s);
    if (!Number.isSafeInteger(n) || n < 0) throw Error('Seed 与行号须为非负整数');
    return n;
  };
  const startLine = num(d.start),
    endLine = num(d.end);
  if (
    (startLine !== undefined || endLine !== undefined) &&
    (!d.doc.trim() || !startLine || !endLine || startLine > endLine)
  )
    throw Error('选区需填写相对路径与成对的起止行');
  const params = d.params.trim() ? JSON.parse(d.params) : undefined;
  if (
    params !== undefined &&
    (!params ||
      typeof params !== 'object' ||
      Array.isArray(params) ||
      Object.values(params).some((v) => !['boolean', 'number', 'string'].includes(typeof v)))
  )
    throw Error('渠道参数应为由数字、文字、开关组成的 JSON 对象');
  return {
    requestId: crypto.randomUUID(),
    sessionId,
    kind,
    channelId: ch.channelId,
    model: d.model,
    prompt: d.prompt.trim(),
    negativePrompt: d.negative.trim() || undefined,
    seed: num(d.seed),
    workflowTemplateId: d.template || undefined,
    params,
    document: d.doc.trim() ? { relativePath: d.doc.trim(), startLine, endLine } : undefined,
    fromAssetId: d.from,
    references:
      d.originalRefs ??
      (kind === 'video'
        ? [...ref(d.first, 'first_frame'), ...ref(d.last, 'last_frame')]
        : [...ref(d.reference, 'style_ref'), ...ref(d.mask, 'mask')]),
  };
}
interface Props {
  draft: RecipeDraft;
  channels: StudioChannel[];
  kind: StudioRequest['kind'];
  assets: StudioAsset[];
  disabled: boolean;
  set(d: RecipeDraft): void;
  preview(): void;
  importFile(path: string): Promise<void>;
}
export function StudioForm({ draft: d, channels, kind, assets, disabled, set, preview, importFile }: Props) {
  const [file, setFile] = useState('');
  const [importing, setImporting] = useState(false);
  const [advanced, setAdvanced] = useState<{ source?: string; open: boolean }>();
  const ch = channels.find((c) => c.channelId === d.channelId);
  const change = (attrs: Partial<RecipeDraft>) => set({ ...d, ...attrs });
  const hasAdvValue = Boolean(
    d.doc || d.start || d.end || d.negative || d.seed || d.params || d.mask || d.last,
  );
  // A recalled recipe can reveal its saved parameters. Editing fields must not override the user's toggle.
  const showAdv = advanced && advanced.source === d.from ? advanced.open : !!d.from && hasAdvValue;
  const advancedId = 'studio-advanced-' + kind;

  const field = (name: keyof RecipeDraft, label: string, type = 'text') => (
    <label className="studio-field">
      <span>{label}</span>
      <input
        type={type}
        aria-label={label}
        className="ui-input"
        value={String(d[name] ?? '')}
        onChange={(e) => change({ [name]: e.target.value })}
      />
    </label>
  );
  const mediaSelect = (name: 'first' | 'last' | 'reference' | 'mask', label: string) => (
    <label className="studio-field">
      <span>{label}</span>
      <select
        aria-label={label}
        className="ui-select"
        value={d[name]}
        onChange={(e) => change({ [name]: e.target.value, originalRefs: undefined })}
      >
        <option value="">未选择</option>
        {assets
          .filter((a) => a.kind === 'image')
          .map((a) => (
            <option key={a.id} value={a.id}>
              {a.id} · {a.sha256.slice(0, 12)}
            </option>
          ))}
      </select>
    </label>
  );
  return (
    <div className="studio-form-pane">
      <div className="studio-form-head">
        <h3>{kind === 'image' ? '图像创作配方' : '视频创作配方'}</h3>
        <Button size="sm" variant="quiet" aria-expanded={showAdv} aria-controls={advancedId}
          onClick={() => setAdvanced({ source: d.from, open: !showAdv })}>
          {showAdv ? '收起高级项' : '高级参数'}
        </Button>
      </div>
      <fieldset className="studio-fields" disabled={disabled}>
        <div className="studio-grid-2">
          <label className="studio-field">
            <span>媒体渠道</span>
            <select
              className="ui-select"
              aria-label="媒体渠道"
              value={d.channelId}
              onChange={(e) => {
                const c = channels.find((x) => x.channelId === e.target.value);
                change({
                  channelId: e.target.value,
                  model: c?.models[0] ?? '',
                  template: c?.workflowTemplateIds[0] ?? '',
                  negative: '',
                  seed: '',
                  params: '',
                  reference: '',
                  mask: '',
                  originalRefs: undefined,
                });
              }}
            >
              {channels.map((c) => (
                <option value={c.channelId} key={c.channelId}>
                  {c.name} · {c.driver}
                </option>
              ))}
            </select>
          </label>
          <label className="studio-field">
            <span>生成模型</span>
            <select
              className="ui-select"
              aria-label="生成模型"
              value={d.model}
              onChange={(e) => change({ model: e.target.value })}
            >
              {ch?.models.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
        </div>

        {!!ch?.workflowTemplateIds.length && (
          <label className="studio-field">
            <span>工作流模板</span>
            <select
              className="ui-select"
              aria-label="工作流模板"
              value={d.template}
              onChange={(e) => change({ template: e.target.value })}
            >
              {ch.workflowTemplateIds.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
        )}

        <label className="studio-field">
          <span>生成提示词</span>
          <textarea
            className="ui-textarea"
            rows={4}
            placeholder={kind === 'image' ? '描述画面构图、光线与细节…' : '描述镜头运动、主体动作与氛围…'}
            aria-label="生成提示词"
            value={d.prompt}
            maxLength={16000}
            onChange={(e) => change({ prompt: e.target.value })}
          />
        </label>

        {kind === 'video'
          ? mediaSelect('first', '首帧')
          : ch?.driver !== 'comfyui-local' && mediaSelect('reference', '参考图')}

        <div id={advancedId} className="studio-adv-box" hidden={!showAdv}>
          {kind === 'video'
            ? mediaSelect('last', '尾帧')
            : ch?.driver !== 'comfyui-local' && mediaSelect('mask', '蒙版')}

          {ch?.driver !== 'openai-images' && (
            <div className="studio-grid-2">
              {field('negative', '反向提示词')}
              {field('seed', '配方 Seed', 'number')}
            </div>
          )}

          <label className="studio-field">
            <span>渠道参数 JSON</span>
            <textarea
              rows={2}
              className="ui-textarea mono"
              aria-label="渠道参数 JSON"
              placeholder={
                kind === 'video'
                  ? '{"durationSec":5}'
                  : ch?.driver === 'comfyui-local'
                    ? '{"steps":20}'
                    : '{"size":"1024x1024"}'
              }
              value={d.params}
              onChange={(e) => change({ params: e.target.value })}
            />
          </label>

          {field('doc', '文稿相对路径')}
          <div className="studio-grid-2">
            {field('start', '起始行', 'number')}
            {field('end', '结束行', 'number')}
          </div>
        </div>

        <Button variant="primary" disabled={!ch || !d.prompt.trim()} onClick={preview}>
          预览外发内容
        </Button>
      </fieldset>

      <form
        className="studio-import-bar"
        onSubmit={async (e) => {
          e.preventDefault();
          if (importing) return;
          setImporting(true);
          try {
            await importFile(file.trim());
            setFile('');
          } catch {
          } finally {
            setImporting(false);
          }
        }}
      >
        <input
          className="ui-input studio-import-input"
          placeholder="工作区参考图相对路径（如 ref.png）…"
          aria-label="导入文件相对路径"
          value={file}
          onChange={(e) => setFile(e.target.value)}
        />
        <Button type="submit" size="sm" disabled={disabled || importing || !file.trim()}>
          导入参考图
        </Button>
      </form>
    </div>
  );
}
