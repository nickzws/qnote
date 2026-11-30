/**
 * 单条笔记的写盘串行队列。
 *
 * 保存（防抖）、退出兜底、同步落盘、版本恢复都可能同时写同一篇笔记；
 * SAF 与普通文件写入都不是并发安全的，必须按路径串行化，避免旧内容覆盖新内容。
 */
const chains = new Map<string, Promise<unknown>>();

export function noteIoKey(root: string, path: string): string {
  return `${root}::${path}`;
}

export function enqueueNoteIo<T>(
  key: string,
  task: () => Promise<T>,
): Promise<T> {
  const previous = chains.get(key) ?? Promise.resolve();
  const run = previous.then(task, task);
  // 队列本身吞掉异常，避免一次失败让后续写入全部 reject
  chains.set(
    key,
    run.then(
      () => undefined,
      () => undefined,
    ),
  );
  return run;
}

export function pendingNoteIo(key: string): Promise<unknown> {
  return chains.get(key) ?? Promise.resolve();
}

/** 仅用于测试与切换笔记库时清理队列状态。 */
export function resetNoteIoQueue(): void {
  chains.clear();
}
