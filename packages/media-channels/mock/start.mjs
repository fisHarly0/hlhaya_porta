import { startMediaMock } from './server.mjs';

const mock = await startMediaMock(['A', 'B']);
const mediaChannels = ['A', 'B'].map((id) => ({
  id,
  name: id === 'A' ? '本机模拟图像 A' : '本机模拟视频 B',
  kind: id === 'A' ? 'image' : 'video',
  driver: 'local-mock',
  endpointUrl: mock.endpoint(id),
  enabled: true,
  supportedModels: [id === 'A' ? 'mock-image' : 'mock-video'],
  capabilities: {
    supportsUpstreamIdempotencyKey: true,
    supportsQueryByIdempotencyKey: true,
    supportsRemoteCancel: false,
  },
}));
console.log('把以下 mediaChannels 配置加入 Core 启动配置，保持本窗口运行。');
console.log(JSON.stringify({ mediaChannels }, null, 2));
console.log('A 生成 PNG；B 使用已授权的首帧生成无声 AVI。Ctrl+C 关闭服务。');
console.log('模拟单仅保存在本进程中。重启后请使用新打印的端口。');

let closing;
function close() {
  if (!closing) closing = mock.close().then(() => console.log('本机模拟服务已关闭。'));
}
process.once('SIGINT', close);
process.once('SIGTERM', close);
if (process.platform === 'win32') process.once('SIGBREAK', close);
