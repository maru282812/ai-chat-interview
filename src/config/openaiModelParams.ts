/**
 * chat.completions に渡すパラメータを、モデルの系統で切り替える。
 *
 * - gpt-5 / gpt-6 系（reasoning モデル）: max_tokens と temperature(≠1) を受け付けない。
 *   max_completion_tokens を使い、reasoning が出力予算を食い潰さないよう余裕を足す。
 * - それ以外（gpt-4 系など）: 従来どおり temperature / max_tokens。
 *
 * gpt-6 系の chat.completions は、tools を渡すとき reasoning_effort が "none" でないと
 * 使えない（gpt-6-luna のモデルページ）。gpt-6.1-terra 以上は tools 自体が Responses API
 * 専用なので、OPENAI_TOOL_MODEL / ADMIN_CHAT_MODEL には gpt-6-luna を使う。
 */
export function chatCompletionParams(input: {
  model: string;
  maxTokens: number;
  temperature: number;
  usesTools?: boolean;
}):
  | { max_completion_tokens: number; reasoning_effort: "none" | "low" }
  | { temperature: number; max_tokens: number } {
  const major = Number(/^gpt-(\d+)/.exec(input.model)?.[1] ?? 0);
  if (major >= 5) {
    return {
      max_completion_tokens: input.maxTokens + 1024,
      // 初代 gpt-5 は "none" を受け付けないので、"none" は gpt-6 以降だけ
      reasoning_effort: major >= 6 && input.usesTools ? "none" : "low",
    };
  }
  return { temperature: input.temperature, max_tokens: input.maxTokens };
}
