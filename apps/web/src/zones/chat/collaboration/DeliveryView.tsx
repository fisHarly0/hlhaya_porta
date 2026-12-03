import { useEffect, useState } from 'react';
import type { GitCommitDetail } from '@hlhaya-porta/contracts';
import { GitPatchView } from '../../../shared/GitPatchView';
import { Button } from '../../../ui';
export function DeliveryView({
  sha,
  load,
  onClose,
}: {
  sha: string;
  load(): Promise<GitCommitDetail>;
  onClose(): void;
}) {
  const [result, setResult] = useState<{ value?: GitCommitDetail; error?: string }>({});
  useEffect(() => {
    let active = true;
    setResult({});
    load()
      .then((value) => {
        if (value.node.sha !== sha) throw Error('交付提交与请求指纹不符');
        if (active) setResult({ value });
      })
      .catch((e) => {
        if (active) setResult({ error: String(e) });
      });
    return () => {
      active = false;
    };
  }, [sha, load]);
  const commit = result.value;
  return (
    <section aria-label="交付提交详情" data-commit-sha={commit?.node.sha} className="team-delivery">
      <header className="native-inline">
        <h4>交付提交</h4>
        <Button size="sm" onClick={onClose}>
          关闭提交详情
        </Button>
      </header>
      {!commit && !result.error && <p role="status">正在读取提交…</p>}
      {result.error && <p role="alert">{result.error}</p>}
      {commit && (
        <>
          <p>
            {commit.node.subject} · {commit.node.authorName}
          </p>
          <code>{commit.node.sha}</code>
          {commit.body && <p>{commit.body}</p>}
          {commit.files.map((f) => (
            <details key={f.path}>
              <summary>
                {f.path} · +{f.additions} −{f.deletions}
              </summary>
              <GitPatchView label={f.path} patch={f.patch} />
            </details>
          ))}
        </>
      )}
    </section>
  );
}
