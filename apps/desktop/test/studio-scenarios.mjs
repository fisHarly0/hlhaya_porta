import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { sha } from './file-fixture.mjs';
import { studioPage } from './studio-page.mjs';

const q = JSON.stringify;
const name = 'storyboard.md';
const prompts = {
  cloud: '窗台的夜景',
  edit: '将窗上的雨滴改成斜线',
  comfy: '工作流雨滴',
  video: '镜头慢移向窗边',
  lost: '只核对这笔丢失的回执',
};
const save = (file, state) => fs.writeFile(file, JSON.stringify(state));
export async function exerciseStudios(page, dir, mode) {
  const { js, click, wait, input, text } = page;
  const file = path.join(dir, 'studio-state.json'),
    repo = path.join(dir, 'repo');
  const docSha = sha(await fs.readFile(path.join(repo, name)));
  let state = mode === 'studio-create' ? {} : JSON.parse(await fs.readFile(file, 'utf8'));
  if (mode === 'studio-create') {
    await click('中转路由');
    await input('[aria-label="渠道密钥"]', 'studio-window-token');
    await click('加密写入');
    await text('凭据已加密保存');
    await click('对话与谱系');
    await input('[aria-label="新会话工作区"]', repo);
    await click('新建');
    await wait('document.querySelector(".chat-header-title")?.innerText==="新会话 #1"');
    state.sid = (await js('window.porta.sessions()')).find((s) => s.workspacePath === repo).id;
  }
  const { sid } = state;
  const { fill, choose, zone, configure, submit, status, assetClick, detail, imported, rowClick } = studioPage(
    page,
    sid,
  );
  async function source() {
    await fill('文稿相对路径', name);
    await fill('起始行', '2');
    await fill('结束行', '3');
  }
  if (mode === 'studio-create') {
    await zone('image');
    const reference = await imported();
    assert.equal(reference.sha256, sha(await fs.readFile(path.join(repo, 'reference.png'))));
    await configure('image', 'image', 'image-model', prompts.cloud, { response_format: 'b64_json' });
    await source();
    const cloud = await status((await submit('image', prompts.cloud, docSha)).id, 'completed');
    const cloudAsset = await detail(cloud.assets[0].id);
    assert.equal(cloudAsset.source.sha256, docSha);
    assert.equal(cloudAsset.source.startLine, 2);
    assert.equal(cloudAsset.source.endLine, 3);
    assert.equal(cloudAsset.revisedPrompt, 'upstream revision');
    assert.equal(cloudAsset.reportedModel, 'reported-img');
    assert.equal(cloudAsset.actualSeed, 41);
    await wait(
      '!!document.querySelector(' +
        q('[data-preview-sha="' + cloudAsset.sha256 + '"] img') +
        ')?.naturalWidth || document.querySelector("img[data-preview-sha]")?.naturalWidth>0',
    );
    await fill('生成提示词', prompts.edit);
    await choose('参考图', cloudAsset.id);
    await choose('蒙版', reference.id);
    const edited = await status((await submit('image', prompts.edit, docSha)).id, 'completed');
    const checked = await detail(edited.assets[0].id);
    assert.deepEqual(
      checked.parentRefs.map((r) => [r.role, r.assetId]),
      [
        ['style_ref', cloudAsset.id],
        ['mask', reference.id],
      ],
    );
    await choose('参考图', '');
    await choose('蒙版', '');
    await configure('image', 'comfy', 'image-model', prompts.comfy, { steps: 9 });
    await choose('工作流模板', 'host-graph');
    await fill('配方 Seed', 73);
    await source();
    await click('收起高级项');
    await wait('document.getElementById("studio-advanced-image")?.hidden && !document.querySelector(\'[aria-label="配方 Seed"]\').checkVisibility()');
    await click('高级参数');
    await wait('document.querySelector(\'[aria-label="配方 Seed"]\')?.checkVisibility()');
    assert.equal(await js('document.querySelector(\'[aria-label="配方 Seed"]\').value'), '73');
    assert.equal(await js('document.querySelector(\'[aria-label="文稿相对路径"]\').value'), name);
    const comfy = await status((await submit('image', prompts.comfy, docSha)).id, 'completed');
    const workflow = await detail(comfy.assets[0].id);
    assert.equal(workflow.source.sha256, docSha);
    assert.equal(workflow.recipe.seed, 73);
    assert.equal(workflow.workflowSha256, sha(workflow.recipe.workflowSnapshotJson));
    await wait(
      'document.querySelector(\'[aria-label="资产配方与血缘"]\')?.dataset.workflowSha===' +
        q(workflow.workflowSha256),
    );
    await assetClick(cloudAsset.id, '送入视频首帧');
    await wait('Boolean(document.querySelector(\'[data-studio-kind="video"]\'))');
    await wait('document.querySelector(\'[aria-label="首帧"]\')?.value===' + q(cloudAsset.id));
    await configure('video', 'video', 'video-model', prompts.video, { durationSec: 3 });
    await source();
    const video = await status((await submit('video', prompts.video, docSha)).id, 'running');
    assert.ok(video.remoteTaskId);
    await wait(
      'document.querySelector(' +
        q('[data-studio-job="' + video.id + '"]') +
        ')?.dataset.jobStatus==="running"',
    );
    state = {
      sid,
      docSha,
      imageId: cloudAsset.id,
      pngSha: cloudAsset.sha256,
      comfyId: workflow.id,
      workflowSha: workflow.workflowSha256,
      videoId: video.id,
      remoteId: video.remoteTaskId,
    };
    await save(file, state);
    console.log('STUDIO_MEDIA ' + JSON.stringify(state));
  } else if (mode === 'studio-recover') {
    await zone('video');
    const restored = await status(state.videoId, 'completed');
    assert.equal(restored.remoteTaskId, state.remoteId);
    const clip = await detail(restored.assets[0].id);
    assert.ok(
      clip.parentRefs.some(
        (r) => r.role === 'first_frame' && r.assetId === state.imageId && r.expectedSha256 === state.pngSha,
      ),
    );
    assert.equal(clip.source.sha256, state.docSha);
    const pixels =
      'Array.from(document.querySelector("canvas[data-avi-frame]").getContext("2d").getImageData(0,0,1,1).data).join(",")';
    await wait(pixels + '==="33,22,11,255"', 'AVI 首帧像素');
    await click('播放');
    await wait(
      'document.querySelector("canvas").dataset.aviFrame==="1" && ' + pixels + '==="33,22,28,255"',
      'AVI 第二帧像素与时序',
    );
    await configure('video', 'video', 'video-model', prompts.lost, { durationSec: 3 });
    await choose('首帧', state.imageId);
    await source();
    const uncertain = await status((await submit('video', prompts.lost, docSha)).id, 'submit_uncertain');
    assert.ok(!uncertain.remoteTaskId);
    state.lostId = uncertain.id;
    state.videoSha = clip.sha256;
    await save(file, state);
    console.log(
      'STUDIO_RECOVERY ' +
        JSON.stringify({
          original: restored.remoteTaskId,
          hash: clip.sha256,
          uncertain: state.lostId,
          firstFrame: clip.parentRefs[0].expectedSha256,
        }),
    );
  } else {
    await zone('video');
    await status(state.lostId, 'submit_uncertain');
    await rowClick('[data-studio-job="' + state.lostId + '"]', '查看任务');
    await click('按原单查回');
    const known = await status(state.lostId, 'completed');
    assert.equal(known.remoteTaskId, 'job-2');
    assert.equal(known.assets[0].sha256, state.videoSha);
    await zone('image');
    await assetClick(state.comfyId, '重新生成');
    await fill('配方 Seed', 97);
    await click('预览外发内容');
    const drift = (k) => 'document.querySelector(' + q('[data-drift-kind="' + k + '"]') + ')?.textContent';
    await wait(
      drift('doc_changed') +
        '?.includes(' +
        q(state.docSha) +
        ') && ' +
        drift('doc_changed') +
        '?.includes(' +
        q(docSha) +
        ')',
      '旧、新分镜 SHA 完整可见',
    );
    await wait(
      drift('seed_changed') + '?.includes("73") && ' + drift('seed_changed') + '?.includes("97")',
      '旧、新 seed 明示',
    );
    const original = await js('window.porta.studioAsset(' + q(sid) + ',' + q(state.comfyId) + ')');
    assert.equal(original.source.sha256, state.docSha);
    assert.equal(original.recipe.seed, 73);
    console.log(
      'STUDIO_DRIFT ' +
        JSON.stringify({
          old: state.docSha,
          current: docSha,
          oldSeed: 73,
          newSeed: 97,
          remoteTask: known.remoteTaskId,
        }),
    );
  }
  console.log('STUDIO_WINDOW_OK');
}
