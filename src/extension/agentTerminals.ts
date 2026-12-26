import * as vscode from "vscode";
import type { Launcher } from "./sandbox";

const startedHere = new Set<string>();

export function agentTerminals(slug: string): vscode.Terminal[] {
  return vscode.window.terminals.filter((t) => t.exitStatus === undefined && (t.creationOptions.name ?? t.name).startsWith(nameOf(slug)));
}

export function wasStartedHere(slug: string): boolean {
  return startedHere.has(slug);
}

export function startAgent(slug: string, stage: string | undefined, command: string, cwd: vscode.Uri, launcher?: Launcher): void {
  startedHere.add(slug);
  const terminal = vscode.window.createTerminal({
    name: nameOf(slug) + (stage ?? "build"), cwd,
    ...(launcher && { shellPath: launcher.command, shellArgs: [...launcher.args, ...loginShell(vscode.env.shell || "/bin/sh")] }),
  });
  terminal.show();
  terminal.sendText(command);
}

function loginShell(shell: string): string[] {
  return /\/(?:zsh|bash|fish)$/.test(shell) ? [shell, "-l"] : [shell];
}

function nameOf(slug: string): string {
  return `Agent ${slug}: `;
}
