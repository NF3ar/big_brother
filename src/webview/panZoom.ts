export class PanZoom {
  private x = 0;
  private y = 0;
  private scale = 1;
  private moved = false;

  private press: { x: number; y: number } | undefined;

  constructor(
    private readonly viewport: HTMLElement, private readonly content: HTMLElement,
    clicked: (x: number, y: number) => void,
  ) {
    viewport.addEventListener("wheel", (e) => {
      e.preventDefault();
      const box = viewport.getBoundingClientRect();
      this.zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), e.clientX - box.left, e.clientY - box.top);
    }, { passive: false });
    viewport.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      viewport.setPointerCapture(e.pointerId);
      viewport.classList.add("dragging");
      this.press = { x: e.clientX, y: e.clientY };
    });
    viewport.addEventListener("pointermove", (e) => {
      if (!viewport.hasPointerCapture(e.pointerId)) return;
      if (this.press && Math.hypot(e.clientX - this.press.x, e.clientY - this.press.y) < 4) return;
      this.press = undefined;
      this.moved = true;
      this.x += e.movementX;
      this.y += e.movementY;
      this.apply();
    });
    viewport.addEventListener("pointerup", (e) => {
      if (this.press) clicked(e.clientX, e.clientY);
      this.press = undefined;
    });
    new ResizeObserver(() => this.contentChanged()).observe(viewport);
    viewport.addEventListener("lostpointercapture", () => viewport.classList.remove("dragging"));
  }

  contentChanged(): void {
    if (!this.moved) this.fit();
  }

  fit(): void {
    this.moved = false;
    const { clientWidth: width, clientHeight: height } = this.viewport;
    const { offsetWidth, offsetHeight } = this.content;
    if (!width || !height || !offsetWidth || !offsetHeight) return;
    this.scale = Math.min(1.5, (width - 32) / offsetWidth, (height - 32) / offsetHeight);
    this.x = (width - offsetWidth * this.scale) / 2;
    this.y = (height - offsetHeight * this.scale) / 2;
    this.apply();
  }

  private zoom(factor: number, atX: number, atY: number): void {
    this.moved = true;
    const next = Math.min(8, Math.max(0.02, this.scale * factor));
    this.x = atX - (atX - this.x) * (next / this.scale);
    this.y = atY - (atY - this.y) * (next / this.scale);
    this.scale = next;
    this.apply();
  }

  private apply(): void {
    this.content.style.transform = `translate(${this.x}px, ${this.y}px) scale(${this.scale})`;
  }
}
