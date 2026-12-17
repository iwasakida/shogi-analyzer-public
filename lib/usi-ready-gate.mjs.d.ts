export class UsiReadyGate {
  ready: boolean;
  markStarting(): void;
  markReady(): void;
  markUnavailable(error: unknown): void;
  wait(timeoutMs: number, errorFactory?: () => unknown): Promise<void>;
}
