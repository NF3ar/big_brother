export const ROOT = "(root)";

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
  signature?: Signature;
  members?: Member[];
  stereotype?: string;
}

export interface Signature {
  takes: string[];
  gives?: string;
  hasResult?: boolean;
}

export interface Member {
  name: string;
  kind: "field" | "method";
  text: string;
  visibility: Visibility;
  isStatic: boolean;
  isAbstract: boolean;
}

export type Visibility = "public" | "protected" | "private";

export interface Holding {
  from: string;
  to: string;
  field: string;
  isCreated: boolean;
}

export type ExternalKind = "client" | "service" | "store";

export interface DataFlow {
  from: string;
  to: string;
  data?: string;
  isOneWay: boolean;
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
  holdings: Map<string, Holding>;
  flows: Map<string, DataFlow>;
}

export interface GraphDiff {
  ownChanges: Set<string>;
  components: Map<string, Component & { status: ChangeStatus }>;
  relations: Map<string, Relation & { status: ChangeStatus }>;
  uses: Map<string, Relation & { status: ChangeStatus }>;
  patterns: Map<string, Pattern & { status: ChangeStatus }>;
  holdings: Map<string, Holding & { status: ChangeStatus }>;
  flows: Map<string, DataFlow & { status: ChangeStatus }>;
  members: Map<string, (Member & { status: ChangeStatus })[]>;
}

export function relationKey(r: Pick<Relation, "from" | "to" | "kind">): string {
  return `${r.kind}\0${r.from}\0${r.to}`;
}

export function symbolId(path: string, name: string): string {
  return `${path}#${name.replace("#", "private ")}`;
}

export function externalId(kind: ExternalKind, name: string): string {
  return `external:${kind}:${name}`;
}

export function externalOf(id: string): { kind: ExternalKind; name: string } | undefined {
  const found = /^external:(client|service|store):(.+)$/s.exec(id);
  return found ? { kind: found[1] as ExternalKind, name: found[2]! } : undefined;
}

export function pathOf(componentId: string): string {
  const hash = componentId.lastIndexOf("#");
  return hash === -1 ? componentId : componentId.slice(0, hash);
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}
