// Small time-ordered containers. Pure.

/**
 * Statuses arrive ahead of time (the scheduler looks ahead), stamped with the
 * audio time they start sounding. at(now) returns the one that is sounding
 * at `now` and forgets the older ones.
 */
export class StatusQueue<T> {
  private items: { time: number; value: T }[] = [];
  private current: T | null = null;

  constructor(private readonly maxItems = 512) {}

  /** Add a value that takes effect at `time`. Times must not decrease (older ones are dropped if they do). */
  push(time: number, value: T): void {
    while (this.items.length > 0 && (this.items[this.items.length - 1] as { time: number }).time > time) this.items.pop();
    this.items.push({ time, value });
    if (this.items.length > this.maxItems) this.items.splice(0, this.items.length - this.maxItems);
  }

  /** The latest value whose time is <= now (null before the first). */
  at(now: number): T | null {
    let i = 0;
    while (i < this.items.length && (this.items[i] as { time: number }).time <= now) i++;
    if (i > 0) {
      this.current = (this.items[i - 1] as { value: T }).value;
      this.items.splice(0, i);
    }
    return this.current;
  }

  /** Values not yet sounding. */
  get pending(): number {
    return this.items.length;
  }

  clear(): void {
    this.items = [];
    this.current = null;
  }
}

/**
 * A set of listeners called synchronously with each emitted value. A listener
 * that throws is logged and does not stop the others (the audio scheduler
 * emits from its tick and must never be interrupted by a display listener).
 */
export class Listeners<T> {
  private readonly set = new Set<(value: T) => void>();

  /** Add a listener; returns the function that removes it. */
  add(fn: (value: T) => void): () => void {
    this.set.add(fn);
    return () => {
      this.set.delete(fn);
    };
  }

  emit(value: T): void {
    for (const fn of this.set) {
      try {
        fn(value);
      } catch (err) {
        console.error('[audio] listener failed', err);
      }
    }
  }

  get size(): number {
    return this.set.size;
  }
}

/**
 * Audio time that is reaching the speakers now: the context clock minus the
 * output latency (falling back to the base latency, then 0, when the browser
 * does not report it).
 */
export function soundingAudioTime(ctx: { currentTime: number; outputLatency?: number; baseLatency?: number }): number {
  return ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0);
}

/** Fixed-size ring buffer keeping the last `capacity` items. */
export class RingBuffer<T> {
  private buf: T[] = [];
  private head = 0;

  constructor(readonly capacity: number) {}

  push(item: T): void {
    if (this.buf.length < this.capacity) this.buf.push(item);
    else {
      this.buf[this.head] = item;
      this.head = (this.head + 1) % this.capacity;
    }
  }

  /** Oldest first. */
  toArray(): T[] {
    return [...this.buf.slice(this.head), ...this.buf.slice(0, this.head)];
  }

  get size(): number {
    return this.buf.length;
  }

  clear(): void {
    this.buf = [];
    this.head = 0;
  }
}
