import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { HiveMode, HiveRoom, HiveSeat } from "@hlhaya-porta/contracts";
import type { DaemonConnectionConfig } from "../../../shared/daemon-client";
import { hiveClient } from "../../../shared/hive-client";
import { remoteBridgeClient } from "../../../shared/remote-bridge-client";
import { dispatchZoneAction, dispatchZoneCommand } from "../../../shared/zone-bus";
import { Button, Icon, Tag } from "../../../ui";
import { HexHiveDial } from "./HexHiveDial";
import { HiveCouncilPane } from "./HiveCouncilPane";
import { HiveTaskboardPane } from "./HiveTaskboardPane";
import {
  HIVE_ROLE_META,
  HIVE_STATUS_META,
  HIVE_TEMPLATES,
  createDemoHiveRoom,
} from "./hivePresets";
import "./hex-hive.css";

interface HexHiveWorkspaceProps {
  conn: DaemonConnectionConfig;
  sessionId?: string;
  availableModels: Array<{ id: string; label: string }>;
}

export function HexHiveWorkspace({
  conn,
  sessionId,
  availableModels,
}: HexHiveWorkspaceProps) {
  const api = useMemo(() => hiveClient(conn), [conn]);
  const modelIds = useMemo(
    () => availableModels.map((m) => m.id).filter(Boolean),
    [availableModels],
  );

  const [rooms, setRooms] = useState<HiveRoom[]>(() =>
    conn.mode === "mock" ? [createDemoHiveRoom()] : [],
  );
  const [activeRoomId, setActiveRoomId] = useState<string>(() =>
    conn.mode === "mock" ? createDemoHiveRoom().id : "",
  );
  const [viewMode, setViewMode] = useState<HiveMode>("council");
  const [hoveredSeatId, setHoveredSeatId] = useState<string | null>(null);
  const [selectedSeatId, setSelectedSeatId] = useState<string | null>(null);
  const [feedFilter, setFeedFilter] = useState<"all" | "synthesis">("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDetail, setTaskDetail] = useState("");
  const [taskAssignee, setTaskAssignee] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [remotePaired, setRemotePaired] = useState<boolean | null>(null);
  const mockTimers = useRef<number[]>([]);

  const activeRoom = useMemo(
    () => rooms.find((r) => r.id === activeRoomId) ?? rooms[0] ?? null,
    [rooms, activeRoomId],
  );

  const clearMockTimers = () => {
    for (const id of mockTimers.current.splice(0)) window.clearTimeout(id);
  };

  useEffect(() => () => clearMockTimers(), []);

  const refreshRooms = useCallback(async () => {
    if (conn.mode === "mock") return;
    try {
      const list = await api.list();
      setRooms(list);
      setActiveRoomId((prev) =>
        list.some((r) => r.id === prev) ? prev : (list[0]?.id ?? ""),
      );
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法加载蜂巢协同房间。");
    }
  }, [api, conn.mode]);

  useEffect(() => {
    if (conn.mode === "mock") {
      const demo = createDemoHiveRoom();
      setRooms([demo]);
      setActiveRoomId(demo.id);
      setRemotePaired(false);
      return;
    }
    void refreshRooms();
    void remoteBridgeClient(conn)
      .state()
      .then((s) => setRemotePaired(Boolean(s.pairedChatId && s.enabled)))
      .catch(() => setRemotePaired(null));
  }, [conn, refreshRooms]);

  // Poll active room while running in live / desktop mode
  useEffect(() => {
    if (conn.mode === "mock" || !activeRoom || activeRoom.status !== "running") return;
    let alive = true;
    const timer = window.setInterval(() => {
      void api
        .get(activeRoom.id)
        .then((fresh) => {
          if (!alive) return;
          setRooms((prev) => prev.map((r) => (r.id === fresh.id ? fresh : r)));
        })
        .catch(() => {});
    }, 850);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [api, conn.mode, activeRoom?.id, activeRoom?.status]);

  useEffect(() => {
    if (activeRoom) {
      setViewMode(activeRoom.mode);
      setSelectedSeatId((prev) =>
        prev && activeRoom.seats.some((s) => s.id === prev) ? prev : null,
      );
      setTaskAssignee((prev) =>
        prev && activeRoom.seats.some((s) => s.id === prev)
          ? prev
          : (activeRoom.seats[0]?.id ?? ""),
      );
    }
  }, [activeRoom?.id]);

  const inspectedSeat: HiveSeat | null = useMemo(() => {
    if (!activeRoom) return null;
    const targetId = hoveredSeatId ?? selectedSeatId;
    return (
      activeRoom.seats.find((s) => s.id === targetId) ??
      activeRoom.seats[0] ??
      null
    );
  }, [activeRoom, hoveredSeatId, selectedSeatId]);

  const createFromTemplate = async (templateId: string) => {
    const tpl = HIVE_TEMPLATES.find((t) => t.id === templateId) ?? HIVE_TEMPLATES[0]!;
    const spec = tpl.build(modelIds);
    if (newTitle.trim()) spec.title = newTitle.trim();
    if (sessionId) spec.sessionId = sessionId;

    setBusy(true);
    setError("");
    try {
      if (conn.mode === "mock") {
        const now = new Date().toISOString();
        const rid = `mock-hive-${Date.now()}`;
        const created: HiveRoom = {
          id: rid,
          title: spec.title,
          mode: spec.mode,
          status: "idle",
          createdAt: now,
          updatedAt: now,
          seats: spec.seats.map((s, idx) => ({
            id: `${rid}-s-${idx}`,
            name: s.name,
            role: s.role,
            model: s.model,
            persona: HIVE_ROLE_META[s.role].desc,
            status: "idle",
            updatedAt: now,
          })),
          messages: [
            {
              id: `${rid}-m-0`,
              roomId: rid,
              seatName: "Porta Hex Hive",
              kind: "system",
              content: `已创建本地预览蜂巢「${spec.title}」（${spec.seats.length} 席）。`,
              createdAt: now,
            },
          ],
          tasks: [],
        };
        setRooms((prev) => [created, ...prev]);
        setActiveRoomId(created.id);
        setViewMode(created.mode);
      } else {
        const created = await api.create(spec);
        setRooms((prev) => [created, ...prev]);
        setActiveRoomId(created.id);
        setViewMode(created.mode);
      }
      setNewTitle("");
      setCreateOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建蜂巢失败。");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRoom = async (roomId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      if (conn.mode !== "mock") await api.remove(roomId);
      setRooms((prev) => {
        const next = prev.filter((r) => r.id !== roomId);
        if (activeRoomId === roomId) setActiveRoomId(next[0]?.id ?? "");
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除蜂巢失败。");
    } finally {
      setBusy(false);
    }
  };

  const handleRunRound = async () => {
    const trimmed = prompt.trim();
    if (!activeRoom || !trimmed || activeRoom.status === "running" || busy) return;
    setError("");

    if (conn.mode === "mock") {
      clearMockTimers();
      const roundId = `mock-round-${Date.now()}`;
      const now = new Date().toISOString();
      const synth = activeRoom.seats.find((s) => s.role === "synthesizer");
      const thinkers = activeRoom.seats.filter((s) => s.id !== synth?.id);
      setPrompt("");
      setRooms((prev) =>
        prev.map((r) =>
          r.id !== activeRoom.id
            ? r
            : {
                ...r,
                status: "running",
                activeRoundId: roundId,
                seats: r.seats.map((s) => ({
                  ...s,
                  status: thinkers.some((t) => t.id === s.id) ? "thinking" : "idle",
                })),
                messages: [
                  ...r.messages,
                  {
                    id: `${roundId}-u`,
                    roomId: r.id,
                    roundId,
                    seatName: "统筹者（你）",
                    kind: "user",
                    content: trimmed,
                    createdAt: now,
                  },
                ],
              },
        ),
      );
      thinkers.forEach((seat, idx) => {
        const tId = window.setTimeout(() => {
          const doneAt = new Date().toISOString();
          const reply = `【${seat.name}独立判断】围绕「${trimmed.slice(0, 42)}」，建议先明确核心约束边界并拆分最小可验证切面。`;
          setRooms((prev) =>
            prev.map((r) =>
              r.id !== activeRoom.id
                ? r
                : {
                    ...r,
                    seats: r.seats.map((s) =>
                      s.id === seat.id
                        ? { ...s, status: "done", ttftMs: 280 + idx * 95, lastSummary: reply }
                        : s,
                    ),
                    messages: [
                      ...r.messages,
                      {
                        id: `${roundId}-${seat.id}`,
                        roomId: r.id,
                        roundId,
                        seatId: seat.id,
                        seatName: seat.name,
                        seatRole: seat.role,
                        kind: "seat_thought",
                        model: seat.model,
                        ttftMs: 280 + idx * 95,
                        content: reply,
                        createdAt: doneAt,
                      },
                    ],
                  },
            ),
          );
        }, 420 + idx * 360);
        mockTimers.current.push(tId);
      });
      const finishId = window.setTimeout(() => {
        const doneAt = new Date().toISOString();
        setRooms((prev) =>
          prev.map((r) =>
            r.id !== activeRoom.id
              ? r
              : {
                  ...r,
                  status: "idle",
                  activeRoundId: undefined,
                  seats: r.seats.map((s) =>
                    synth && s.id === synth.id
                      ? { ...s, status: "done", ttftMs: 390, lastSummary: "已综合所有席位意见并形成行动建议。" }
                      : s,
                  ),
                  messages: synth
                    ? [
                        ...r.messages,
                        {
                          id: `${roundId}-synth`,
                          roomId: r.id,
                          roundId,
                          seatId: synth.id,
                          seatName: synth.name,
                          seatRole: synth.role,
                          kind: "synthesis",
                          model: synth.model,
                          ttftMs: 390,
                          content: `【核心共识】${thinkers.map((t) => t.name).join(" / ")}均同意先锁定契约边界与验收标准。\n【建议行动】将本次结论拆入「分工任务板」并指派对应席位落地。`,
                          createdAt: doneAt,
                        },
                      ]
                    : r.messages,
                },
          ),
        );
      }, 420 + thinkers.length * 360 + 380);
      mockTimers.current.push(finishId);
      return;
    }

    setBusy(true);
    try {
      const updated = await api.runRound(activeRoom.id, { prompt: trimmed });
      setRooms((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setPrompt("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "启动平行思考失败。");
    } finally {
      setBusy(false);
    }
  };

  const handleCancelRound = async () => {
    if (!activeRoom) return;
    if (conn.mode === "mock") {
      clearMockTimers();
      setRooms((prev) =>
        prev.map((r) =>
          r.id !== activeRoom.id
            ? r
            : {
                ...r,
                status: "idle",
                activeRoundId: undefined,
                seats: r.seats.map((s) =>
                  s.status === "thinking" || s.status === "working" ? { ...s, status: "idle" } : s,
                ),
              },
        ),
      );
      return;
    }
    try {
      const updated = await api.cancelRound(activeRoom.id);
      setRooms((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "停止失败。");
    }
  };

  const handleCreateTask = async () => {
    if (!activeRoom || !taskTitle.trim() || busy) return;
    setError("");
    if (conn.mode === "mock") {
      const now = new Date().toISOString();
      const newTask = {
        id: `mock-task-${Date.now()}`,
        roomId: activeRoom.id,
        title: taskTitle.trim(),
        detail: taskDetail.trim(),
        status: taskAssignee ? ("claimed" as const) : ("todo" as const),
        ...(taskAssignee ? { assigneeSeatId: taskAssignee } : {}),
        createdAt: now,
        updatedAt: now,
      };
      setRooms((prev) =>
        prev.map((r) => (r.id === activeRoom.id ? { ...r, tasks: [newTask, ...r.tasks] } : r)),
      );
      setTaskTitle("");
      setTaskDetail("");
      return;
    }
    setBusy(true);
    try {
      const updated = await api.createTask(activeRoom.id, {
        title: taskTitle.trim(),
        ...(taskDetail.trim() ? { detail: taskDetail.trim() } : {}),
        ...(taskAssignee ? { assigneeSeatId: taskAssignee } : {}),
      });
      setRooms((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setTaskTitle("");
      setTaskDetail("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建任务失败。");
    } finally {
      setBusy(false);
    }
  };

  const handleExecuteTask = async (taskId: string) => {
    if (!activeRoom || activeRoom.status === "running" || busy) return;
    setError("");
    if (conn.mode === "mock") {
      const target = activeRoom.tasks.find((t) => t.id === taskId);
      const seat =
        activeRoom.seats.find((s) => s.id === target?.assigneeSeatId) ?? activeRoom.seats[0];
      if (!target || !seat) return;
      setRooms((prev) =>
        prev.map((r) =>
          r.id !== activeRoom.id
            ? r
            : {
                ...r,
                status: "running",
                seats: r.seats.map((s) => (s.id === seat.id ? { ...s, status: "working" } : s)),
                tasks: r.tasks.map((t) =>
                  t.id === taskId ? { ...t, assigneeSeatId: seat.id, status: "running" } : t,
                ),
              },
        ),
      );
      const tid = window.setTimeout(() => {
        const now = new Date().toISOString();
        setRooms((prev) =>
          prev.map((r) =>
            r.id !== activeRoom.id
              ? r
              : {
                  ...r,
                  status: "idle",
                  seats: r.seats.map((s) =>
                    s.id === seat.id
                      ? { ...s, status: "done", lastSummary: `已完成「${target.title}」` }
                      : s,
                  ),
                  tasks: r.tasks.map((t) =>
                    t.id === taskId
                      ? {
                          ...t,
                          status: "done",
                          outputSummary: `由 ${seat.name}（${seat.model}）执行完毕：已完成实现核验并生成交付摘要。`,
                          updatedAt: now,
                        }
                      : t,
                  ),
                },
          ),
        );
      }, 650);
      mockTimers.current.push(tid);
      return;
    }
    setBusy(true);
    try {
      const updated = await api.executeTask(activeRoom.id, taskId);
      setRooms((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "执行任务失败。");
    } finally {
      setBusy(false);
    }
  };

  const visibleMessages = useMemo(() => {
    if (!activeRoom) return [];
    return activeRoom.messages.filter((m) => {
      if (feedFilter === "synthesis" && m.kind !== "synthesis" && m.kind !== "user") return false;
      if (selectedSeatId && m.seatId && m.seatId !== selectedSeatId && m.kind !== "user") return false;
      return true;
    });
  }, [activeRoom, feedFilter, selectedSeatId]);

  return (
    <div className="hex-hive-workspace" aria-label="Porta Hex Hive 蜂巢协同工作台">
      <div className="hex-hive-topbar">
        <div className="hex-room-strip" role="tablist" aria-label="蜂巢房间列表">
          {rooms.map((room) => (
            <button
              key={room.id}
              type="button"
              role="tab"
              aria-selected={activeRoom?.id === room.id}
              className={`hex-room-pill ${activeRoom?.id === room.id ? "is-active" : ""}`}
              onClick={() => setActiveRoomId(room.id)}
            >
              <span className={`hex-room-dot is-${room.status}`} aria-hidden="true" />
              <span>{room.title}</span>
              <span className="hex-room-count">{room.seats.length}席</span>
            </button>
          ))}
          <Button size="sm" variant="quiet" onClick={() => setCreateOpen((v) => !v)}>
            <Icon name="plus" size={12} />
            新建蜂巢
          </Button>
        </div>

        <div className="hex-topbar-right">
          {activeRoom && (
            <div className="hex-submode-tabs" role="tablist" aria-label="蜂巢协同模式">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "council"}
                className={viewMode === "council" ? "is-active" : ""}
                onClick={() => setViewMode("council")}
              >
                独立思考汇总
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "taskboard"}
                className={viewMode === "taskboard" ? "is-active" : ""}
                onClick={() => setViewMode("taskboard")}
              >
                分工任务板 ({activeRoom.tasks.length})
              </button>
            </div>
          )}

          <button
            type="button"
            className="hex-remote-chip"
            title="查看或配置受控远程审批桥（Telegram / 零入站端口）"
            onClick={() => {
              dispatchZoneAction({ type: "switch_zone", target: "extensions" });
              dispatchZoneCommand("porta:open-remote-bridge");
            }}
          >
            <span className={`hex-remote-dot ${remotePaired ? "is-paired" : ""}`} aria-hidden="true" />
            <span>{remotePaired ? "远程桥已配对" : "远程桥待配置"}</span>
          </button>
        </div>
      </div>

      {createOpen && (
        <div className="hex-create-drawer" role="region" aria-label="创建蜂巢房间">
          <div className="hex-create-head">
            <input
              className="ui-input"
              value={newTitle}
              placeholder="可选：自定义蜂巢名称（留空使用模板默认名）"
              onChange={(e) => setNewTitle(e.target.value)}
            />
            <Button size="sm" variant="quiet" onClick={() => setCreateOpen(false)}>
              收起
            </Button>
          </div>
          <div className="hex-template-grid">
            {HIVE_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className="hex-template-card"
                disabled={busy}
                onClick={() => void createFromTemplate(tpl.id)}
              >
                <strong>{tpl.label}</strong>
                <span>{tpl.subtitle}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {error && (
        <div className="hex-hive-alert" role="alert">
          <span>{error}</span>
          <Button size="sm" variant="quiet" onClick={() => setError("")}>
            关闭
          </Button>
        </div>
      )}

      {!activeRoom ? (
        <div className="hex-empty-stage">
          <h3>Porta Hex Hive · 多 Agent 蜂巢协同</h3>
          <p>
            选择下方预设模板一键开启蜂巢房间：在「独立思考汇总」中让多席位并行推演、互不干扰并由汇总官裁决；或在「分工任务板」中按席位认领与执行任务。
          </p>
          <div className="hex-template-grid">
            {HIVE_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className="hex-template-card"
                disabled={busy}
                onClick={() => void createFromTemplate(tpl.id)}
              >
                <strong>{tpl.label}</strong>
                <span>{tpl.subtitle}</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="hex-hive-grid">
          <aside className="hex-hive-left" aria-label="六角席位盘与实时检视">
            <HexHiveDial
              title={activeRoom.title}
              mode={viewMode}
              running={activeRoom.status === "running"}
              seats={activeRoom.seats}
              hoveredSeatId={hoveredSeatId}
              selectedSeatId={selectedSeatId}
              onHoverSeat={setHoveredSeatId}
              onSelectSeat={(sid) => setSelectedSeatId((prev) => (prev === sid ? null : sid))}
            />

            {inspectedSeat && (
              <div className="hex-inspector-card" aria-live="polite">
                <div className="hex-inspector-head">
                  <div>
                    <strong>{inspectedSeat.name}</strong>
                    <span className="hex-inspector-sub">
                      {HIVE_ROLE_META[inspectedSeat.role].label} · <code>{inspectedSeat.model}</code>
                    </span>
                  </div>
                  <Tag tone={HIVE_STATUS_META[inspectedSeat.status].tone}>
                    {HIVE_STATUS_META[inspectedSeat.status].label}
                  </Tag>
                </div>
                <p className="hex-inspector-persona">{inspectedSeat.persona}</p>
                <div className="hex-inspector-metrics">
                  <span>TTFT {inspectedSeat.ttftMs ? `${inspectedSeat.ttftMs} ms` : "—"}</span>
                  <span>
                    估算 {inspectedSeat.costUsd !== undefined ? `$${inspectedSeat.costUsd.toFixed(4)}` : "—"}
                  </span>
                </div>
                {inspectedSeat.lastSummary && (
                  <p className="hex-inspector-summary">{inspectedSeat.lastSummary}</p>
                )}
              </div>
            )}

            <div className="hex-roster-foot">
              <span className="hex-roster-hint">
                {selectedSeatId ? "已锁定单席过滤 · 再次点击取消" : "悬停六角席位即时检视 · 点击可按席位筛选"}
              </span>
              {rooms.length > 1 && (
                <Button
                  size="sm"
                  variant="quiet"
                  disabled={busy || activeRoom.status === "running"}
                  onClick={() => void handleDeleteRoom(activeRoom.id)}
                >
                  删除房间
                </Button>
              )}
            </div>
          </aside>

          <section className="hex-hive-right">
            {viewMode === "council" ? (
              <HiveCouncilPane
                totalMessages={activeRoom.messages.length}
                visibleMessages={visibleMessages}
                feedFilter={feedFilter}
                selectedSeatId={selectedSeatId}
                running={activeRoom.status === "running"}
                busy={busy}
                isMock={conn.mode === "mock"}
                prompt={prompt}
                onChangeFilter={setFeedFilter}
                onClearSeatFilter={() => setSelectedSeatId(null)}
                onHoverSeat={setHoveredSeatId}
                onChangePrompt={setPrompt}
                onRunRound={() => void handleRunRound()}
                onCancelRound={() => void handleCancelRound()}
              />
            ) : (
              <HiveTaskboardPane
                seats={activeRoom.seats}
                tasks={activeRoom.tasks}
                roomRunning={activeRoom.status === "running"}
                busy={busy}
                taskTitle={taskTitle}
                taskDetail={taskDetail}
                taskAssignee={taskAssignee}
                onChangeTitle={setTaskTitle}
                onChangeDetail={setTaskDetail}
                onChangeAssignee={setTaskAssignee}
                onCreateTask={() => void handleCreateTask()}
                onExecuteTask={(tid) => void handleExecuteTask(tid)}
                onHoverSeat={setHoveredSeatId}
              />
            )}
          </section>
        </div>
      )}
    </div>
  );
}
