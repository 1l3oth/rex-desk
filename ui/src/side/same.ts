/** Whether two answers of a block's `data` say the same. Drawn parts and big lists count as the same only when they are the same one. */
export function same(one: unknown, other: unknown, depth = 0): boolean {
  if (Object.is(one, other)) return true;
  if (depth > 4 || typeof one !== 'object' || typeof other !== 'object' || !one || !other) return false;
  if (Array.isArray(one)) return Array.isArray(other) && one.length === other.length && one.length <= 60 && one.every((item, at) => same(item, other[at], depth + 1));
  if (Array.isArray(other) || '$$typeof' in one) return false;
  const left = Object.entries(one), right = other as Record<string, unknown>;
  return left.length === Object.keys(right).length && left.every(([key, value]) => key in right && same(value, right[key], depth + 1));
}
