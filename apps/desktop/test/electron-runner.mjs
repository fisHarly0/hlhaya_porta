import { isolateDiagnosticPicker } from './phase3-diagnostic-picker.mjs';
import { app, BrowserWindow, dialog, Tray } from 'electron';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
let trayMenu;
const setTrayMenu = Tray.prototype.setContextMenu;
Tray.prototype.setContextMenu = function (menu) {
  trayMenu = menu;
  return setTrayMenu.call(this, menu);
};
const fork = childProcess.fork;
const coreChildren = [];
childProcess.fork = (...args) => {
  const child = fork(...args);
  coreChildren.push(child.pid);
  if (process.env.PORTA_INTEGRATION === 'phase3-cli-switch') {
    const start = Date.now();
    let ready = false;
    child.on('message', (m) => {
      if (m?.type === 'ready') {
        ready = true;
        console.log('CLI_CORE_READY_MS ' + (Date.now() - start));
      }
    });
    child.once('exit', (code, signal) => {
      if (!ready) console.error('CLI_CORE_EXIT_BEFORE_READY',Date.now()-start,code,signal);
    });
  }
  return child;
};
syncBuiltinESMExports();
import { setTimeout as delay } from 'node:timers/promises';
import { driver } from './page-driver.mjs';
const dir = process.env.PORTA_FIXTURE_DIR;
app.setPath('appData', process.env.PORTA_INTEGRATION === 'phase4-015' ? process.env.APPDATA : dir);
const checkSaveDialogs = process.env.PORTA_INTEGRATION === 'phase3-diagnostics' ? isolateDiagnosticPicker(app, dialog, dir) : undefined;
app.setPath('userData', path.join(dir, 'electron-user'));
app.setPath('sessionData', app.getPath('userData'));
app.commandLine.appendSwitch('disable-gpu');
if (process.env.PORTA_INTEGRATION?.startsWith('phase4-013-') && process.env.PORTA_INTEGRATION !== 'phase4-013-explicit')
  delete process.env.HLHAYA_PORTA_CONFIG;
