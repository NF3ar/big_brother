import type { ExternalKind, RelationKind, Signature, Visibility } from "../model";
import type { FlowBody } from "../flow/flow";
import type { FileSource } from "../source";

export interface SymbolFact {
  name: string;
  kind: "class" | "interface" | "function" | "method";
  line: number;
  hash: string;
  ownHash?: string;
  http?: { methods: string[]; isComplete: boolean };
}

interface Owned {
  owner?: string;
}

export interface ReferenceFact extends Owned {
  specifier: string;
  symbol?: string;
  member?: string;
  method?: string;
  kind: Extract<RelationKind, "imports" | "inherits" | "calls" | "instantiates">;
  line: number;
}

export interface LocalUseFact extends Owned {
  symbol: string;
  method?: string;
  kind: Extract<RelationKind, "inherits" | "calls" | "instantiates">;
  line: number;
}

export interface MemberCallFact extends Owned {
  method: string;
  field?: string;
  on?: TypeRef;
  fromBase?: boolean;
  line: number;
}

export interface NameRef {
  names: string[];
  specifier?: string;
}

export interface RouteFact extends Owned {
  group?: NameRef;
  isInApp: boolean;
  path: string;
  methods?: string[];
  handler?: NameRef;
  line: number;
}

export interface RoutingFacts {
  groups: { name: string; prefix?: string; isApp: boolean }[];
  routes: RouteFact[];
  mounts: {
    child: NameRef;
    parent?: NameRef;
    isInApp: boolean;
    prefix?: string;
    replacesPrefix: boolean;
  }[];
}

export interface ChannelFact extends Owned {
  kind: Extract<RelationKind, "event" | "http">;
  role: "send" | "receive";
  client?: NameRef;
  name: string;
  line: number;
}

export interface TypeRef {
  name: string;
  specifier?: string;
}

export interface FieldFact {
  name: string;
  line: number;
  isStatic: boolean;
  type?: TypeRef;
  typeText?: string;
  visibility?: Visibility;
  isCreated?: boolean;
  mentions?: TypeRef[];
}

export interface ContactFact extends Owned {
  kind: ExternalKind;
  name: string;
  data?: string;
  direction?: "in" | "out";
  line: number;
}

export interface MethodFact {
  name: string;
  line: number;
  isStatic: boolean;
  isPublic: boolean;
  visibility?: Visibility;
  isAbstract?: boolean;
  signature?: Signature;
  creates: TypeRef[];
  parameterTypes: TypeRef[];
  resultTypes: TypeRef[];
  delegatesTo: string[];
  addsTo: string[];
  notifies: { field: string; direct: boolean }[];
}

export interface ConstructorParameterFact {
  name: string;
  line: number;
  type?: TypeRef;
  isStored: boolean;
}

export interface TypeFact {
  name: string;
  kind: "class" | "interface";
  line: number;
  hash: string;
  stereotype?: string;
  isAbstract: boolean;
  isExported: boolean;
  bases: TypeRef[];
  decorators: string[];
  controlsCreation: boolean;
  parameters: ConstructorParameterFact[];
  fields: FieldFact[];
  methods: MethodFact[];
}

export interface FunctionFact {
  name: string;
  line: number;
  hash: string;
  signature?: Signature;
  creates: TypeRef[];
}

export interface InstanceFact {
  name: string;
  line: number;
  type: TypeRef;
}

export interface ExportFact {
  exported: string;
  name: string;
  specifier?: string;
}

export interface DesignFacts {
  types: TypeFact[];
  functions: FunctionFact[];
  instances: InstanceFact[];
  exports: ExportFact[];
  constructions: { type: TypeRef; line: number }[];
}

export interface FileFacts {
  symbols: SymbolFact[];
  references: ReferenceFact[];
  localUses: LocalUseFact[];
  memberCalls: MemberCallFact[];
  channels: ChannelFact[];
  contacts: ContactFact[];
  routing?: RoutingFacts;
  design: DesignFacts;
  topLevelHash: string;
  hasSyntaxErrors: boolean;
  failed?: boolean;
}

export type Resolver = (fromPath: string, specifier: string) => string | undefined;

export interface Analyzer {
  handles(path: string): boolean;
  parse(path: string, text: string): FileFacts;
  createResolver(source: FileSource): Resolver;
  flow(path: string, text: string, symbol: string): FlowBody[];
}
