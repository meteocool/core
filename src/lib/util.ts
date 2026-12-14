/** What an observer is handed: the subject that changed, and its payload. */
export type ObserverCallback = (subject: string, body: unknown) => void;

/**
 * The hand-rolled observer the capabilities notify through. Subjects are
 * strings ("grid", "loseFocus"), matched by the components that listen.
 */
export class Observable {
  private observers: ObserverCallback[] = [];

  /** Tell `cb` from now on; the function returned has it told no more. */
  addObserver(cb: ObserverCallback): () => void {
    this.observers.push(cb);
    return () => {
      this.observers = this.observers.filter((other) => other !== cb);
    };
  }

  notify(subject: string, body: unknown) {
    this.observers.forEach((h) => h(subject, body));
  }
}
