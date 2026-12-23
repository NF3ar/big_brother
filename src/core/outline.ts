import type { FileFacts, TypeFact } from "./analyzers/analyzer";
import type { Component, Member, Signature } from "./model";

type Details = Pick<Component, "signature" | "members" | "stereotype">;

export function outlineOf({ design }: FileFacts): Map<string, Details> {
  const found = new Map<string, Details>();
  for (const f of design.functions) if (f.signature) found.set(f.name, { signature: f.signature });
  for (const t of design.types) {
    const stereotype = t.kind === "interface" ? "interface" : t.stereotype ?? (t.isAbstract ? "abstract" : undefined);
    const signature: Signature = { takes: t.parameters.map((p) => p.name) };
    const members = [...(found.get(t.name)?.members ?? []), ...membersOf(t, signature)];
    found.set(t.name, { members, ...(t.kind === "class" && { signature }), ...(stereotype && { stereotype }) });
    for (const m of t.methods) if (m.signature) found.set(`${t.name}.${m.name}`, { signature: m.signature });
    for (const name of ["constructor", "__init__"]) if (t.kind === "class") found.set(`${t.name}.${name}`, { signature });
  }
  return found;
}

function membersOf(type: TypeFact, creation: Signature): Member[] {
  const fields = type.fields.map((f): Member => ({
    kind: "field", name: f.name, text: f.typeText ? `${f.name}: ${f.typeText}` : f.name,
    visibility: f.visibility ?? "public", isStatic: f.isStatic, isAbstract: false,
  }));
  const methods = type.methods.map((m): Member => ({
    kind: "method", name: m.name, text: `${m.name}${signatureText(m.signature)}`,
    visibility: m.visibility ?? "public", isStatic: m.isStatic, isAbstract: m.isAbstract === true,
  }));
  const isDataclass = type.stereotype === "dataclass";
  const make: Member[] = type.kind === "class" && creation.takes.length > 0 && !isDataclass
    ? [{ kind: "method", name: "constructor", text: `create${signatureText(creation)}`, visibility: "public", isStatic: false, isAbstract: false }] : [];
  return [...fields, ...make, ...methods];
}

function signatureText(signature: Signature | undefined): string {
  return `(${signature?.takes.join(", ") ?? ""})${signature?.gives ? `: ${signature.gives}` : ""}`;
}
