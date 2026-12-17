export type NextAnswerStatus = "unanswered" | "incorrect" | "correct" | "pending";

export function nextAnswerStatus(status?: string): NextAnswerStatus {
  if (!status) return "unanswered";
  if (status === "不正解") return "incorrect";
  if (status === "正解" || status === "正解・別解") return "correct";
  return "pending";
}
