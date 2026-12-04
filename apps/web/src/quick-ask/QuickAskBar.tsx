import { useEffect, useMemo, useRef, useState } from 'react';
import { portaClient, type DaemonConnectionConfig } from '../shared/daemon-client';
import { remoteBridgeClient } from '../shared/remote-bridge-client';
import { BrandMark, Button, RichText, Tag } from '../ui';
import { useAvailableModels } from '../zones/chat/hooks/useAvailableModels';
import './quick-ask.css';

export function QuickAskBar({ conn }: { conn: DaemonConnectionConfig }) {
  const bridgeApi = useMemo(() => remoteBridgeClient(conn), [conn]);
  const [selectedModel, setSelectedModel] = useState('gpt-5.4');
  const modelChoices = useAvailableModels(conn, selectedModel, setSelectedModel);
  const [sessionId, setSessionId] = useState('');
  const [prompt, setPrompt] = useState('');
  const [answer, setAnswer] = useState('');
  const [status, setStatus] = useState<'idle' | 'running' | 'completed' | 'error'>('idle');
  const [error, setError] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  async function sendQuickTurn() {
    const trimmed = prompt.trim();
    if (!trimmed || status === 'running') return;
    setError('');
    setPrompt('');
    setAnswer('');
    setStatus('running');
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      let sid = sessionId;
      if (!sid) {
        const created = await portaClient.createSession(conn, {
          title: `速问 · ${trimmed.slice(0, 24)}`,
          model: selectedModel,
        });
        sid = created.id;
        setSessionId(sid);
      }

      const accepted = await portaClient.createTurn(conn, sid, {
        clientTurnId: crypto.randomUUID(),
        text: trimmed,
        model: selectedModel,
      });

      const runId = accepted.run.runId;
      let streamed = '';
      await portaClient
        .subscribeRunEvents(
          conn,
          runId,
          (ev) => {
            if (ev.type === 'text_delta') {
              streamed += ev.delta;
              setAnswer(streamed);
            }
          },
          ctrl.signal,
        )
        .catch(() => {});

      if (!ctrl.signal.aborted) {
        const detail = await portaClient.fetchSession(conn, sid);
        const lastAssistant = [...detail.messages].reverse().find((m) => m.role === 'assistant');
        const fullText =
          lastAssistant?.parts
            .filter((p) => p.type === 'text')
            .map((p) => p.text)
            .join('') ?? streamed;
        if (fullText) setAnswer(fullText);
        setStatus('completed');
      }
    } catch (e) {
      if (!ctrl.signal.aborted) {
        setStatus('error');
        setError(String(e));
      }
    }
  }

  return (
    <main className="quick-ask-shell" data-quick-ask="1" aria-label="速问悬浮小窗">
      <header className="quick-ask-head">
        <div className="quick-ask-brand">
          <BrandMark size={18} />
          <span>速问小窗</span>
          <Tag tone={status === 'running' ? 'warn' : status === 'completed' ? 'ok' : 'neutral'}>
            {status}
          </Tag>
        </div>
        <div className="quick-ask-controls">
          <select
            className="ui-select"
            aria-label="速问模型"
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
          >
            {modelChoices.groups.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
            {modelChoices.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          {sessionId && (
            <Button
              size="sm"
              variant="primary"
              onClick={() => void bridgeApi.expandQuickAskSession(sessionId)}
            >
              在主工作台展开完整会话
            </Button>
          )}
        </div>
      </header>

      {error && <p role="alert">{error}</p>}

      <section className="quick-ask-answer" aria-label="速问回答">
        {answer ? (
          <RichText text={answer} />
        ) : (
          <p className="quick-ask-placeholder">
            {status === 'running'
              ? '正在思考并流式返回…'
              : '输入问题按 Enter 立即发起速问，可随时转入主工作台继续深聊。'}
          </p>
        )}
      </section>

      <div className="quick-ask-composer">
        <textarea
          aria-label="速问输入框"
          placeholder="输入问题，Enter 发送（Shift+Enter 换行）…"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && !e.shiftKey && !e.altKey) {
              e.preventDefault();
              void sendQuickTurn();
            }
          }}
        />
        <Button
          size="sm"
          variant="primary"
          disabled={!prompt.trim() || status === 'running'}
          onClick={() => void sendQuickTurn()}
        >
          发送
        </Button>
      </div>
    </main>
  );
}
