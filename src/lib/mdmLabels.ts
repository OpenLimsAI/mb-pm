// 主数据管理（MDM）项目受控字典中文映射（与 cmab-mdm-platform 保持一致，只读展示用）

export const MDM_STATUS_LABELS: Record<string, string> = {
  proposed: '已提议',
  initiated: '已立项',
  active: '进行中',
  on_hold: '已暂停',
  completed: '已完成',
  terminated: '已终止',
  cancelled: '已取消',
}

export const MDM_TYPE_LABELS: Record<string, string> = {
  discovery: '早期发现',
  nonclinical: '非临床',
  cmc: 'CMC 开发',
  clinical: '临床研究',
  regulatory: '注册申报',
  translational: '转化医学',
  mixed: '混合',
}

export const MDM_PHASE_LABELS: Record<string, string> = {
  discovery: '早期发现',
  lead_opt: '先导优化',
  ind_enabling: 'IND 申报准备',
  p1: 'I 期临床',
  p2: 'II 期临床',
  p3: 'III 期临床',
  filed: '已递交上市申请',
  post_marketing: '上市后',
}

export const MDM_CATEGORY_LABELS: Record<string, string> = {
  asset_related: '资产相关',
  non_asset: '非资产',
}

export const MDM_NATURE_LABELS: Record<string, string> = {
  nme: '新分子实体',
  indication_expansion: '适应症拓展',
  geographic_expansion: '地域拓展',
  lcm: '生命周期管理',
  regulatory_commitment: '监管承诺',
  cmc_change: 'CMC 变更',
  bd_evaluation: 'BD 评估',
  platform: '平台能力',
  discovery: '发现探索',
}

export const MDM_FUNCTION_LABELS: Record<string, string> = {
  rd: '研发',
  clinical: '临床',
  cmc: 'CMC',
  regulatory: '注册',
  qa: '质量保证 (QA)',
  it: '信息技术 (IT)',
  bd: '商务拓展 (BD)',
  finance: '财务',
  pmo: '项目管理办 (PMO)',
  other: '其他',
}

export function labelOrRaw(dict: Record<string, string>, value?: string | null): string {
  if (!value) return '—'
  return dict[value] ?? value
}
