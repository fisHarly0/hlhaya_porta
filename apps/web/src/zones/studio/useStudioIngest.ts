import { useCallback, useEffect, useState } from "react";
import type { DragEvent } from "react";
import type {
  ComfyApiNode,
  ComfyExposedField,
  ComfyWorkflowPreflight,
  SessionSummary,
  StudioAsset,
  StudioChannel,
  StudioRef,
} from "@hlhaya-porta/contracts";
import { attachmentClient } from "../../shared/attachment-client";
import { portaClient, type DaemonConnectionConfig } from "../../shared/daemon-client";
import {
  hasPortaDragPayload,
  readPortaDragData,
  subscribeStudioEntityDrops,
} from "../../shared/drag-bus";
import type { StudioClient } from "../../shared/studio-client";
import { extractPngCharaJson, parseTavernJsonObject } from "../chat/tavern/stAdapter";
import {
  normalizePromptMentionsForSubmit,
  type StudioRefImage,
} from "./gallery/promptImageMentions";
import {
  ensurePngDataUrl,
  extractLocalComfyFields,
  isComfyApiGraphObject,
  resolveRenderableDataUrl,
  sniffPngTextKeys,
} from "./studioIngestHelpers";
import { blobToDataUrl } from "./tools/pixelCutTools";

export { sniffPngTextKeys } from "./studioIngestHelpers";

interface UseStudioIngestOptions {
  conn: DaemonConnectionConfig;
  api?: StudioClient;
  activeSessionId: string;
  mediaKind: "image" | "video";
  setMediaKind: (k: "image" | "video") => void;
  firstFrameAssetId?: string;
  rawPrompt: string;
  setRawPrompt: (fn: string | ((prev: string) => string)) => void;
  channelId: string;
  setChannelId: (id: string) => void;
  model: string;
  setModel: (m: string) => void;
  batchCount: number;
  aspectRatio: string;
  reloadTick: number;
}

