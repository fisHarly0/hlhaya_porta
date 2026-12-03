import { z } from 'zod';
import type { EngineSettingsView } from '@hlhaya-porta/contracts';
import type { EngineConfig } from './engine-rpc.js';
import { discoverEngine, resolveEngine, type EngineProgram } from './engine-program.js';
import { ApiFault, type Store } from './store.js';

export const settingsInput = z.strictObject({
  model: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .refine((s) => !/[\u0000-\u001f\u007f]/.test(s)),
  executable: z.string().min(1).max(4096).optional(),
});
export type EnginePreference = z.infer<typeof settingsInput>;
const defaultModel = 'gpt-5.4';

export class EngineSettings {
  private saved: EnginePreference;
  private invalid: boolean;
  private discovered?: string;
  private scanned = false;
  constructor(
    private readonly host: EngineConfig | undefined,
    private readonly store: Store,
    private readonly roots: () => Iterable<string>,
  ) {
    const preference = host ? undefined : store.enginePreference();
    this.invalid = preference === null;
    this.saved = preference ?? { model: defaultModel };
  }

  private selected(): { source: EngineSettingsView['source']; config?: EngineConfig; model: string } {
    if (this.host) return { source: 'config', config: this.host, model: this.host.model };
    const { model, executable } = this.saved;
    if (this.invalid) return { source: 'manual', model };
    if (executable) return { source: 'manual', config: { model, executable }, model };
    if (!this.scanned) this.scan();
    if (this.discovered)
      return { source: 'discovered', config: { model, executable: this.discovered }, model };
    return { source: 'none', model };
  }
  private scan() {
    this.discovered = discoverEngine(this.saved.model, this.roots())?.executable;
    this.scanned = true;
  }
  current(): EngineProgram | undefined {
    const { source, config } = this.selected();
    return config && resolveEngine(config, source === 'config', this.roots());
  }
  view(): EngineSettingsView {
    const { source, config, model } = this.selected();
    return {
      source,
      model,
      ...(config ? { executable: config.executable } : {}),
      available: !!(config && resolveEngine(config, source === 'config', this.roots())),
    };
  }
  rescan(): EngineSettingsView {
    if (!this.host && !this.invalid && !this.saved.executable) this.scan();
    return this.view();
  }
  saveModel(body: unknown): EngineSettingsView {
    if (body && typeof body === 'object' && Object.hasOwn(body, 'executable'))
      throw new ApiFault(403, 'ENGINE_PICK_REQUIRED');
    const input = settingsInput.omit({ executable: true }).safeParse(body);
    if (!input.success) throw new ApiFault(400, 'INVALID_REQUEST');
    return this.save(input.data);
  }
  pick(model: string, executable: string): EngineSettingsView {
    const input = settingsInput.required().safeParse({ model, executable });
    if (!input.success) throw new ApiFault(400, 'INVALID_REQUEST');
    return this.save(input.data);
  }
  private save(input: EnginePreference): EngineSettingsView {
    if (this.host) throw new ApiFault(409, 'ENGINE_CONFIG_READ_ONLY');
    const executable = input.executable ?? this.saved.executable;
    const saved: EnginePreference = { model: input.model };
    if (executable) {
      const program = resolveEngine({ model: input.model, executable }, false, this.roots());
      if (!program) throw new ApiFault(400, 'ENGINE_INVALID_EXECUTABLE');
      saved.executable = program.executable;
    }
    this.store.saveEnginePreference(saved);
    this.invalid = false;
    this.saved = saved;
    return this.view();
  }
  matches(config: EngineProgram) {
    const check = resolveEngine(config, config.preserveBillingIdentity, this.roots());
    return !!check && check.fileIdentity === config.fileIdentity && check.npmEntry === config.npmEntry;
  }
}
