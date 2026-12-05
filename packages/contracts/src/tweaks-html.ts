import type { TweaksControlDef, TweaksManifest } from './tweaks.js';

const KEY_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/;
const UNIT_RE = /^(?:px|rem|em|%|deg|s|ms|vh|vw)?$/;

export const TWEAKS_SANDBOX_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none';";

function normalizeHexColor(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  }
  return null;
}

function parseFiniteRangeInput(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function sanitizeControl(raw: unknown): TweaksControlDef | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const key = typeof obj.key === 'string' ? obj.key.trim() : '';
  const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 32) : '';
  const kind = obj.kind;
  if (!KEY_RE.test(key) || !label) return null;
  if (kind === 'range') {
    const min = Number(obj.min ?? 0);
    const max = Number(obj.max ?? 100);
    const step = Number(obj.step ?? 1);
    const def = parseFiniteRangeInput(obj.defaultValue) ?? min;
    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min || !Number.isFinite(step) || step <= 0) {
      return null;
    }
    const unit = typeof obj.unit === 'string' && UNIT_RE.test(obj.unit) ? obj.unit : '';
    const clampedDef = Math.min(max, Math.max(min, def));
    return { key, label, kind: 'range', min, max, step, unit, defaultValue: clampedDef };
  }
  if (kind === 'color') {
    const def = normalizeHexColor(obj.defaultValue) ?? '#1f4e3d';
    return { key, label, kind: 'color', defaultValue: def };
  }
  if (kind === 'boolean') {
    return { key, label, kind: 'boolean', defaultValue: Boolean(obj.defaultValue) };
  }
  if (kind === 'select') {
    const rawOpts = Array.isArray(obj.options) ? obj.options.slice(0, 8) : [];
    const options = rawOpts
      .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
      .map((o) => ({
        label: String(o.label ?? o.value ?? '').slice(0, 32),
        value: String(o.value ?? '').slice(0, 64),
      }))
      .filter((o) => o.label && o.value);
    if (options.length === 0) return null;
    const defStr = typeof obj.defaultValue === 'string' ? obj.defaultValue : options[0]!.value;
    const validDef = options.some((o) => o.value === defStr) ? defStr : options[0]!.value;
    return { key, label, kind: 'select', options, defaultValue: validDef };
  }
  if (kind === 'text') {
    const def = typeof obj.defaultValue === 'string' ? obj.defaultValue.slice(0, 200) : '';
    return { key, label, kind: 'text', defaultValue: def };
  }
  return null;
}

export function sanitizeTweaksValues(
  manifest: TweaksManifest,
  rawValues: Record<string, unknown> | null | undefined,
): Record<string, number | string | boolean> {
  const out: Record<string, number | string | boolean> = {};
  const src = rawValues && typeof rawValues === 'object' ? rawValues : {};
  for (const ctrl of manifest.controls) {
    const v = src[ctrl.key];
    if (ctrl.kind === 'range') {
      const n = parseFiniteRangeInput(v);
      const min = ctrl.min ?? 0;
      const max = ctrl.max ?? 100;
      out[ctrl.key] = n !== null ? Math.min(max, Math.max(min, n)) : (ctrl.defaultValue as number);
    } else if (ctrl.kind === 'color') {
      out[ctrl.key] = normalizeHexColor(v) ?? (ctrl.defaultValue as string);
    } else if (ctrl.kind === 'boolean') {
      out[ctrl.key] = typeof v === 'boolean' ? v : (ctrl.defaultValue as boolean);
    } else if (ctrl.kind === 'select') {
      const s = typeof v === 'string' ? v : '';
      out[ctrl.key] = ctrl.options?.some((o) => o.value === s) ? s : (ctrl.defaultValue as string);
    } else {
      out[ctrl.key] = typeof v === 'string' ? v.slice(0, 200) : (ctrl.defaultValue as string);
    }
  }
  return out;
}