export function useStudioIngest({
  conn,
  api,
  activeSessionId,
  mediaKind,
  setMediaKind,
  firstFrameAssetId,
  rawPrompt,
  setRawPrompt,
  channelId,
  setChannelId,
  model,
  setModel,
  batchCount,
  aspectRatio,
  reloadTick,
}: UseStudioIngestOptions) {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [catalog, setCatalog] = useState<StudioChannel[]>([]);
  const [assets, setAssets] = useState<StudioAsset[]>([]);
  const [mockDataUrls, setMockDataUrls] = useState<Record<string, string>>({});
  const [refImages, setRefImages] = useState<StudioRefImage[]>([]);

  const [comfyWorkflow, setComfyWorkflow] = useState<Record<string, ComfyApiNode> | null>(null);
  const [comfyFields, setComfyFields] = useState<ComfyExposedField[]>([]);
  const [comfyValues, setComfyValues] = useState<Record<string, string | number | boolean>>({});
  const [comfyPreflight, setComfyPreflight] = useState<ComfyWorkflowPreflight | null>(null);
  const [banner, setBanner] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!api) return;
    let active = true;
    Promise.all([portaClient.fetchSessions(conn), api.catalog()])
      .then(([sessList, chList]) => {
        if (!active) return;
        setSessions(sessList.filter((s) => s.workspaceId));
        setCatalog(chList);
      })
      .catch((e) => {
        if (active) setBanner(`加载渠道或会话失败：${String(e)}`);
      });
    return () => {
      active = false;
    };
  }, [activeSessionId, api, conn, reloadTick]);

  const sid = sessions.find((s) => s.id === activeSessionId)?.id ?? sessions[0]?.id ?? "";
  const filteredChannels = catalog.filter((c) => c.kind === mediaKind);

  useEffect(() => {
    const ch = filteredChannels.find((c) => c.channelId === channelId) ?? filteredChannels[0];
    if (ch) {
      if (ch.channelId !== channelId) setChannelId(ch.channelId);
      if (!ch.models.includes(model)) setModel(ch.models[0] ?? "");
    }
  }, [channelId, filteredChannels, model, setChannelId, setModel]);

  const refreshAssets = useCallback(async () => {
    if (!api || !sid) return;
    try {
      setAssets(await api.assets({ sessionId: sid }));
    } catch {
      // ignore transient error
    }
  }, [api, sid]);

  useEffect(() => {
    void refreshAssets();
  }, [refreshAssets, reloadTick]);

  const appendRefAsset = useCallback((item: StudioRefImage) => {
    setRefImages((prev) => (prev.some((p) => p.id === item.id) ? prev : [...prev, item].slice(0, 16)));
  }, []);

  useEffect(() => {
    if (!firstFrameAssetId || !api || !sid) return;
    const found = assets.find((a) => a.id === firstFrameAssetId);
    if (!found) return;
    const ctl = new AbortController();
    void api
      .bytes(sid, found, ctl.signal)
      .then((blob) => blobToDataUrl(blob))
      .then((dataUrl) => {
        setMediaKind("video");
        appendRefAsset({
          id: found.id,
          assetId: found.id,
          sha256: found.sha256,
          dataUrl,
          role: "first_frame",
        });
      })
      .catch(() => {});
    return () => ctl.abort();
  }, [api, appendRefAsset, assets, firstFrameAssetId, setMediaKind, sid]);

  const importDataUrlAsRef = useCallback(
    async (dataUrl: string, label?: string, parentAssetId?: string) => {
      if (api && sid && dataUrl.startsWith("data:image/")) {
        const pngDataUrl = await ensurePngDataUrl(dataUrl);
        const stored = await api.uploadMask({ sessionId: sid, parentAssetId, bytesBase64: pngDataUrl });
        setAssets((prev) => [stored, ...prev.filter((a) => a.id !== stored.id)]);
        appendRefAsset({
          id: stored.id,
          assetId: stored.id,
          sha256: stored.sha256,
          dataUrl: pngDataUrl,
          label,
        });
        return stored;
      }
      appendRefAsset({
        id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        dataUrl,
        label,
      });
      return undefined;
    },
    [api, appendRefAsset, sid],
  );

  const applyComfyGraph = useCallback(
    async (graph: Record<string, ComfyApiNode>, pngBase64?: string) => {
      if (api && sid) {
        try {
          const inspected = pngBase64
            ? await api.comfyInspect({ sessionId: sid, pngBase64 })
            : await api.comfyInspect({ sessionId: sid, workflow: graph });
          setComfyWorkflow(inspected.apiPrompt);
          setComfyFields(inspected.exposedFields);
          const defaults: Record<string, string | number | boolean> = {};
          for (const f of inspected.exposedFields) {
            if (f.defaultValue !== undefined) defaults[`${f.nodeId}.${f.input}`] = f.defaultValue;
            if (f.roleHint === "prompt" && typeof f.defaultValue === "string") setRawPrompt(f.defaultValue);
          }
          setComfyValues(defaults);
          const comfyCh = catalog.find((c) => c.driver === "comfyui-local");
          if (comfyCh) {
            const pf = await api
              .comfyPreflight({ sessionId: sid, channelId: comfyCh.channelId, workflow: inspected.apiPrompt })
              .catch(() => null);
            setComfyPreflight(pf);
          }
          setBanner(`检测到 ComfyUI 工作流：已提取 ${inspected.exposedFields.length} 项动态参数表单`);
          return true;
        } catch {
          // 回退至本地工作流参数解析
        }
      }
      setComfyWorkflow(graph);
      const fields = extractLocalComfyFields(graph);
      setComfyFields(fields);
      setBanner(`检测到 ComfyUI 工作流：已提取 ${fields.length} 项动态参数`);
      return true;
    },
    [api, catalog, setRawPrompt, sid],
  );

  useEffect(() => {
    return subscribeStudioEntityDrops((payload) => {
      if (payload.kind === "studio-asset" && payload.dataUrl) {
        void resolveRenderableDataUrl(payload.dataUrl).then((safeUrl) => {
          appendRefAsset({
            id: payload.assetId,
            assetId: payload.assetId,
            sha256: payload.sha256,
            dataUrl: safeUrl,
            label: payload.label,
          });
          setBanner(`已从拖拽挂载参考资产 ${payload.label ?? payload.assetId.slice(0, 8)}`);
        });
      } else if (payload.kind === "chat-image") {
        if (payload.dataUrl) {
          void importDataUrlAsRef(payload.dataUrl, payload.label);
          setBanner(`已从对话区弹簧拖入参考图「${payload.label ?? "附图"}」`);
        } else if (conn.mode !== "mock") {
          void attachmentClient
            .readImage(conn, payload.sha256)
            .then((res) => importDataUrlAsRef(`data:${res.mimeType};base64,${res.bytesBase64}`, payload.label))
            .then(() => setBanner(`已从对话区弹簧拖入参考图「${payload.label ?? payload.sha256.slice(0, 8)}」`))
            .catch((e: unknown) => setBanner(`读取拖拽图像失败：${String(e)}`));
        }
      }
    });
  }, [appendRefAsset, conn, importDataUrlAsRef]);

  const handleIngestFiles = useCallback(
    async (files: FileList | File[]) => {
      for (const file of Array.from(files)) {
        const lowerName = file.name.toLowerCase();
        if (file.type === "application/json" || lowerName.endsWith(".json")) {
          try {
            const rawJson: unknown = JSON.parse(await file.text());
            if (isComfyApiGraphObject(rawJson)) {
              await applyComfyGraph(rawJson);
              continue;
            }
            const tavern = parseTavernJsonObject(rawJson, file.name.replace(/\.json$/i, ""));
            setBanner(`已解析开放格式 JSON「${tavern.kind === "character" ? tavern.preset.name : tavern.name}」`);
          } catch (e: unknown) {
            setBanner(`JSON 配方解析失败：${String(e)}`);
          }
          continue;
        }

        if (file.type.startsWith("audio/") || /\.(wav|mp3|ogg)$/i.test(lowerName)) {
          if (api && sid) {
            const audUrl = await blobToDataUrl(file);
            const audMime = lowerName.endsWith(".mp3") ? "audio/mpeg" : lowerName.endsWith(".ogg") ? "audio/ogg" : "audio/wav";
            await api.ingestAudio({ sessionId: sid, mimeType: audMime, bytesBase64: audUrl, label: file.name });
            await refreshAssets();
            setBanner(`已导入音频资产「${file.name}」`);
          }
          continue;
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        const mime = file.type && file.type.startsWith("image/") ? file.type : "image/png";
        const dataUrl = await blobToDataUrl(new Blob([bytes], { type: mime }));
        if (mime === "image/png" || lowerName.endsWith(".png")) {
          const textKeys = sniffPngTextKeys(bytes);
          if (textKeys.prompt) {
            try {
              const parsed = JSON.parse(textKeys.prompt) as unknown;
              if (isComfyApiGraphObject(parsed)) {
                await applyComfyGraph(parsed, dataUrl);
                continue;
              }
            } catch {
              // 非规范 ComfyUI 工作流则继续作为图像导入
            }
          }
          if (textKeys.chara || textKeys.ccv3) {
            try {
              const rawChara = await extractPngCharaJson(file);
              const tavern = parseTavernJsonObject(rawChara, file.name.replace(/\.png$/i, ""));
              if (tavern.kind === "character") {
                await importDataUrlAsRef(dataUrl, tavern.preset.name);
                setBanner(`检测到角色卡「${tavern.preset.name}」：已挂载立绘至参考槽`);
                continue;
              }
            } catch {
              // 非规范角色卡则继续作为普通参考图导入
            }
          }
        }
        await importDataUrlAsRef(dataUrl, file.name);
      }
    },
    [api, applyComfyGraph, importDataUrlAsRef, refreshAssets, sid],
  );

  const handleZoneDrop = useCallback(
    (e: DragEvent<HTMLElement>, clearDragOver: () => void) => {
      if (!hasPortaDragPayload(e.dataTransfer)) return;
      e.preventDefault();
      clearDragOver();
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        void handleIngestFiles(e.dataTransfer.files);
        return;
      }
      const entity = readPortaDragData(e.dataTransfer);
      if (entity?.kind === "chat-image") {
        if (entity.dataUrl) {
          void importDataUrlAsRef(entity.dataUrl, entity.label);
        } else if (conn.mode !== "mock") {
          void attachmentClient
            .readImage(conn, entity.sha256)
            .then((res) => importDataUrlAsRef(`data:${res.mimeType};base64,${res.bytesBase64}`, entity.label))
            .catch((e: unknown) => setBanner(`读取拖拽图像失败：${String(e)}`));
        }
        setBanner("已挂载拖拽图像至参考槽");
      } else if (entity?.kind === "studio-asset" && entity.dataUrl) {
        void resolveRenderableDataUrl(entity.dataUrl).then((safeUrl) => {
          appendRefAsset({
            id: entity.assetId,
            assetId: entity.assetId,
            sha256: entity.sha256,
            dataUrl: safeUrl,
            label: entity.label,
          });
        });
      }
    },
    [appendRefAsset, conn, handleIngestFiles, importDataUrlAsRef],
  );

  const handleSubmitQuickCreate = useCallback(async () => {
    const cleanPrompt = normalizePromptMentionsForSubmit(rawPrompt, refImages.length);
    if (!cleanPrompt || submitting) return;
    if (!api || !sid) {
      const mockId = `mock-asset-${Date.now()}`;
      const c = document.createElement("canvas");
      c.width = 320;
      c.height = 240;
      const ctx = c.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#2b3a4a";
        ctx.fillRect(0, 0, 320, 240);
      }
      const url = c.toDataURL("image/png");
      setMockDataUrls((prev) => ({ ...prev, [mockId]: url }));
      setAssets((prev) => [
        {
          id: mockId,
          kind: mediaKind,
          mimeType: "image/png",
          sha256: "0".repeat(64),
          byteLength: url.length,
          workspaceId: "mock",
          parentRefs: [],
          recipe: { channelId: "mock", driver: "local-mock", model: "preview-v3", prompt: cleanPrompt },
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
      setBanner("已在预览态生成演示作品");
      return;
    }

    const activeCh = filteredChannels.find((ch) => ch.channelId === channelId) ?? filteredChannels[0];
    if (!activeCh) {
      setBanner("当前工作区尚未配置可用媒体渠道");
      return;
    }
    setSubmitting(true);
    setBanner("");
    try {
      let finalPrompt = cleanPrompt;
      const isComfy = activeCh.driver === "comfyui-local";
      const refCap = mediaKind === "video" && !isComfy ? 2 : 8;
      let studioRefs: StudioRef[] = refImages
        .filter((r) => r.assetId && r.sha256)
        .slice(0, refCap)
        .map((r, idx) => ({
          assetId: r.assetId!,
          role:
            mediaKind === "video"
              ? ((idx === 0 ? "first_frame" : "last_frame") as "first_frame" | "last_frame")
              : activeCh.driver === "openai-images" && (r.role === "first_frame" || r.role === "last_frame")
                ? ("subject_ref" as const)
                : (r.role ?? ("subject_ref" as const)),
          expectedSha256: r.sha256!,
        }));
      if (/@(?!图\d+)\S+/.test(cleanPrompt)) {
        const compiled = await api.omniCompile({
          sessionId: sid,
          rawPrompt: cleanPrompt,
          mediaKind,
          explicitRefs: studioRefs,
          maxRefs: refCap,
        });
        finalPrompt = compiled.rewrittenPrompt;
        studioRefs = compiled.references;
      }
      const req = {
        sessionId: sid,
        requestId: crypto.randomUUID(),
        kind: mediaKind,
        channelId: activeCh.channelId,
        model: model || activeCh.models[0] || "",
        prompt: finalPrompt,
        aspectRatio: activeCh.driver === "comfyui-local" ? undefined : aspectRatio,
        batchCount: batchCount > 1 ? batchCount : undefined,
        workflowTemplateId: activeCh.workflowTemplateIds[0],
        params: mediaKind === "image" && activeCh.driver === "comfyui-local" ? comfyValues : undefined,
        references: studioRefs,
      };
      const prev = await api.preview(req);
      const job = await api.submit(req, prev.confirmation);
      setBanner(
        job.snappedParamsNote
          ? `已提交生成任务（参数自动对齐：${job.snappedParamsNote}）`
          : `已提交生成任务 ${job.id.slice(0, 8)}`,
      );
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 250));
        const cur = await api.job(sid, job.id);
        if (cur.status === "completed") {
          await refreshAssets();
          setBanner(`生成完成，新增 ${cur.assets.length} 件资产`);
          break;
        }
        if (cur.status === "failed" || cur.status === "cancelled") {
          setBanner(`任务结束：${cur.reason ?? cur.status}`);
          break;
        }
      }
    } catch (e) {
      setBanner(`提交失败：${String(e)}`);
    } finally {
      setSubmitting(false);
    }
  }, [
    api,
    aspectRatio,
    batchCount,
    channelId,
    comfyValues,
    filteredChannels,
    mediaKind,
    model,
    rawPrompt,
    refImages,
    refreshAssets,
    sid,
    submitting,
  ]);

  return {
    sid,
    sessions,
    catalog,
    filteredChannels,
    assets,
    setAssets,
    refreshAssets,
    mockDataUrls,
    setMockDataUrls,
    refImages,
    setRefImages,
    appendRefAsset,
    comfyWorkflow,
    comfyFields,
    comfyValues,
    setComfyValues,
    comfyPreflight,
    banner,
    setBanner,
    submitting,
    handleIngestFiles,
    handleZoneDrop,
    handleSubmitQuickCreate,
  };
}
