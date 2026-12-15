import type { PersonalReport, PlazaGroup } from '@hlhaya-porta/contracts';

export type PlazaModelEntry = PlazaGroup['models'][number];

export interface PlazaMatchRow {
  groupId: number;
  groupName: string;
  groupRate: number;
  userRate: number | null;
  model: PlazaModelEntry;
}

/**
 * Keep production desktop Plaza login gated off until real-site acceptance
 * (046-plaza.md §37) is signed off. Flip to true after production rollout.
 */
export const PLAZA_LOGIN_ENABLED = false;

export function formatPlazaBalance(report: PersonalReport | null | undefined): string {
  if (!report) return '余额未知';
  if (report.unlimited) return '不限额度';
  if (report.balance == null || !Number.isFinite(report.balance)) return '余额未知';
  if (report.unit !== 'CNY' && report.unit !== 'USD') return '余额单位未知';
  const amount =
    report.balance > 0 && report.balance < 0.0001
      ? '< 0.0001'
      : report.balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return `${amount} ${report.unit}`;
}

export function formatMultiplier(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '未知';
  if (value === 0) return '0x';
  return `${Number(value.toFixed(4))}x`;
}

/**
 * Fixed sale rate takes strict precedence over conventional rate multipliers
 * per 046-plaza.md; never invents final billing totals on the client.
 */
export function describeModelPricing(model: PlazaModelEntry, group: PlazaGroup): string {
  if (model.fixed_sale_rate != null && Number.isFinite(model.fixed_sale_rate)) {
    return `固定售价 ${Number(model.fixed_sale_rate.toFixed(4))}`;
  }
  const parts: string[] = [];
  if (model.rate_multiplier != null && Number.isFinite(model.rate_multiplier)) {
    parts.push(`模型倍率 ${formatMultiplier(model.rate_multiplier)}`);
  }
  parts.push(`分组倍率 ${formatMultiplier(group.rate_multiplier)}`);
  if (group.user_rate_multiplier !== undefined) {
    parts.push(`用户倍率 ${formatMultiplier(group.user_rate_multiplier)}`);
  }
  return parts.join(' · ');
}

export function searchGroupModels(group: PlazaGroup | undefined, query: string): PlazaModelEntry[] {
  if (!group) return [];
  const q = query.trim().toLowerCase();
  if (!q) return group.models;
  return group.models.filter((m) => m.name.toLowerCase().includes(q));
}

export function compareModelsAcrossGroups(groups: PlazaGroup[], query: string): PlazaMatchRow[] {
  const q = query.trim().toLowerCase();
  const rows: PlazaMatchRow[] = [];
  for (const group of groups) {
    for (const model of group.models) {
      if (q && !model.name.toLowerCase().includes(q) && !group.name.toLowerCase().includes(q)) continue;
      rows.push({
        groupId: group.id,
        groupName: group.name,
        groupRate: group.rate_multiplier,
        userRate: group.user_rate_multiplier ?? null,
        model,
      });
    }
  }
  return rows;
}