function parseScriptJsonTag(html: string, id: string): Record<string, unknown> | null {
  const re = new RegExp(
    `<script[^>]*\\bid\\s*=\\s*["']${id}["'][^>]*>([\\s\\S]*?)<\\/script>`,
    'i',
  );
  const m = re.exec(html);
  if (!m?.[1]) return null;
  try {
    const parsed = JSON.parse(m[1].trim());
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function parseTweaksFromHtml(rawHtml: string): {
  manifest: TweaksManifest | null;
  currentValues: Record<string, number | string | boolean>;
} {
  const rawManifest = parseScriptJsonTag(rawHtml, 'porta-tweaks-manifest');
  if (!rawManifest || !Array.isArray(rawManifest.controls)) {
    return { manifest: null, currentValues: {} };
  }
  const controls = rawManifest.controls
    .slice(0, 24)
    .map(sanitizeControl)
    .filter((c): c is TweaksControlDef => c !== null);
  if (controls.length === 0) return { manifest: null, currentValues: {} };
  const manifest: TweaksManifest = {
    ...(typeof rawManifest.title === 'string' ? { title: rawManifest.title.slice(0, 60) } : {}),
    controls,
  };
  const savedValues = parseScriptJsonTag(rawHtml, 'porta-tweaks-values');
  return {
    manifest,
    currentValues: sanitizeTweaksValues(manifest, savedValues),
  };
}

function buildTweaksBootstrapScript(
  manifest: TweaksManifest,
  initialValues: Record<string, number | string | boolean>,
): string {
  const units: Record<string, string> = {};
  for (const c of manifest.controls) {
    if (c.kind === 'range' && c.unit) units[c.key] = c.unit;
  }
  const safeUnits = JSON.stringify(units).replace(/</g, '\\u003c');
  const safeInit = JSON.stringify(initialValues).replace(/</g, '\\u003c');
  return `<script id="porta-tweaks-runtime">(function(){
var units=${safeUnits};
var state=${safeInit};
function apply(patch){
  if(!patch||typeof patch!=="object")return;
  var root=document.documentElement;
  Object.keys(patch).forEach(function(k){
    state[k]=patch[k];
    var u=units[k]||"";
    root.style.setProperty("--tweak-"+k,String(patch[k])+u);
  });
  window.__PORTA_TWEAKS__=Object.assign({},state);
  window.dispatchEvent(new CustomEvent("porta:tweaks",{detail:window.__PORTA_TWEAKS__}));
  try{if(window.parent&&window.parent!==window){window.parent.postMessage({type:"porta:tweaks:ack",values:window.__PORTA_TWEAKS__},"*");}}catch(e){}
}
apply(state);
window.addEventListener("message",function(ev){
  if(ev&&ev.data&&ev.data.type==="porta:tweaks:update"){apply(ev.data.values);}
});
})();</script>`;
}

export function extractAndInstrumentTweaksHtml(
  rawHtml: string,
  options?: { includeCspMeta?: boolean },
): {
  sandboxedHtml: string;
  manifest: TweaksManifest | null;
  currentValues: Record<string, number | string | boolean>;
} {
  const { manifest, currentValues } = parseTweaksFromHtml(rawHtml);
  const stripped = rawHtml
    .replace(/<meta[^>]+http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '');
  const includeCsp = options?.includeCspMeta !== false;
  const headMeta = includeCsp
    ? `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${TWEAKS_SANDBOX_CSP}">`
    : `<meta charset="utf-8">`;
  const runtime = manifest ? buildTweaksBootstrapScript(manifest, currentValues) : '';
  let out = stripped;
  if (/<head[\s>]/i.test(out)) {
    out = out.replace(/<head([^>]*)>/i, (_m, attrs: string) => `<head${attrs}>${headMeta}`);
  } else if (/<html[\s>]/i.test(out)) {
    out = out.replace(/<html([^>]*)>/i, (_m, attrs: string) => `<html${attrs}><head>${headMeta}</head>`);
  } else {
    out = `<!doctype html><html><head>${headMeta}</head><body>${out}</body></html>`;
  }
  if (runtime) {
    if (/<\/body>/i.test(out)) {
      out = out.replace(/<\/body>/i, () => `${runtime}</body>`);
    } else {
      out += runtime;
    }
  }
  return { sandboxedHtml: out, manifest, currentValues };
}

export function bakeTweaksValuesIntoHtml(
  rawHtml: string,
  nextValues: Record<string, unknown>,
): string {
  const { manifest } = parseTweaksFromHtml(rawHtml);
  if (!manifest) return rawHtml;
  const clean = sanitizeTweaksValues(manifest, nextValues);
  const serialized = JSON.stringify(clean, null, 2).replace(/</g, '\\u003c');
  const tag = `<script id="porta-tweaks-values" type="application/json">\n${serialized}\n</script>`;
  const existingRe = /<script[^>]*\bid\s*=\s*["']porta-tweaks-values["'][^>]*>[\s\S]*?<\/script>/i;
  if (existingRe.test(rawHtml)) {
    return rawHtml.replace(existingRe, () => tag);
  }
  const manifestRe = /(<script[^>]*\bid\s*=\s*["']porta-tweaks-manifest["'][^>]*>[\s\S]*?<\/script>)/i;
  if (manifestRe.test(rawHtml)) {
    return rawHtml.replace(manifestRe, (matched) => `${matched}\n${tag}`);
  }
  return `${rawHtml}\n${tag}`;
}
