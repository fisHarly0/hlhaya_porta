import type { HiveSeat, HiveTask } from "@hlhaya-porta/contracts";
import { Button, Tag } from "../../../ui";
import { HIVE_ROLE_META, HIVE_TASK_STATUS_META } from "./hivePresets";

interface HiveTaskboardPaneProps {
  seats: HiveSeat[];
  tasks: HiveTask[];
  roomRunning: boolean;
  busy: boolean;
  taskTitle: string;
  taskDetail: string;
  taskAssignee: string;
  onChangeTitle: (value: string) => void;
  onChangeDetail: (value: string) => void;
  onChangeAssignee: (value: string) => void;
  onCreateTask: () => void;
  onExecuteTask: (taskId: string) => void;
  onHoverSeat: (seatId: string | null) => void;
}

export function HiveTaskboardPane({
  seats,
  tasks,
  roomRunning,
  busy,
  taskTitle,
  taskDetail,
  taskAssignee,
  onChangeTitle,
  onChangeDetail,
  onChangeAssignee,
  onCreateTask,
  onExecuteTask,
  onHoverSeat,
}: HiveTaskboardPaneProps) {
  return (
    <div className="hex-taskboard">
      <div className="hex-task-create">
        <input
          className="ui-input"
          value={taskTitle}
          aria-label="蜂巢任务标题"
          placeholder="新建分工任务标题…"
          onChange={(e) => onChangeTitle(e.target.value)}
        />
        <div className="hex-task-create-row">
          <input
            className="ui-input"
            value={taskDetail}
            aria-label="蜂巢任务说明"
            placeholder="补充范围、验收标准或约束（可选）"
            onChange={(e) => onChangeDetail(e.target.value)}
          />
          <select
            className="ui-select"
            aria-label="指派蜂巢席位"
            value={taskAssignee}
            onChange={(e) => onChangeAssignee(e.target.value)}
          >
            <option value="">待认领</option>
            {seats.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({HIVE_ROLE_META[s.role].label})
              </option>
            ))}
          </select>
          <Button
            size="sm"
            variant="primary"
            disabled={!taskTitle.trim() || busy}
            onClick={onCreateTask}
          >
            添加任务
          </Button>
        </div>
      </div>

      <div className="hex-task-list">
        {tasks.length === 0 ? (
          <div className="hex-task-empty">
            暂无分工任务。可在上方新建任务并指派对应六角席位一键执行。
          </div>
        ) : (
          tasks.map((task) => {
            const seat = seats.find((s) => s.id === task.assigneeSeatId);
            const statusMeta = HIVE_TASK_STATUS_META[task.status];
            return (
              <article
                key={task.id}
                className={`hex-task-card is-${task.status}`}
                onMouseEnter={() => seat && onHoverSeat(seat.id)}
                onMouseLeave={() => seat && onHoverSeat(null)}
              >
                <div className="hex-task-head">
                  <div className="hex-task-title-wrap">
                    <strong>{task.title}</strong>
                    <Tag tone={statusMeta.tone}>{statusMeta.label}</Tag>
                  </div>
                  <div className="hex-task-controls">
                    {seat && <span className="hex-task-seat">{seat.name}</span>}
                    {task.status !== "done" && task.status !== "running" && (
                      <Button
                        size="sm"
                        variant="default"
                        disabled={roomRunning || busy}
                        onClick={() => onExecuteTask(task.id)}
                      >
                        认领并执行
                      </Button>
                    )}
                  </div>
                </div>
                {task.detail && <p className="hex-task-detail">{task.detail}</p>}
                {task.outputSummary && <div className="hex-task-output">{task.outputSummary}</div>}
              </article>
            );
          })
        )}
      </div>
    </div>
  );
}
