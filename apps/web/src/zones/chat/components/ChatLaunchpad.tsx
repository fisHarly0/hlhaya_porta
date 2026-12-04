import { dispatchZoneAction } from "../../../shared/zone-bus";
import { Button, Icon } from "../../../ui";

export function ChatLaunchpad({
  isDesktop,
  starting,
  onPickAndStart,
  onStartPureChat,
}: {
  isDesktop: boolean;
  starting: boolean;
  onPickAndStart: () => void;
  onStartPureChat: () => void;
}) {
  return (
    <div className="chat-launchpad">
      <div className="chat-launchpad-inner">
        <h2 className="chat-launchpad-title">今天想推进什么工作？</h2>
        <p className="chat-launchpad-sub">
          在下方直接输入即可自动创建对话；如需读写代码或运行验证，可先绑定本地项目目录。
        </p>
        <div className="chat-launchpad-actions">
          {isDesktop && (
            <Button variant="primary" disabled={starting} onClick={onPickAndStart}>
              <Icon name="folder" size={14} />
              选择项目文件夹并开始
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
            配置中转与模型密钥
          </Button>
        </div>
      </div>
    </div>
  );
}
