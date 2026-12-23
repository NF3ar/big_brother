export class ModuleForm {
  private readonly name: HTMLInputElement;
  private readonly path: HTMLInputElement;
  private pathEdited = false;
  root = "";

  constructor(private readonly form: HTMLFormElement, private readonly submit: (name: string, path: string) => void) {
    this.name = form.querySelector("#module-name")!;
    this.path = form.querySelector("#module-path")!;
    this.name.addEventListener("input", () => {
      if (!this.pathEdited) this.path.value = this.root + folderName(this.name.value);
    });
    this.path.addEventListener("input", () => (this.pathEdited = true));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const [name, path] = [this.name.value.trim(), this.path.value.trim()];
      if (!name || !path) return (name ? this.path : this.name).focus();
      this.close();
      this.submit(name, path);
    });
    form.querySelector("#module-cancel")!.addEventListener("click", () => this.close());
  }

  open(x: number, y: number): void {
    this.name.value = "";
    this.path.value = this.root;
    this.pathEdited = false;
    this.form.hidden = false;
    const parent = this.form.parentElement!;
    this.form.style.left = `${Math.max(0, Math.min(x, parent.clientWidth - this.form.offsetWidth))}px`;
    this.form.style.top = `${Math.max(0, Math.min(y, parent.clientHeight - this.form.offsetHeight))}px`;
    this.name.focus();
  }

  close(): void {
    this.form.hidden = true;
  }
}

function folderName(name: string): string {
  return name.normalize("NFKD").replace(/\p{M}/gu, "").trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
}
