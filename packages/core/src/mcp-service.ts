import { randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { z } from 'zod';
import { workspaceAoci, type CapabilityBus } from '@hlhaya-porta/capability-bus';
import { redactSecrets, type SwitchboardConfigPreview } from '@hlhaya-porta/contracts';
import type { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { workspaceId } from './file-ledger.js';
import { inputs, mcpCall, mcpOpen } from './mcp-inputs.js';
import type { MemoryService } from './memory-service.js';
import type { Schedules } from './schedules.js';
import type { CanvasStore } from './canvas-store.js';
import { ApiFault, type Store } from './store.js';

interface Binding {
  root?: string;
  workspace?: string;
  touched: number;
  stop: AbortController;
  previews: Map<string, {name:string; until:number}>;
}
type Switchboard = Awaited<ReturnType<Store['openSwitchboard']>>;
type Options = {
  store: Store;
  gateway: RelayGateway;
  memory: MemoryService;
  schedules: Schedules;
  canvas?: CanvasStore;
  switchboard(): Switchboard | undefined;
  authorized(root?:string): CapabilityBus | undefined;
  program?: string;
  token: string;
};
const invalid = () => new ApiFault(400, 'INVALID_MCP_ARGUMENTS');
function checked<T>(schema: z.ZodType<T>, value: unknown) {
  const result = schema.safeParse(value);
  if (!result.success) throw invalid();
  return result.data;
}
export class McpService {
  private bindings = new Map<string, Binding>();
  private shutdown = new AbortController();
  constructor(private options: Options) {}
  private async verify(binding: Binding) {
    const bus = this.options.authorized(binding.root);
    if (!bus || workspaceId(bus) !== binding.workspace) throw new ApiFault(403,'WORKSPACE_NOT_AUTHORIZED');
    const current=await realpath(binding.root!).catch(()=>undefined);
    if(current!==bus.workspace.root) throw new ApiFault(403,'WORKSPACE_NOT_AUTHORIZED');
    await bus.workspace.verify();
    return bus;
  }
  async open({workspace}:z.infer<typeof mcpOpen>, signal:AbortSignal) {
    const now = Date.now();
    for (const [id,b] of this.bindings) if (now-b.touched>86_400_000) this.release(id);
    if (this.bindings.size>=256) throw new ApiFault(429,'MCP_BINDING_LIMIT');
    const binding: Binding = {touched:now,previews:new Map(),stop:new AbortController()};
    if (workspace !== undefined) {
      const bus = this.options.authorized(workspace);
      if (!bus) throw new ApiFault(403,'WORKSPACE_NOT_AUTHORIZED');
      binding.root=workspace;
      binding.workspace=workspaceId(bus);
      await this.verify(binding);
    }
    signal.throwIfAborted();
    if(this.shutdown.signal.aborted) throw new ApiFault(503,'SHUTTING_DOWN');
    if (this.bindings.size>=256) throw new ApiFault(429,'MCP_BINDING_LIMIT');
    const bindingId=randomUUID();
    this.bindings.set(bindingId,binding);
    return {bindingId,workspaceBound:!!binding.workspace};
  }
  release(id:string) {
    this.bindings.get(id)?.stop.abort(new ApiFault(403,'MCP_BINDING_EXPIRED'));
    this.bindings.delete(id);
    return {closed:true};
  }
  close() {
    this.shutdown.abort();
    for (const id of this.bindings.keys()) this.release(id);
  }
  private text(value:string) {
    const clipped=redactSecrets(value.split(this.options.token).join('[REDACTED]')).text
      .replace(/\/(?:Users|home)\/[^\r\n"'<>|]*/g,'[本机路径]')
      .replace(/([A-Za-z]:[\\/]|\\\\[^\\\s]+\\)[^\r\n"'<>|]*/g,'[本机路径]');
    return clipped;
  }
  private board() {
    const board=this.options.switchboard();
    if(!board) throw new ApiFault(503,'SWITCHBOARD_UNAVAILABLE');
    return board;
  }
  async call({bindingId,tool,args}:z.infer<typeof mcpCall>, requestSignal:AbortSignal) {
    const binding=this.bindings.get(bindingId), now=Date.now();
    if (!binding || now-binding.touched>86_400_000) {
      this.release(bindingId);
      throw new ApiFault(403,'MCP_BINDING_EXPIRED');
    }
    binding.touched=now;
    const signal=AbortSignal.any([this.shutdown.signal,requestSignal,binding.stop.signal]);
    signal.throwIfAborted();
    const result=await this.dispatch(binding,tool,args,signal);
    signal.throwIfAborted();
    return this.publicResult(result,bindingId);
  }
  private publicResult(value:unknown, bindingId:string):unknown {
    if (typeof value==='string') return this.text(value.split(bindingId).join('[REDACTED]'));
    if (Array.isArray(value)) return value.map(item=>this.publicResult(item,bindingId));
    if (value && typeof value==='object')
      return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,this.publicResult(v,bindingId)]));
    return value;
  }
  private async dispatch(binding:Binding,tool:keyof typeof inputs,args:Record<string,unknown>,signal:AbortSignal) {
    const now=Date.now();
    const bus=binding.root ? await this.verify(binding) : undefined;
    signal.throwIfAborted();
    const {store,gateway,memory,schedules}=this.options;
    if (tool==='porta_overview') {
      checked(inputs[tool],args);
      const state=this.options.switchboard()?.state(), b=store.budgets.view();
      return {daemon:'ready',sqlite:'ready',channels:gateway.routing().channels.map(({id,health,enabled})=>({id,health,enabled})),
        cooldowns:state?.cooldowns??[...gateway.groups.cooldowns(),...store.budgets.cooldowns()],
        budget:{day:b.day,currency:b.currency,totals:b.totals,limits:b.limits},
        clients:state?.clients.map(({client,mode})=>({client,mode}))??[]};
    }
    if (tool==='porta_list_profiles') {
      checked(inputs[tool],args);
      return {profiles:this.board().state().profiles.filter(name=>this.text(name)===name)};
    }
    if (tool==='porta_apply_profile') {
      const {name,previewId}=checked(inputs[tool],args), board=this.board();
      if(this.text(name)!==name) throw invalid();
      if (previewId) {
        const preview=binding.previews.get(previewId);
        if (!preview || preview.name!==name || preview.until<now) throw new ApiFault(409,'MCP_PROFILE_PREVIEW_REQUIRED');
        binding.previews.delete(previewId);
        await board.action('apply-cli',{previewId},signal);
        return {applied:true,name};
      }
      for(const [id,entry] of binding.previews) if(entry.until<now)binding.previews.delete(id);
      if(binding.previews.size>=32)throw new ApiFault(429,'MCP_PREVIEW_LIMIT');
      const preview=await board.action('preview-profile',{name}) as SwitchboardConfigPreview;
      binding.previews.set(preview.previewId,{name,until:now+300_000});
      return {previewId:preview.previewId,files:preview.files.map(f=>({client:f.client,editCount:f.edits.length}))};
    }
    if (!bus || !binding.workspace) throw new ApiFault(403,'WORKSPACE_NOT_AUTHORIZED');
    const workspace=binding.workspace;
    if (tool==='porta_canvas_read') {
      const a=checked(inputs[tool],args);
      if (!this.options.canvas) throw new ApiFault(503,'CANVAS_UNAVAILABLE');
      return this.options.canvas.readCanvas(workspace,a.summaryOnly??false);
    }
    if (tool==='porta_canvas_apply') {
      const a=checked(inputs[tool],args);
      if (!this.options.canvas) throw new ApiFault(503,'CANVAS_UNAVAILABLE');
      return this.options.canvas.applyOps(workspace,{
        baseRevision:a.baseRevision,
        opBatchId:a.opBatchId,
        actor:'mcp',
        ops:a.ops,
      });
    }
    if (tool==='porta_memory_search' || tool==='porta_memory_write') {
      const session=args.sessionId;
      if(session!==undefined) {
        if(typeof session!=='string'||!z.uuid().safeParse(session).success)throw invalid();
        if(!store.hasWorkspaceSession(workspace,session)) throw new ApiFault(403,'SESSION_OUTSIDE_WORKSPACE');
      }
      // An unbound session scope cannot accidentally match a real UUID. Repo/global operations stay retryable.
      const {ctx}=await memory.boundContext(typeof session==='string'?session:'mcp:'+workspace,bus);
      if (tool==='porta_memory_search') {
        const a=checked(inputs[tool],args);
        const items=store.memories.list(ctx,a.includeGlobalUser!==false,a.query??'',true,a.limit??20);
        return {clientProjectIsolated:ctx.isolated,items:items.map(({id,scope,category,content,status})=>
          ({id,scope,category,content:this.text(content),status})).filter(item =>
            !a.query || item.content.toLowerCase().includes(a.query.toLowerCase()))};
      }
      const a=checked(inputs[tool],args);
      if(a.scope==='session'&&!a.sessionId) throw invalid();
      if(a.scope==='global-user'&&ctx.isolated) throw new ApiFault(403,'CLIENT_MEMORY_ISOLATED');
      const git=a.scope==='repo'?await bus.git.history(1,undefined,signal):undefined;
      await this.verify(binding);
      signal.throwIfAborted();
      store.memories.create(ctx,{action:'create',scope:a.scope,category:a.category,operationId:a.operationId,content:a.content},
        git && {branch:git.currentBranch,commitSha:git.headSha});
      return {recorded:true};
    }
    if(tool==='porta_git_saves') {
      const a=checked(inputs[tool],args), result=await bus.git.history(a.limit??20,a.cursor,signal);
      return {headSha:result.headSha,nextCursor:result.nextCursor,
        nodes:result.nodes.map(({sha,parents,subject,authoredAt})=>({sha,parents,subject:this.text(subject),authoredAt}))};
    }
    if(tool==='porta_file_ledger') {
      const a=checked(inputs[tool],args);
      return {changes:store.files.recent(workspace,a.limit??20,a.relativePath).map(change=>({
        id:change.id,relativePath:this.text(change.relativePath),actor:change.actor,createdAt:change.createdAt,
        beforeSha256:change.beforeSha256,afterSha256:change.afterSha256,
      }))};
    }
    if(tool==='porta_workspace_aoci') {
      checked(inputs[tool],args);
      const {status,missing,stale,orphan,unbaselined,errorCode}=await workspaceAoci(bus.workspace,workspace,this.options.program,signal);
      return {status,missing,stale,orphan,unbaselined,errorCode};
    }
    if(tool==='porta_schedules_pending') {
      const a=checked(inputs[tool],args);
      return {proposals:schedules.pendingForWorkspace(workspace,a.limit??20).map(p=>
        ({id:p.id,sessionId:p.sessionId,title:this.text(p.title),status:p.status,createdAt:p.createdAt,summary:this.text(p.summary??'')}))};
    }
    const a=checked(inputs.porta_session_summaries,args);
    return {sessions:store.workspaceSummaries(workspace,a.query??'',a.limit??20).map(s=>
      ({id:s.id,updatedAt:s.updatedAt,title:this.text(s.title),summary:this.text(s.summary).slice(0,1500),
        ...(s.review ? {review:this.text(s.review).slice(0,500)} : {})})).filter(s=>
          !a.query || [s.title,s.summary,s.review].some(value=>value?.toLowerCase().includes(a.query!.toLowerCase())))};
  }
}
