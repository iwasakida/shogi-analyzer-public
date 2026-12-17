const COMPOSE_SHARE = 0.65;
const COMPOSE_RETRY_MS = 30_000;

export class IdleAnalysisOrder {
  constructor(workspaces, random = Math.random) {
    this.workspaces = workspaces;
    this.random = random;
    this.owner = null;
    this.turn = null;
    this.balanceMs = 0;
    this.composeRetryAt = 0;
    this.selecting = null;
  }
  async pick() {
    const entries = [...this.workspaces];
    await Promise.all(entries.map(([, {idleAnalysis}]) => idleAnalysis.loaded));
    const ready = entries.filter(([, {idleAnalysis}]) => !idleAnalysis.loadFailed && Date.now() >= (idleAnalysis.retryAt || 0));
    const others = await Promise.all(ready.filter(([id]) => id !== "owner").map(async ([id, {idleAnalysis}]) => await idleAnalysis.hasPendingHistory() ? id : null));
    const pending = others.filter(Boolean);
    const admin = ready.find(([id]) => id === "owner")?.[1].idleAnalysis;
    this.lane = true;
    if (admin?.composeStep && (pending.length || await admin.hasPendingHistory())) {
      if (Date.now() >= this.composeRetryAt) {
        this.lane = this.balanceMs <= 0 ? "compose" : "history";
        if (this.lane === "compose") return "owner";
      }
    } else {
      this.balanceMs = 0;
    }
    return pending.length ? pending[Math.floor(this.random() * pending.length)] : admin ? "owner" : null;
  }
  async claim(userId) {
    if (this.owner) return false;
    // Keep a random choice until that user's timer runs, regardless of timer order.
    if (!this.turn || (this.turn === "owner" && userId === "owner")) {
      this.turn = null;
      this.selecting ||= this.pick().then(id => { this.turn = id; }).finally(() => { this.selecting = null; });
      await this.selecting;
    }
    if (this.owner || this.turn !== userId) return false;
    this.owner = userId;
    this.turn = null;
    return this.lane;
  }
  release(userId, lane, elapsedMs, worked) {
    if (this.owner !== userId) return;
    if (lane === "compose") {
      if (worked === false) this.composeRetryAt = Date.now() + COMPOSE_RETRY_MS;
      else this.balanceMs += elapsedMs * (1 - COMPOSE_SHARE);
    } else if (lane === "history" && worked !== false) {
      this.balanceMs -= elapsedMs * COMPOSE_SHARE;
    }
    this.owner = null;
  }
}
