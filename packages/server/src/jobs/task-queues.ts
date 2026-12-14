export const DEFAULT_TASK_QUEUE = "lot-tasks";
export const MANAGED_TASK_QUEUES = [DEFAULT_TASK_QUEUE] as const;

export function taskQueueName(_type: string): string {
  return DEFAULT_TASK_QUEUE;
}
