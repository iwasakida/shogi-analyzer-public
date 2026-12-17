// 利用者ごとの解析ソフト。席数・スレッド数は lib/remote-engine.mjs の engineCapacity（.env.local）で決まる。
// 既定は8GBのMac向けの2人・2スレッド・512MB。本体の席が埋まったら、設定があれば別のMacの席（remote）を使う。
export function concurrentEngineProfile(profile, limits = { threads: 2, hash: 512 }) {
  const options = { ...profile.options };
  options.Threads = Math.min(limits.threads, Math.max(1, Number(options.Threads) || limits.threads));
  options.USI_Hash = Math.min(limits.hash, Math.max(1, Number(options.USI_Hash) || limits.hash));
  return { ...profile, options };
}

export class UserEngines {
  /**
   * @param create (location: "local" | "remote") => engine。engine.location で場所を持つ
   * @param slots { local, remote }。remote は別のMacの席数
   * @param remoteAvailable () => boolean。別のMacが今使えるか
   */
  constructor(create, userId, engine, { slots = { local: 2, remote: 0 }, remoteAvailable = () => false } = {}) {
    this.create = create;
    this.slots = slots;
    this.remoteAvailable = remoteAvailable;
    engine.location ??= "local";
    this.engines = new Map([[userId, engine]]);
  }
  peek(userId) { return this.engines.get(userId); }
  busy(engine) {
    return engine.analyzing || engine.pendingRequest || engine.deferredAnalysis || engine.tsumeJobs.size
      || engine.tsumeWaiters.size || engine.probeWaiters.size || engine.readyGate?.waiters.size
      || engine.commandReadyGate?.waiters.size || (engine.child && !engine.commandReady && engine.activeSessionId);
  }
  count(location) { return [...this.engines.values()].filter((engine) => (engine.location || "local") === location).length; }
  get(userId) {
    const existing = this.engines.get(userId);
    // 別のMacが使えなくなった（眠った・切断）なら、使っていない時に席を返して次の解析を本体か別の席で始め直す
    if (existing && !(existing.location === "remote" && !this.remoteAvailable() && !this.busy(existing))) return existing;
    if (existing) { existing.dispose(); this.engines.delete(userId); }
    const remoteOpen = () => this.slots.remote > 0 && this.remoteAvailable();
    let location = this.count("local") < this.slots.local ? "local"
      : remoteOpen() && this.count("remote") < this.slots.remote ? "remote" : null;
    if (!location) {
      // 席が全部埋まっている: 使っていない解析ソフトを止めて席を空ける（本体の席を優先して使う）
      const idle = (where) => [...this.engines].find(([, engine]) => (engine.location || "local") === where && !this.busy(engine));
      const freed = idle("local") || (remoteOpen() ? idle("remote") : null) || idle("remote");
      if (!freed) throw Object.assign(new Error(`現在${this.engines.size}人が解析中です。解析が終了してから再試行してください。`), { code:"ENGINE_CAPACITY", retryable:true });
      freed[1].dispose();
      this.engines.delete(freed[0]);
      location = (freed[1].location || "local") === "remote" && !remoteOpen() ? null : (freed[1].location || "local");
      if (!location) throw Object.assign(new Error(`現在${this.engines.size}人が解析中です。解析が終了してから再試行してください。`), { code:"ENGINE_CAPACITY", retryable:true });
    }
    const engine = this.create(location);
    engine.location ??= location;
    this.engines.set(userId, engine);
    return engine;
  }
  replace(userId, engine) {
    this.dispose();
    engine.location ??= "local";
    this.engines.set(userId, engine);
  }
  status() {
    return { slots: this.slots, engines: [...this.engines].map(([userId, engine]) => ({ userId, location: engine.location || "local", busy: Boolean(this.busy(engine)) })) };
  }
  dispose() {
    for (const engine of this.engines.values()) engine.dispose();
    this.engines.clear();
  }
}
