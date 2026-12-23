export type ComponentKind = "file" | "class" | "interface" | "function" | "method";
export type RelationKind = "imports" | "inherits" | "calls" | "instantiates" | "event" | "http";
export type ChangeStatus = "unchanged" | "added" | "modified" | "deleted";

export interface Component {
  id: string;
  kind: ComponentKind;
  name: string;
  path: string;
  line: number;
  hash: string;
  parent?: string;
  ownHash?: string;
  stale?: boolean;
  failed?: boolean;
}

export interface Relation {
  from: string;
  to: string;
  kind: RelationKind;
  line: number;
}

export type PatternKind = "singleton" | "adapter" | "factory" | "observer" | "repository" | "injection" | "layered";
export type Confidence = "high" | "medium" | "low";

export interface Participant {
  name: string;
  role: string;
  path: string;
  isFolder?: boolean;
}

export interface Evidence {
  text: string;
  path: string;
  line: number;
}

export interface Pattern {
  id: string;
  kind: PatternKind;
  name: string;
  confidence: Confidence;
  participants: Participant[];
  evidence: Evidence[];
  hash: string;
}

export interface Graph {
  components: Map<string, Component>;
  relations: Map<string, Relation>;
  uses: Map<string, Relation>;
  patterns: Map<string, Pattern>;
}

export interface GraphDiff {
  ownChanges: Set<string>;
  components: Map<string, Component & { status: ChangeStatus }>;
  relations: Map<string, Relation & { status: ChangeStatus }>;
  uses: Map<string, Relation & { status: ChangeStatus }>;
  patterns: Map<string, Pattern & { status: ChangeStatus }>;
}

export function relationKey(r: Pick<Relation, "from" | "to" | "kind">): string {
  return JSON.stringify([r.kind, r.from, r.to]);
}

export function symbolId(path: string, name: string): string {
  return `${path}#${name.replace("#", "private ")}`;
}

export function pathOf(componentId: string): string {
  const hash = componentId.lastIndexOf("#");
  return hash === -1 ? componentId : componentId.slice(0, hash);
}
