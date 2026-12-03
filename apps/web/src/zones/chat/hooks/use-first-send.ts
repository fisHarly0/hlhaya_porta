import { useRef, useState } from "react";

// 首次发送先建会话，再取得有会话 ID 的提交回执。这段时间里 Enter 和按钮共用同一把锁。
export function useFirstSend() {
  const lock = useRef(false);
  const [starting, setStarting] = useState(false);

  async function submit(empty: boolean, send: () => Promise<void>) {
    if (lock.current) return;
    if (!empty) return send();
    lock.current = true;
    setStarting(true);
    try {
      await send();
    } finally {
      lock.current = false;
      setStarting(false);
    }
  }

  return { starting, submit };
}
