/** 初次读取排序时写入内置图片和视频入口。 */
export const DEFAULT_INSTALLED_AGENT_IDS = ["image", "video"] as const;

/** 通用助手固定排在其他入口之前，不参与子 Agent 排序。 */
export const GENERAL_AGENT_ID = "general";

/** 追加安装时的 sort_order:排到当前最大之后。 */
export function nextSortOrder(existing: number[]): number {
  return (existing.length ? Math.max(...existing) : -1) + 1;
}

/** MRU 插队:排到当前所有子 Agent 之前(min - 1)。 */
export function promotedSortOrder(subAgentOrders: number[]): number {
  return (subAgentOrders.length ? Math.min(...subAgentOrders) : 0) - 1;
}
