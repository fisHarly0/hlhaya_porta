import { useState } from "react";
import { dispatchZoneAction } from "../../shared/zone-bus";
import { Button, Icon, SectionHeader, Tag } from "../../ui";
import "./studios.css";

export function ImageStudioPreviewZone() {
  const [prompt, setPrompt] = useState("雨夜工业控制室，磷光终端屏幕特写，硬朗冷峻光影");
  const [ratio, setRatio] = useState("16:9");
  const [driver, setDriver] = useState("openai-images");

  return (
    <div className="zone-studio">
      <aside className="studio-form-pane" aria-label="图像生成参数面板">
        <SectionHeader title="生图渠道与配方参数" />
        <label className="studio-field">
          <span>生图驱动渠道</span>
          <select
            className="ui-select"
            value={driver}
            onChange={(e) => setDriver(e.target.value)}
          >
            <option value="openai-images">hlhaya 云端生图 (OpenAI Images / Flux)</option>
            <option value="comfyui-workflow">本地 ComfyUI 工作流 (127.0.0.1:8188)</option>
          </select>
        </label>

        <label className="studio-field">
          <span>画幅比例</span>
          <select
            className="ui-select mono"
            value={ratio}
            onChange={(e) => setRatio(e.target.value)}
          >
            <option value="16:9">16:9 横屏分镜</option>
            <option value="9:16">9:16 竖屏漫剧</option>
            <option value="1:1">1:1 方形设定</option>
          </select>
        </label>

        <label className="studio-field">
          <span>画面提示词（固化入 MediaRecipeSnapshot）</span>
          <textarea
            className="ui-textarea"
            rows={4}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </label>

        <Button
          variant="primary"
          onClick={() =>
            dispatchZoneAction({
              type: "send_image_to_video_first_frame",
              assetId: "asset_img_demo_01",
              prompt,
            })
          }
        >
          <Icon name="video" size={13} />
          将选定参考帧送入视频工作台首帧
        </Button>
      </aside>

      <section className="studio-content-pane">
        <SectionHeader
          title="资产血缘与幂等配方记录"
          actions={<Tag tone="info">Phase 2 接通真实轮询</Tag>}
        />
        <div className="studio-table-wrap">
          <table className="studio-table">
            <thead>
              <tr>
                <th>资产编号</th>
                <th>驱动与比例</th>
                <th>文件摘要与种子</th>
                <th>动作</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">asset_img_demo_01</td>
                <td>
                  {driver} · <span className="mono">{ratio}</span>
                </td>
                <td className="mono">sha256:4a91c0… · seed=402918</td>
                <td>
                  <Button
                    size="sm"
                    onClick={() =>
                      dispatchZoneAction({
                        type: "send_image_to_video_first_frame",
                        assetId: "asset_img_demo_01",
                        prompt,
                      })
                    }
                  >
                    设为视频首帧
                  </Button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function VideoStudioPreviewZone({
  firstFrameAssetId,
  presetPrompt,
}: {
  firstFrameAssetId?: string;
  presetPrompt?: string;
}) {
  return (
    <div className="zone-studio">
      <aside className="studio-form-pane" aria-label="视频生成分镜输入">
        <SectionHeader title="图生视频与首尾帧绑定" />
        <div className="studio-slot-box">
          <div>
            首帧参考资产 (<code>first_frame</code>)：
          </div>
          <strong className="mono">{firstFrameAssetId ?? "未绑定（可从图像区一键送入）"}</strong>
        </div>

        <label className="studio-field">
          <span>镜头运动提示词</span>
          <textarea
            className="ui-textarea"
            rows={4}
            defaultValue={presetPrompt ?? "镜头缓慢向前推进，终端光标轻微闪烁"}
          />
        </label>
      </aside>

      <section className="studio-content-pane">
        <SectionHeader title="长异步视频任务队列（Fire-and-Poll 防双扣模型）" />
        <div className="studio-table-wrap">
          <table className="studio-table">
            <thead>
              <tr>
                <th>任务 / 幂等键</th>
                <th>渠道驱动</th>
                <th>状态保护</th>
                <th>说明</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">job_vid_01 (idem_8f2a)</td>
                <td>async-rest-poll (Veo / 可灵)</td>
                <td>
                  <Tag tone="ok">completed</Tag>
                </td>
                <td>已落盘本地 MP4 并记录 workflowSnapshotJson</td>
              </tr>
              <tr>
                <td className="mono">job_vid_02 (idem_3c19)</td>
                <td>custom-plugin</td>
                <td>
                  <Tag tone="warn">submit_uncertain</Tag>
                </td>
                <td>模拟提交中断且上游无幂等查单，已禁止自动重提以防双扣费</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function ExtensionsPreviewZone() {
  const [clientIsolated, setClientIsolated] = useState(true);

  return (
    <div className="zone-studio">
      <aside className="studio-form-pane" aria-label="记忆隔离策略设置">
        <SectionHeader title="三层记忆与接单隔离锁" />
        <label className="studio-row">
          <input
            type="checkbox"
            checked={clientIsolated}
            onChange={(e) => setClientIsolated(e.target.checked)}
          />
          <span>开启接单客户仓隔离模式 (client-isolated)</span>
        </label>
        <div className="studio-slot-box">
          {clientIsolated
            ? "当前为客户交付隔离态：仅读取当前仓库 MEMORY.md，已自动阻断个人全局偏好与口癖注入。"
            : "当前为个人项目模式：同时加载全局 USER.md 偏好与当前仓库 MEMORY.md。"}
        </div>
      </aside>

      <section className="studio-content-pane">
        <SectionHeader title="工具装载策略（防 MCP Token 税）" />
        <div className="studio-table-wrap">
          <table className="studio-table">
            <thead>
              <tr>
                <th>能力名称</th>
                <th>来源</th>
                <th>装载模式</th>
                <th>风险级别</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">read_workspace_file</td>
                <td>builtin</td>
                <td>
                  <Tag tone="ok">eager 常驻</Tag>
                </td>
                <td className="mono">read</td>
              </tr>
              <tr>
                <td className="mono">apply_file_diff</td>
                <td>builtin</td>
                <td>
                  <Tag tone="ok">eager 常驻</Tag>
                </td>
                <td className="mono">write-proposal</td>
              </tr>
              <tr>
                <td className="mono">comfyui_submit_workflow</td>
                <td>mcp</td>
                <td>
                  <Tag tone="info">deferred 按需展开</Tag>
                </td>
                <td className="mono">media-paid</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