else process.env.HLHAYA_PORTA_CONFIG = path.join(dir, 'config.json');
const nativeFetch = globalThis.fetch;
const streams = new Map();
const faults = { gitDetail: 0, gitPages: [] };
dialog.showErrorBox = (title, body) => console.error('HOST_STARTUP_ERROR', title, body);
let opened = 0;
globalThis.fetch = async (url, options) => {
  if (String(url).startsWith('https://api.hlhaya.cn/')) {
    assert.equal(options.headers.Authorization, 'Bearer mock-personal-only');
    assert.equal(options.redirect, 'error');
    const route = new URL(url);
    if (route.pathname === '/v1/models') return Response.json({data:[{id:'test-a'}]});
    if (route.pathname === '/v1/usage') {
      const end = Date.parse(route.searchParams.get('end_date'));
      const daily_usage = Array.from({length:90},(_,i)=>{
        const raw = (i*13+9)%23;
        const requests = raw < 8 ? 0 : raw;
        return { date:new Date(end-i*86400000).toISOString().slice(0,10),
          requests,total_tokens:requests*524,actual_cost:requests*.01 };
      });
      const total = {requests:881,total_tokens:461644,actual_cost:8.81};
      return Response.json({mode:'unrestricted',balance:18.5,usage:{total},daily_usage,
        model_stats:[{model:'test-a',...total}]});
    }
    assert.equal(route.pathname, '/v1/chat/completions');
    assert.deepEqual(JSON.parse(options.body).messages,[{role:'user',content:'private-a'}]);
    return Response.json({choices:[{message:{content:'personal response'}}]});
  }
  if (
    String(url).endsWith('/listDirectory') &&
    faults.pauseDirectory &&
    JSON.parse(options.body).relativePath === 'many'
  ) {
    const response = await nativeFetch(url, options);
    const pause = faults.pauseDirectory;
    delete faults.pauseDirectory;
    await pause();
    return response;
  }
  if (String(url).includes('/git/history')) faults.gitPages.push(new URL(url).searchParams.get('cursor'));
  if (String(url).includes('/git/commits/') && faults.gitDetail > 0) {
    faults.gitDetail--;
    console.log('TEST_FAULT git detail transport');
    return nativeFetch(url, { ...options, signal: AbortSignal.abort() });
  }
  if (!String(url).endsWith('/events')) return nativeFetch(url, options);
  const id = ++opened,
    ctrl = new AbortController();
  const signal = AbortSignal.any([options.signal, ctrl.signal]);
  streams.set(id, ctrl);
  signal.addEventListener('abort', () => streams.delete(id), { once: true });
  return nativeFetch(url, { ...options, signal });
};
app.on('web-contents-created', (_e, w) => {
  w.on('console-message', (e) => {
    if (e.level === 'error') console.error('RENDER_ERROR', e.message);
  });
  w.on('did-fail-load', (_e, code, desc) => console.error('LOAD_ERROR', code, desc));
});
async function run() {
  await import(pathToFileURL(process.env.PORTA_SHELL_ENTRY).href);
  await app.whenReady();
  let win;
  for (let i = 0; i < 700; i++) {
    win = BrowserWindow.getAllWindows()[0];
    if (win?.webContents.getURL().endsWith('/index.html')) break;
    await delay(50);
  }
  assert.ok(win, '正式入口未创建窗口');
  const page = driver(win);
  await page.ready();
  const processes = new Set(app.getAppMetrics().map((m) => m.pid));
  assert.equal(coreChildren.length, 1);
  for (const pid of coreChildren) processes.add(pid);
  win.webContents.on('did-finish-load', () => {
    for (const metric of app.getAppMetrics()) processes.add(metric.pid);
  });
  if (process.env.PORTA_INTEGRATION === 'phase4-034') {
    const { exerciseEditorAndTerminal } = await import('./e2e-034-scenarios.mjs');
    await exerciseEditorAndTerminal(page, win, dir);
    console.log('STAGE_034_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'phase5-035') {
    const { exerciseTavernSwipeAndArenaSse } = await import('./e2e-035-scenarios.mjs');
    await exerciseTavernSwipeAndArenaSse(page, dir);
    console.log('STAGE_035_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'phase5-031') {
    const { exerciseArenaLorebookAndV3 } = await import('./phase5-031-scenarios.mjs');
    await exerciseArenaLorebookAndV3(page, dir);
  } else if (process.env.PORTA_INTEGRATION === 'phase5-030') {
    const { exerciseHyperFramesAndTweaks } = await import('./phase5-030-scenarios.mjs');
    await exerciseHyperFramesAndTweaks(page, dir);
  } else if (process.env.PORTA_INTEGRATION === 'phase5-029') {
    const { exercisePersonaTimelineAndFfmpeg } = await import('./phase5-029-scenarios.mjs');
    await exercisePersonaTimelineAndFfmpeg(page, dir);
  } else if (process.env.PORTA_INTEGRATION === 'phase5-028') {
    const { exerciseInfiniteCanvasAndMcp } = await import('./phase5-028-scenarios.mjs');
    await exerciseInfiniteCanvasAndMcp(page, dir, processes);
    console.log('CANVAS_028_E2E_OK');
  } else if (process.env.PORTA_INTEGRATION === 'phase5-027') {
    const { exerciseStudioDragAndGalleryV3 } = await import('./phase5-027-scenarios.mjs');
    await exerciseStudioDragAndGalleryV3(page, dir);
    console.log('STUDIO_V3_DRAG_GALLERY_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'phase5-025') {
    const { exerciseMinimalistThemeAndTavern } = await import('./phase5-025-scenarios.mjs');
    await exerciseMinimalistThemeAndTavern(page);
    console.log('MINIMALIST_TAVERN_WINDOW_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'phase4-024') {
    const { exercisePerfAndPolish } = await import('./phase4-perf-polish-scenarios.mjs');
    await exercisePerfAndPolish(page);
    console.log('PERF_POLISH_WINDOW_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'phase4-supershell-bridge') {
    const { exerciseSupershellAndBridge } = await import('./phase4-supershell-bridge-scenarios.mjs');
    await exerciseSupershellAndBridge(page, win, dir, () => trayMenu, BrowserWindow, driver, processes);
    console.log('SUPERSHELL_BRIDGE_WINDOW_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'phase4-pipelines-eval') {
    const { exercisePipelinesAndEval } = await import('./phase4-pipelines-eval-scenarios.mjs');
    await exercisePipelinesAndEval(page, dir);
    console.log('PIPELINES_EVAL_WINDOW_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'phase4-019') {
    const { exerciseMultimodalAndArtifacts } = await import('./phase4-multimodal-artifacts-scenarios.mjs');
    await exerciseMultimodalAndArtifacts(page, win, dir);
    console.log('MULTIMODAL_ARTIFACTS_WINDOW_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'phase4-018') {
    const { exerciseCheckRunner } = await import('./phase4-check-runner-scenarios.mjs');
    await exerciseCheckRunner(page, win, dir);
    console.log('CHECK_RUNNER_WINDOW_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'phase4-017') {
    const { exerciseContextAndChangeset } = await import('./phase4-context-changeset-scenarios.mjs');
    await exerciseContextAndChangeset(page, win, dir);
    console.log('CONTEXT_CHANGESET_WINDOW_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'phase4-016') {
    const { exerciseWorkbenchPro } = await import('./phase4-workbench-pro-scenarios.mjs');
    await exerciseWorkbenchPro(page, win, dir);
    console.log('WORKBENCH_PRO_WINDOW_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'phase4-knowledge-vault') {
    const { exerciseKnowledgeVault } = await import('./phase4-knowledge-vault-scenarios.mjs');
    await exerciseKnowledgeVault(page, dir);
    console.log('KNOWLEDGE_VAULT_WINDOW_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'phase4-studio-v2') {
    const { exerciseStudioV2 } = await import('./phase4-studio-v2-scenarios.mjs');
    await exerciseStudioV2(page, dir);
    console.log('STUDIO_V2_WINDOW_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'phase4-015') {
    const { exerciseMcpConfig } = await import('./phase4-mcp-scenarios.mjs');
    await exerciseMcpConfig(page, dir, processes);
    console.log('MCP_CONFIG_WINDOW_PASS');
  } else if (process.env.PORTA_INTEGRATION?.startsWith('phase4-014-')) {
    const { exerciseFinance } = await import('./phase4-budget-scenarios.mjs');
    await exerciseFinance(page, win, dir, process.env.PORTA_INTEGRATION.endsWith('reopen'));
    console.log('BUDGET_WINDOW_PASS');
  } else if (process.env.PORTA_INTEGRATION?.startsWith('phase4-013-')) {
    const { exerciseZeroConfig } = await import('./phase4-zero-config-scenarios.mjs');
    await exerciseZeroConfig(page, win, dir, process.env.PORTA_INTEGRATION.slice('phase4-013-'.length));
    console.log('ZERO_CONFIG_WINDOW_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'phase3-diagnostics') {
    const { exerciseDiagnostics } = await import('./phase3-diagnostics-scenarios.mjs');
    await exerciseDiagnostics(page, win, dir);
    checkSaveDialogs();
    console.log('DIAGNOSTICS_WINDOW_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'phase3-schedules') {
    const { exerciseSchedules } = await import('./phase3-schedule-scenarios.mjs');
    await exerciseSchedules(page, dir, () => trayMenu?.items[0]?.label);
    console.log('SCHEDULE_WINDOW_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'phase3-engine') {
    const { exerciseEngine } = await import('./phase3-engine-scenarios.mjs');
    const reopen = () => {
      const open = trayMenu.items.find((item) => item.label === '打开');
      assert.ok(open);
      open.click(open, win);
    };
    await exerciseEngine(page, dir, win, reopen);
    console.log('ENGINE_WINDOW_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'phase3-engine-reopen') {
    const { checkEngineRecovery } = await import('./phase3-engine-scenarios.mjs');
    await checkEngineRecovery(page, dir);
    console.log('ENGINE_RECOVERY_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'phase3-cli-switch') {
    const { exerciseCliSwitch } = await import('./phase3-cli-switch-scenarios.mjs');
    await exerciseCliSwitch(page, win, dir);
    console.log('CLI_SWITCH_WINDOW_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'phase3-switchboard') {
    const { exerciseSwitchboard } = await import('./phase3-switchboard-scenarios.mjs');
    await exerciseSwitchboard(page, dir);
    console.log('SWITCHBOARD_WINDOW_PASS');
  } else if (process.env.PORTA_INTEGRATION === 'ext-insights') {
    const { exerciseInsights } = await import('./insights-scenarios.mjs');
    await exerciseInsights(page, dir, processes);
  } else if (process.env.PORTA_INTEGRATION?.startsWith('studio-')) {
    const { exerciseStudios } = await import('./studio-scenarios.mjs');
    await exerciseStudios(page, dir, process.env.PORTA_INTEGRATION);
  } else if (/^(?:native|team)-/.test(process.env.PORTA_INTEGRATION ?? '')) {
    const exercise = process.env.PORTA_INTEGRATION.startsWith('team-')
      ? (await import('./team-scenarios.mjs')).exerciseTeam
      : (await import('./native-scenarios.mjs')).exerciseCollaboration;
    const open = () => {const item=trayMenu.items.find(i=>i.label==='打开'); item.click(item,win);};
    await exercise(page, win, dir, process.env.PORTA_INTEGRATION, open, processes);
  } else if (process.env.PORTA_INTEGRATION === 'files') {
    const { exerciseFiles } = await import('./file-scenarios.mjs');
    await exerciseFiles(page, win, dir, faults);
  } else if (process.env.PORTA_INTEGRATION === '1') {
    app.once('window-all-closed', () => {}); // 销毁窗口后仍能验证托盘退出时的清理。
    const { exercise } = await import('./workbench-scenarios.mjs');
    await exercise(page, win, { streams, opened: () => opened, dir, faults });
  } else {
    assert.equal(await page.js('typeof window.require'), 'undefined');
    assert.deepEqual(
      (await page.js('Object.keys(window.porta)')).sort(),
      'plaza personal desktopUpdate status pickWorkspace saveCredential createSession turn run cancel sessions sessionTree sessionDetail forkSession listQueue enqueue queueAction getApproval decideApproval gitHistory gitCommit subscribeRunEvents listWorkspaces listDirectory readText saveText workingDiff fileChanges undoFile restoreFile previewRestore collaborationCatalog collaborationCreate collaborationList collaborationTask collaborationAction collaborationOverview teamCreate teamDetail teamAction teamDelivery studioCatalog studioPreview studioSubmit studioJobs studioJob studioAssets studioAsset studioJobAction studioImport studioBytes workspaceMemory changeMemory routingStatus switchRouting relayUsage channelBalance extensionsState setExtensionSafeMode setMcpServer setWorkspaceSkill searchExtensionTools workspaceAoci switchboardState switchboardCopyTemplate switchboardPreviewImport switchboardDiscardImport switchboardConfirmImport switchboardAdd switchboardDiscover switchboardSyncModels switchboardProbeMagpie switchboardSaveGroup switchboardUnrest switchboardRotate switchboardPreviewCli switchboardApplyCli switchboardSaveProfile switchboardPreviewProfile engineStatus schedules createSchedule scheduleAction scheduleProposal exportDiagnostics exportSupportBundle'
        .concat(' engineSettings engineRescan engineSave customChannelSave customChannelEnabled customChannelDelete customChannelProbe switchBudget switchBudgetChange switchBundleExport switchBundlePreview switchBundleApply mcpLaunch copyMcpConfig sessionAction trashedSessions searchSessions compactSession compareBranches searchWorkspaceFiles searchWorkspaceSymbols findWorkspaceReferences workspaceDiagnostics readGitContext promptTemplates savePromptTemplates previewRewind executeRewind uploadChatImage readChatImage prepareChatDocument workspaceChecks saveWorkspaceCheckProfile deleteWorkspaceCheckProfile startWorkspaceCheck getWorkspaceCheckRun cancelWorkspaceCheckRun handoffWorkspaceCheckFailure startWorkspaceTerminal writeWorkspaceCheckStdin subscribeCheckRunEvents studioUploadMask studioStoryboard studioSaveStoryboard studioExportStoryboard startAssetDrag studioComfyInspect studioComfyPreflight studioComfyFree studioComfyInterrupt studioComfyRecipes studioComfySaveRecipe studioCanvasRead studioCanvasApply studioCanvasGenerateNode personaList personaSave personaRemove studioOmniCompile studioExtractTailFrame studioIngestAudio studioRenderTimeline sessionDesignContract toggleSessionDesignContract studioRenderHyperFrames arenaList arenaStart arenaWait arenaSelectWinner subscribeArenaEvents editSessionMessage swipeSessionMessage relayCacheSavings knowledgeState knowledgeSaveConfig knowledgeSync knowledgeQuery knowledgeImportUrl pipelineList pipelineGet pipelineStart pipelineCancel hiveList hiveCreate hiveGet hiveDelete hiveRunRound hiveCancelRound hiveCreateTask hiveUpdateTask hiveExecuteTask evalList evalRun remoteBridgeState remoteBridgeSaveConfig remoteBridgeSaveToken remoteBridgeCreatePairCode remoteBridgeUnpair remoteBridgePollOnce openQuickAsk expandQuickAskSession')
        .split(' ')
        .sort(),
    );
    await assert.rejects(page.js("window.porta.saveCredential('unlisted','fixture')"));
    if (process.env.PORTA_FIXTURE_SECRET) {
      await page.js('document.querySelector("button[aria-label=个人记录]").click()');
      await page.wait('document.querySelectorAll(".pr-grid button").length===31');
      await page.click('hlhaya');
      await page.input('.pr-auth input','mock-personal-only');
      await page.click('授权并查看');
      await page.wait('document.querySelectorAll(".pr-grid button").length===90');
      await page.text('18.50 USD');
      await page.text('461,644');
      await page.click('打开官方对话');
      await page.input('dialog.personal textarea','private-a');
      await page.click('发送',true);
      await page.text('personal response');
      await page.click('退出授权');
      await page.wait('document.querySelector(".pr-auth input")?.value===""');
      assert.equal(await page.js('document.body.innerText.includes("personal response")'), false);
      assert.equal(await page.js('JSON.stringify(localStorage).includes("mock-personal-only")'), false);
      await page.js('document.querySelector("button[aria-label=关闭个人记录]").click()');
      await page.click('中转路由');
      await page.input('input[aria-label="渠道密钥"]', process.env.PORTA_FIXTURE_SECRET);
      await page.click('加密写入');
      await page.text('凭据已加密保存');
      assert.equal(await page.js('document.querySelector("input[type=password]").value'), '');
      await page.click('对话与谱系');
    }
    const existing = (await page.js('window.porta.sessions()')).length;
    await page.click('新建');
    await page.wait(
      'document.querySelector(".chat-header-title")?.innerText === ' +
        JSON.stringify('新会话 #' + (existing + 1)),
    );
    await page.send('desktop smoke');
    await page.wait('document.querySelector(".chat-header-actions")?.textContent.includes("completed")');
    win.close();
    assert.equal(win.isDestroyed(), false);
    assert.equal(win.isVisible(), false);
  }
  console.log(JSON.stringify({ electron: process.versions.electron }));
  const quitItem = trayMenu?.items.find((item) => item.label === '退出');
  assert.ok(quitItem, '正式托盘退出入口');
  for (const metric of app.getAppMetrics()) processes.add(metric.pid);
  console.log('PROCESS_IDS ' + JSON.stringify([...processes]));
  quitItem.click(quitItem, win);
}
void run().catch((e) => {
  console.error('DESKTOP_TEST_ERROR', e.stack);
  app.quit();
});
