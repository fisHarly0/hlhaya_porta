import type {
  NativeCatalog,
  NativeCapability,
  NativeMaterial,
  NativeStep,
  NativeTaskSpec,
} from '@hlhaya-porta/contracts';

export function firstStep(catalog: NativeCatalog, capability: NativeCapability): NativeStep {
  const target = catalog.targets.find((t) => t.capability === capability && t.channelId !== 'codex-app-server');
  return {
    id: capability,
    capability,
    targets: target ? [{ channelId: target.channelId, model: target.model }] : [],
    materials: [],
    maxCalls: capability === 'code' || capability === 'review' ? 2 : 1,
    ...(capability === 'image' ? { width: 512, height: 512 } : capability === 'video' ? { seconds: 5 } : {}),
  };
}
export function initialSpec(catalog: NativeCatalog, sessionId: string, template = 'code'): NativeTaskSpec {
  const steps: NativeCapability[] =
    template === 'media'
      ? ['image', 'video']
      : template === 'image'
        ? ['image']
        : template === 'video'
          ? ['video']
          : ['code', 'review'];
  return {
    requestId: crypto.randomUUID(),
    sessionId,
    instruction: '',
    writableDirs: [],
    contractPaths: [],
    checks: [],
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    maxCalls: template === 'code' ? 4 : steps.length,
    steps: steps.map((k) => firstStep(catalog, k)),
  };
}
export const capabilityName = { code: '代码修改', review: '只读复核', image: '生图', video: '视频' };
export const actorName = (step: NativeStep) => (step.capability === 'review' ? '独立只读复核位' : '受管执行位');
export function materialName(m: NativeMaterial) {
  switch (m.kind) {
    case 'file':
      return m.path + ' · ' + m.expectedSha256;
    case 'selection':
      return m.path + ' L' + m.startLine + '–' + m.endLine + ' · ' + m.expectedSha256;
    case 'asset':
      return '已有首帧 ' + m.assetId + ' · ' + m.expectedSha256;
    case 'output':
      return '首帧来自 ' + m.sourceStepId + ' 的本次成功产物';
    case 'diff':
      return m.sourceStepId + ' 的变更 Diff';
    case 'check':
      return m.sourceStepId + ' 的检查摘要';
  }
}
