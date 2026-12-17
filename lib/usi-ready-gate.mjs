export class UsiReadyGate {
  constructor() {
    this.ready = false;
    this.waiters = new Set();
  }

  markStarting() {
    this.ready = false;
  }

  markReady() {
    this.ready = true;
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer);
      waiter.resolve();
    }
    this.waiters.clear();
  }

  markUnavailable(error) {
    this.ready = false;
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.waiters.clear();
  }

  wait(timeoutMs, errorFactory = () => new Error("engine ready timeout")) {
    if (this.ready) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, timer:null };
      waiter.timer = setTimeout(() => {
        this.waiters.delete(waiter);
        reject(errorFactory());
      }, Math.max(1, Number(timeoutMs) || 1));
      this.waiters.add(waiter);
    });
  }
}
