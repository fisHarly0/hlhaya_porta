import fs from 'node:fs/promises';
import path from 'node:path';
export const frontModels = ['fixture-model', 'fixture-other'];
export const clients = ['codex', 'claude', 'gemini', 'opencode', 'continue', 'aider'];
export const files = {
  codex: '.codex/config.toml',
  claude: '.claude/settings.json',
  gemini: '.gemini/.env',
  opencode: '.config/opencode/opencode.jsonc',
  continue: '.continue/config.json',
  aider: '.aider.conf.yml',
  geminiJson: '.gemini/settings.json',
  catalog: '.codex/porta-models.json',
};
export const original = {
  codex: '# first-run QA\nmodel = "local-native" # leave my comment\n[profiles.local]\nflag = true\n',
  claude:
    '{\n\t"model" : "native", "env":{"ANTHROPIC_AUTH_TOKEN":"fixture-native-private"},\n\t"extra":{"note": "retain"}\n}\n',
  gemini: '# 测试资料\nGEMINI_API_KEY = "fixture-native-gemini" # inline\na_local_setting=yes\n',
  geminiJson: '{ "ui":{"theme":"green"}, "security": { "auth":{"selectedType":"oauth-personal"} } }\n',
  opencode:
    '{\n\t// preserve local formatting\n\t"provider":{"other":{"name":"Local"}},\n\t"extra":"unchanged",\n}\n',
  continue:
    '{\r\n  // keep my native model\r\n  "models": [ { "title": "Other", "model": "native", "provider": "ollama" } ],\r\n  "allowAnonymousTelemetry": false\r\n}\r\n',
  aider: '# workspace defaults\r\nmodel: native # leave this comment\r\npretty: true\r\n',
};
export async function writeFixture(home) {
  for (const [kind, text] of Object.entries(original)) {
    const f = path.join(home, files[kind]);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, text);
  }
  await fs.writeFile(path.join(home, '.codex', 'auth.json'), 'fixture-only-do-not-touch');
}
export function fixtureText(home, kind) {
  return fs.readFile(path.join(home, files[kind]), 'utf8');
}
