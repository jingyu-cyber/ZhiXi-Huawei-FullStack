/**
 * 复习任务的过滤与去重规则（复习页与语音查询共用，保证两处看到的数量一致）
 * 纯函数，无依赖，可用 Node 自带测试运行。
 */

export type DueItem = {
  node_id: number;
  name: string;
  definition: string | null;
  node_type: string;
  easiness_factor: number;
  interval_days: number;
  repetitions: number;
  next_review_date: string | null;
  implicit_review: boolean;
};

export function isValidReviewItem(item: DueItem) {
  const name = (item.name || "").trim();
  const lower = name.toLowerCase();
  const badExact = new Set(["bye", "hello", "thank", "thanks", "never", "maybe", "can", "like", "yeah", "ok", "okay", "musii"]);
  const badFragments = ["为什么", "怎么", "然后", "这个", "那个", "这里", "那里", "我们", "你们", "其实", "就是", "所以", "但是", "因为", "而这", "大家", "东西", "很有意思", "看起来就像", "我看来就", "不管", "教授", "老师", "讲师", "导师", "博主", "UP主", "作者", "观众", "粉丝"];
  const badStarts = ["只", "也", "但", "而", "这", "那", "就", "你", "我", "他", "她", "它", "可能", "可以", "不能", "哎"];
  if (!name || name.length < 2 || name.length > 32) return false;
  if (/^Node\s+\d+$/i.test(name)) return false;
  if (badExact.has(lower)) return false;
  if (badStarts.some((prefix) => name.startsWith(prefix))) return false;
  if (badFragments.some((fragment) => name.includes(fragment))) return false;
  if (/[的了呢吧吗]$/.test(name)) return false;
  if (/^[a-z]+$/i.test(name) && !/^(ai|api|sql|xss|csrf|ctf|rsa|aes|des|jwt|macd|http|https)$/i.test(name)) return false;
  return true;
}

function reviewDedupeKey(name: string) {
  return name
    .trim()
    .toLowerCase()
    .replace(/^[0-9０-９]+[\s._\-、:：]*/, "")
    .replace(/[^0-9a-zA-Z\u4e00-\u9fff]+/g, "");
}

export function dedupeReviewItems(items: DueItem[]) {
  const result: DueItem[] = [];
  const keys: string[] = [];
  for (const item of items) {
    const key = reviewDedupeKey(item.name || "");
    if (!key) continue;
    const duplicateIndex = keys.findIndex((existing) => key === existing || key.includes(existing) || existing.includes(key));
    if (duplicateIndex < 0) {
      result.push(item);
      keys.push(key);
    } else if (key.length > keys[duplicateIndex].length) {
      result[duplicateIndex] = item;
      keys[duplicateIndex] = key;
    }
  }
  return result;
}

/** 过滤无效条目并去重后的待复习列表 */
export function cleanDueItems(items: DueItem[]): DueItem[] {
  return dedupeReviewItems(items.filter(isValidReviewItem));
}
