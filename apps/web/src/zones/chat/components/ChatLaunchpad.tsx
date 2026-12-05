import { dispatchZoneAction } from "../../../shared/zone-bus";
import { Button, Icon } from "../../../ui";
import type { TavernCardPreset } from "../tavern/tavernTypes";

export function ChatLaunchpad({
  isDesktop,
  starting,
  isTavern = false,
  activePreset,
  onPickAndStart,
  onStartPureChat,
  onOpenTavernSheet,
  onStartTavernGreeting,
}: {
  isDesktop: boolean;
  starting: boolean;
  isTavern?: boolean;
  activePreset?: TavernCardPreset;
  onPickAndStart: () => void;
  onStartPureChat: () => void;
  onOpenTavernSheet?: () => void;
  onStartTavernGreeting?: () => void;
}) {
  if (isTavern && activePreset) {
    return (
      <div className="chat-launchpad">
        <div className="chat-launchpad-inner">
          <h2 className="chat-launchpad-title">{activePreset.name}</h2>
          <p className="chat-launchpad-sub">{activePreset.tagline}</p>
          <div className="chat-launchpad-actions">
            {onStartTavernGreeting && (
              <Button variant="primary" disabled={starting} onClick={onStartTavernGreeting}>
                <Icon name="sparkles" size={14} />
                展开序幕开场白
              </Button>
            )}
            {onOpenTavernSheet && (
              <Button disabled={starting} onClick={onOpenTavernSheet}>
                <Icon name="book" size={14} />
                角色与世界书 ({activePreset.lorebook.length})
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="chat-launchpad">
      <div className="chat-launchpad-inner">
        <h2 className="chat-launchpad-title">今天想推进什么？</h2>
        <p className="chat-launchpad-sub">
          直接在下方输入即可开始；如需读写本地代码或运行检查，可先选择项目文件夹。
        </p>
        <div className="chat-launchpad-actions">
          {isDesktop && (
            <Button variant="primary" disabled={starting} onClick={onPickAndStart}>
              <Icon name="folder" size={14} />
              选择项目文件夹
            </Button>
          )}
          <Button disabled={starting} onClick={onStartPureChat}>
            <Icon name="plus" size={14} />
            开启纯对话
          </Button>
          <Button
            variant="quiet"
            onClick={() => dispatchZoneAction({ type: "switch_zone", target: "relay-hub" })}
          >
            配置中转渠道
          </Button>
        </div>
      </div>
    </div>
  );
}
