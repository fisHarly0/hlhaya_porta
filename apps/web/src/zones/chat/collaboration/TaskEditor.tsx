import { useState } from 'react';
import type { NativeCatalog, NativeTaskSpec } from '@hlhaya-porta/contracts';
import { Button } from '../../../ui';
import { initialSpec } from './task-form';
import { StepEditor } from './StepEditor';
interface Props {
  catalog: NativeCatalog;
  sessionId: string;
  existing?: NativeTaskSpec;
  busy: boolean;
  onSubmit(s: NativeTaskSpec): void;
  cancel(): void;
}
export function TaskEditor({ catalog, sessionId, existing, busy, onSubmit, cancel }: Props) {
  const [spec, setSpec] = useState<NativeTaskSpec>(() => existing ?? initialSpec(catalog, sessionId));
  const [dirs, setDirs] = useState(spec.writableDirs.join('\n'));
  const [paths, setPaths] = useState(spec.contractPaths.join('\n'));
  const media = !spec.steps.some((s) => s.capability === 'code');
  const template = media && spec.steps.length > 1 ? 'media' : spec.steps[0]?.capability;
  const lines = (value: string) =>
    value
      .split(/\r?\n/)
      .map((v) => v.trim())
      .filter(Boolean);
  const set = (parts: Partial<NativeTaskSpec>) => setSpec((s) => ({ ...s, ...parts }));
  const parsedTime = Date.parse(spec.expiresAt);
  const date = Number.isFinite(parsedTime) ? new Date(parsedTime) : new Date(Date.now() + 3600_000);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  return (
    <form
      className="native-editor"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ ...spec, writableDirs: media ? [] : lines(dirs), contractPaths: media ? [] : lines(paths) });
      }}
    >
      <fieldset disabled={busy}>
        <legend>{existing ? '修订任务策略' : '起草任务策略'}</legend>
        {!existing && (
          <label>
            任务类型
            <select
              aria-label="协作任务类型"
              value={template}
              onChange={(e) => {
                const v = initialSpec(catalog, sessionId, e.target.value);
                setSpec({ ...v, instruction: spec.instruction });
                setDirs(v.writableDirs.join('\n'));
                setPaths(v.contractPaths.join('\n'));
              }}
            >
              <option value="code">代码修改与独立复核</option>
              <option value="media">一张首帧与视频</option>
              <option value="image">单独生成一张图</option>
              <option value="video">从已授权资产生成视频</option>
            </select>
          </label>
        )}
        <label>
          任务说明
          <textarea
            required
            maxLength={8000}
            aria-label="协作任务说明"
            value={spec.instruction}
            onChange={(e) => set({ instruction: e.target.value })}
          />
        </label>
        {!media && (
          <>
            <p>每轮会在当前会话绑定的 Git 工作树提交获准的文件，再运行登记检查。检查失败也会保留该次提交供返工。</p>
            <label>
              可写目录（每行一项）
              <textarea aria-label="协作可写目录" value={dirs} onChange={(e) => setDirs(e.target.value)} />
            </label>
            <label>
              验收契约文件（每行一项）
              <textarea aria-label="协作契约文件" value={paths} onChange={(e) => setPaths(e.target.value)} />
            </label>
            <fieldset>
              <legend>授权独立进程运行的登记检查</legend>
              {catalog.checks.length === 0 && <p>此宿主未登记检查。</p>}
              {catalog.checks.map((id) => (
                <label key={id}>
                  <input
                    type="checkbox"
                    aria-label={'登记检查 ' + id}
                    checked={spec.checks.includes(id)}
                    onChange={(e) =>
                      set({
                        checks: e.target.checked ? [...spec.checks, id] : spec.checks.filter((k) => k !== id),
                      })
                    }
                  />
                  {id}
                </label>
              ))}
            </fieldset>
          </>
        )}
        <div className="native-inline">
          <label>
            根任务调用上限
            <input
              type="number"
              min="1"
              max="64"
              required
              aria-label="根任务调用上限"
              value={spec.maxCalls}
              onChange={(e) => set({ maxCalls: Number(e.target.value) })}
            />
          </label>
          <label>
            授权截止时间
            <input
              type="datetime-local"
              required
              value={local}
              onChange={(e) => {
                const ts = Date.parse(e.target.value);
                if (Number.isFinite(ts)) set({ expiresAt: new Date(ts).toISOString() });
              }}
            />
          </label>
        </div>
        {spec.steps.map((s, i) => (
          <StepEditor
            key={s.id}
            step={s}
            prior={spec.steps.slice(0, i)}
            index={i}
            catalog={catalog}
            change={(value) => set({ steps: spec.steps.map((step, n) => (n === i ? value : step)) })}
          />
        ))}
        <div className="native-inline">
          <Button
            type="submit"
            variant="primary"
            disabled={busy || !spec.instruction.trim() || spec.steps.some((s) => !s.targets.length)}
          >
            {existing ? '发布新版策略' : '保存待批准任务'}
          </Button>
          <Button onClick={cancel}>取消编辑</Button>
        </div>
      </fieldset>
    </form>
  );
}
