export function isNextClockRunning({ active, questionReady, hasProblem, hasAnswerPosition, result }: {
  active: boolean; questionReady: boolean; hasProblem: boolean; hasAnswerPosition: boolean; result: string | null;
}) {
  return active && questionReady && hasProblem && !hasAnswerPosition && !result;
}
