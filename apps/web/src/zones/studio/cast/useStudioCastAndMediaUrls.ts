import { useCallback, useEffect, useRef, useState } from "react";
import type { SavePersonaInput, StudioAsset, UnifiedPersona } from "@hlhaya-porta/contracts";
import type { StudioClient } from "../../../shared/studio-client";
import { blobToDataUrl } from "../tools/pixelCutTools";

export function useStudioCastAndMediaUrls(
  api: StudioClient | undefined,
  sid: string,
  assets: StudioAsset[],
  onStatusBanner: (msg: string) => void,
) {
  const [personas, setPersonas] = useState<UnifiedPersona[]>([]);
  const [castOpen, setCastOpen] = useState(true);
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const reqSeqRef = useRef(0);

  const refreshPersonas = useCallback(async () => {
    if (!api) return;
    const seq = ++reqSeqRef.current;
    try {
      const list = await api.listPersonas(sid || undefined);
      if (seq === reqSeqRef.current) {
        setPersonas(list);
      }
    } catch {
      if (seq === reqSeqRef.current) setPersonas([]);
    }
  }, [api, sid]);

  useEffect(() => {
    setPersonas([]);
    setMediaUrls({});
    void refreshPersonas();
  }, [refreshPersonas, sid]);

  useEffect(() => {
    if (!api || !sid) return;
    const ctl = new AbortController();
    for (const a of assets.filter((x) => x.kind === "image").slice(0, 32)) {
      if (mediaUrls[a.id]) continue;
      void api
        .bytes(sid, a, ctl.signal)
        .then((b) => blobToDataUrl(b))
        .then((url) => {
          if (!ctl.signal.aborted) setMediaUrls((prev) => ({ ...prev, [a.id]: url }));
        })
        .catch(() => {});
    }
    return () => ctl.abort();
  }, [api, assets, mediaUrls, sid]);

  const handleSavePersona = useCallback(
    async (input: SavePersonaInput) => {
      if (!api) return;
      try {
        await api.savePersona({ ...input, ...(sid ? { sessionId: sid } : {}) });
        await refreshPersonas();
        onStatusBanner(`已同步角色/场景「${input.name}」至跨区设定库`);
      } catch (e) {
        onStatusBanner(`保存角色失败：${String(e)}`);
      }
    },
    [api, onStatusBanner, refreshPersonas, sid],
  );

  const handleDeletePersona = useCallback(
    async (id: string) => {
      if (!api) return;
      try {
        await api.removePersona(id, sid || undefined);
        await refreshPersonas();
      } catch (e) {
        onStatusBanner(`移除角色失败：${String(e)}`);
      }
    },
    [api, onStatusBanner, refreshPersonas, sid],
  );

  return {
    personas,
    castOpen,
    setCastOpen,
    mediaUrls,
    refreshPersonas,
    handleSavePersona,
    handleDeletePersona,
  };
}
