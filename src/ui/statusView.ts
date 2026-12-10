export interface StatusMessage {
  text: string;
  isError: boolean;
}

/** Centred on-page panel for loading states and errors. */
export class StatusView {
  private readonly el: HTMLDivElement;

  constructor(root: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'status';
    this.el.setAttribute('role', 'status');
    this.el.hidden = true;
    root.append(this.el);
  }

  show(msg: StatusMessage | null): void {
    if (!msg) {
      this.el.hidden = true;
      return;
    }
    this.el.hidden = false;
    this.el.textContent = msg.text;
    this.el.classList.toggle('error', msg.isError);
  }
}
