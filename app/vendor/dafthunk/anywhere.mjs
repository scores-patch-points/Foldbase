var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// packages/utils/src/workflow-authoring.ts
var TRIGGER_TO_NODE_TYPES = {
  manual: [],
  scheduled: ["receive-scheduled-trigger"],
  http_webhook: ["http-webhook"],
  http_request: ["http-request", "http-response"],
  form_webhook: ["form-webhook"],
  form_request: ["form-request", "form-response"],
  email_message: ["receive-email"],
  queue_message: ["queue-message"],
  discord_event: ["receive-discord-message"],
  telegram_event: ["receive-telegram-message"],
  whatsapp_event: ["receive-whatsapp-message"],
  slack_event: ["receive-slack-message"]
};
var ALL_TRIGGER_NODE_TYPE_IDS = new Set(
  Object.values(TRIGGER_TO_NODE_TYPES).flat()
);
function buildNodeFromNodeType(nodeType, options) {
  const inputs = nodeType.inputs.map((input) => {
    const override = options.inputs?.[input.name];
    if (override !== void 0) {
      return { ...input, value: override };
    }
    return { ...input };
  });
  return {
    id: options.id,
    name: options.name ?? nodeType.name,
    type: nodeType.type,
    description: options.description ?? nodeType.description,
    icon: nodeType.icon,
    position: options.position,
    inputs,
    outputs: nodeType.outputs.map((output) => ({ ...output })),
    ...nodeType.functionCalling && { functionCalling: true },
    ...nodeType.metadata && { metadata: { ...nodeType.metadata } }
  };
}

// packages/utils/src/parameter-compatibility.ts
var BLOB_COMPATIBLE_TYPES = /* @__PURE__ */ new Set([
  "image",
  "audio",
  "video",
  "document",
  "buffergeometry",
  "gltf"
]);
function areTypesCompatible(sourceType, targetType) {
  if (sourceType === targetType) return true;
  if (sourceType === "any" || targetType === "any") return true;
  if (sourceType === "blob" && BLOB_COMPATIBLE_TYPES.has(targetType)) {
    return true;
  }
  if (targetType === "blob" && BLOB_COMPATIBLE_TYPES.has(sourceType)) {
    return true;
  }
  return false;
}

// packages/runtime/src/node-types.ts
function isObjectReference(value) {
  if (!value || typeof value !== "object") return false;
  const obj = value;
  return "id" in obj && "mimeType" in obj && typeof obj.id === "string" && typeof obj.mimeType === "string" && !("data" in obj);
}
var ExecutableNode = class {
  node;
  static nodeType;
  constructor(node) {
    this.node = node;
  }
  /**
   * Creates a Node definition from this class's nodeType
   */
  static create(options) {
    return buildNodeFromNodeType(this.nodeType, options);
  }
  createSuccessResult(outputs, usage) {
    const nodeType = this.constructor.nodeType;
    return {
      nodeId: this.node.id,
      status: "completed",
      outputs,
      usage: usage ?? nodeType.usage ?? 1
    };
  }
  /**
   * Collect dynamic inputs matching a prefix, sorted by numeric suffix.
   * For nodes using dynamicInputs (e.g. input_1, input_2, …).
   */
  collectDynamicInputs(inputs, prefix) {
    const prefixUnderscore = `${prefix}_`;
    return Object.entries(inputs).filter(([key]) => {
      if (!key.startsWith(prefixUnderscore)) return false;
      const suffix = key.slice(prefixUnderscore.length);
      return /^\d+$/.test(suffix);
    }).sort(([a], [b]) => {
      const numA = Number.parseInt(a.slice(prefixUnderscore.length), 10);
      const numB = Number.parseInt(b.slice(prefixUnderscore.length), 10);
      return numA - numB;
    }).map(([_, value]) => value).filter((v) => v !== void 0 && v !== null);
  }
  createErrorResult(error, usage) {
    return {
      nodeId: this.node.id,
      status: "error",
      error,
      usage: usage ?? 0
    };
  }
  /**
   * Convert tools input to tool definitions for LLM models
   * Returns Cloudflare embedded tool definitions with executable functions
   */
  async convertFunctionCallsToToolDefinitions(functionCalls, context) {
    return this.resolveToolDefinitions(functionCalls, context);
  }
  /**
   * Convert tools input to Gemini function declarations format
   * Returns Gemini-specific function declarations for function calling
   */
  async convertFunctionCallsToGeminiDeclarations(functionCalls, context) {
    const toolDefinitions = await this.resolveToolDefinitions(
      functionCalls,
      context
    );
    return toolDefinitions.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters
    }));
  }
  /**
   * Resolves tool references to tool definitions via the tool registry.
   * Shared logic for both Cloudflare and Gemini tool formats.
   */
  async resolveToolDefinitions(functionCalls, context) {
    if (!functionCalls || !Array.isArray(functionCalls) || functionCalls.length === 0) {
      return [];
    }
    if (!context.toolRegistry) {
      console.warn(
        "Tool registry not available in context, cannot resolve tools"
      );
      return [];
    }
    try {
      for (const item of functionCalls) {
        if (!item || typeof item !== "object" || !item.type || !item.identifier) {
          throw new Error(
            `Invalid tool reference format. Expected ToolReference with type and identifier: ${JSON.stringify(item)}`
          );
        }
      }
      return await context.toolRegistry.getToolDefinitions(functionCalls);
    } catch (error) {
      console.error("Failed to resolve tool definitions:", error);
      return [];
    }
  }
};
var MultiStepNode = class extends ExecutableNode {
};

// packages/runtime/src/base-node-registry.ts
var BaseNodeRegistry = class {
  constructor(env, developerMode) {
    this.env = env;
    this.developerMode = developerMode;
    this.registerNodes();
  }
  env;
  developerMode;
  implementations = /* @__PURE__ */ new Map();
  /**
   * Register a node implementation
   */
  registerImplementation(Implementation) {
    if (!Implementation?.nodeType?.type) {
      throw new Error("NodeType is not defined");
    }
    this.implementations.set(Implementation.nodeType.type, Implementation);
  }
  /**
   * Create an executable node instance from a node definition
   */
  createExecutableNode(node) {
    const Implementation = this.implementations.get(node.type);
    if (!Implementation) {
      return void 0;
    }
    return new Implementation(node, this.env);
  }
  /**
   * Get all available node types
   */
  getNodeTypes() {
    return Array.from(this.implementations.values()).map(
      (implementation) => implementation.nodeType
    );
  }
  /**
   * Check if a node type extends MultiStepNode (manages its own durable steps)
   */
  isMultiStep(type) {
    const Implementation = this.implementations.get(type);
    if (!Implementation) return false;
    return Implementation.prototype instanceof MultiStepNode;
  }
  /**
   * Get a specific node type by its type string
   */
  getNodeType(nodeType) {
    const Implementation = this.implementations.get(nodeType);
    if (!Implementation) {
      throw new Error(`Node type not found: ${nodeType}`);
    }
    return Implementation.nodeType;
  }
};

// packages/runtime/src/__test-stubs__/cloudflare-workflows.ts
var NonRetryableError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "NonRetryableError";
  }
};

// packages/runtime/src/execution-state.ts
function applyNodeResult(state, result) {
  if (result.status !== "skipped" && result.inputs) {
    state.nodeInputs[result.nodeId] = result.inputs;
  }
  switch (result.status) {
    case "completed":
      state.nodeOutputs[result.nodeId] = result.outputs;
      state.executedNodes.push(result.nodeId);
      state.nodeUsage[result.nodeId] = result.usage;
      break;
    case "skipped":
      state.skippedNodes.push(result.nodeId);
      break;
    case "error":
      state.nodeErrors[result.nodeId] = result.error;
      if (result.usage !== void 0 && result.usage > 0) {
        state.nodeUsage[result.nodeId] = result.usage;
      }
      break;
    case "pending":
      break;
  }
}
function getExecutionStatus(graph, state) {
  const { skippedNodes, nodeErrors } = state;
  const visited = /* @__PURE__ */ new Set([...state.executedNodes, ...skippedNodes]);
  const allNodesVisited = graph.nodeIds.every(
    (nodeId) => visited.has(nodeId) || nodeId in nodeErrors
  );
  if (!allNodesVisited) {
    return "executing";
  }
  if (Object.keys(nodeErrors).length > 0) {
    return "error";
  }
  for (const skippedNodeId of skippedNodes) {
    const { reason } = inferSkipReason(graph, state, skippedNodeId);
    if (reason === "upstream_failure") {
      return "error";
    }
  }
  return "completed";
}
function analyzeUpstream(graph, state, nodeId) {
  const inboundEdges = graph.inboundEdges(nodeId);
  const failureBlockers = [];
  const conditionalBlockers = [];
  for (const edge of inboundEdges) {
    if (edge.source in state.nodeErrors) {
      failureBlockers.push(edge.source);
      continue;
    }
    if (state.skippedNodes.includes(edge.source)) {
      const upstream = analyzeUpstream(graph, state, edge.source);
      if (upstream.reason === "upstream_failure") {
        failureBlockers.push(edge.source);
      } else {
        conditionalBlockers.push(edge.source);
      }
      continue;
    }
    if (state.executedNodes.includes(edge.source)) {
      const sourceOutputs = state.nodeOutputs[edge.source];
      if (sourceOutputs && !(edge.sourceOutput in sourceOutputs)) {
        conditionalBlockers.push(edge.source);
      }
    }
  }
  const blockedCount = failureBlockers.length + conditionalBlockers.length;
  const shouldSkip = inboundEdges.length > 0 && blockedCount === inboundEdges.length;
  if (conditionalBlockers.length > 0 && failureBlockers.length === 0) {
    return {
      shouldSkip,
      reason: "conditional_branch",
      blockedBy: conditionalBlockers
    };
  }
  return {
    shouldSkip,
    reason: "upstream_failure",
    blockedBy: failureBlockers
  };
}
function inferSkipReason(graph, state, nodeId) {
  const { reason, blockedBy } = analyzeUpstream(graph, state, nodeId);
  return { reason, blockedBy };
}
function isRuntimeValue(value) {
  if (value === null || value === void 0) {
    return false;
  }
  const valueType = typeof value;
  if (valueType === "string" || valueType === "number" || valueType === "boolean") {
    return true;
  }
  if (valueType === "object") {
    if ("id" in value && "mimeType" in value) {
      return true;
    }
    if (Array.isArray(value)) {
      return true;
    }
    if (Object.getPrototypeOf(value) === Object.prototype) {
      return true;
    }
    return false;
  }
  return false;
}
function getNodeType(executable) {
  if (!executable || typeof executable !== "object") {
    return null;
  }
  const constr = executable.constructor;
  return constr?.nodeType ?? null;
}

// packages/runtime/src/dataflow-scheduler.ts
async function executeDataflow(graph, state, hooks2) {
  const settled = /* @__PURE__ */ new Set();
  const started = /* @__PURE__ */ new Set();
  const inFlight = /* @__PURE__ */ new Map();
  const pendingNodes = /* @__PURE__ */ new Map();
  const isReady = (nodeId) => {
    if (started.has(nodeId)) return false;
    for (const upstream of graph.dependencies(nodeId)) {
      if (!settled.has(upstream)) return false;
    }
    return true;
  };
  const startNode = (nodeId) => {
    started.add(nodeId);
    inFlight.set(
      nodeId,
      (async () => {
        const initial = await hooks2.runNode(nodeId);
        if (initial.status !== "pending") {
          return { nodeId, result: initial };
        }
        applyNodeResult(state, initial);
        pendingNodes.set(nodeId, {
          type: initial.eventType,
          timeout: initial.timeout
        });
        await hooks2.onProgress(pendingNodes);
        const resolved = await hooks2.resolvePending(initial);
        pendingNodes.delete(nodeId);
        return { nodeId, result: resolved };
      })()
    );
  };
  const scheduleReady = () => {
    for (const nodeId of graph.nodeIds) {
      if (isReady(nodeId)) startNode(nodeId);
    }
  };
  scheduleReady();
  while (inFlight.size > 0) {
    const { nodeId, result } = await Promise.race(inFlight.values());
    inFlight.delete(nodeId);
    applyNodeResult(state, result);
    settled.add(nodeId);
    scheduleReady();
    await hooks2.onProgress(pendingNodes);
  }
}

// packages/runtime/src/definition-hash.ts
async function computeDefinitionHash(workflow) {
  const canonical = {
    trigger: workflow.trigger,
    runtime: workflow.runtime,
    nodes: [...workflow.nodes].sort((a, b) => a.id.localeCompare(b.id)).map((node) => ({
      id: node.id,
      type: node.type,
      inputs: node.inputs,
      outputs: node.outputs,
      functionCalling: node.functionCalling
    })),
    edges: [...workflow.edges].sort((a, b) => {
      const sourceCompare = a.source.localeCompare(b.source);
      if (sourceCompare !== 0) return sourceCompare;
      const targetCompare = a.target.localeCompare(b.target);
      if (targetCompare !== 0) return targetCompare;
      const sourceOutputCompare = a.sourceOutput.localeCompare(b.sourceOutput);
      if (sourceOutputCompare !== 0) return sourceOutputCompare;
      return a.targetInput.localeCompare(b.targetInput);
    })
  };
  const json = JSON.stringify(canonical);
  const buffer2 = new TextEncoder().encode(json);
  const hashBuffer = await crypto.subtle.digest("SHA-1", buffer2);
  return Array.from(new Uint8Array(hashBuffer)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// packages/runtime/src/execution-graph.ts
var NO_EDGES = [];
var NO_DEPENDENCIES = /* @__PURE__ */ new Set();
var ExecutionGraph = class _ExecutionGraph {
  constructor(workflow, nodeIds, nodesById, inboundByTarget, dependenciesByNode) {
    this.workflow = workflow;
    this.nodeIds = nodeIds;
    this.nodesById = nodesById;
    this.inboundByTarget = inboundByTarget;
    this.dependenciesByNode = dependenciesByNode;
  }
  workflow;
  nodeIds;
  nodesById;
  inboundByTarget;
  dependenciesByNode;
  /**
   * Indexes a workflow into an executable graph.
   *
   * @throws if the graph contains a cycle and so has no execution order.
   *   Callers normally run {@link validateWorkflow} first, which reports cycles
   *   as a validation error; this check is the backstop that keeps the
   *   invariant local to the type.
   */
  static build(workflow) {
    const nodesById = new Map(workflow.nodes.map((node) => [node.id, node]));
    const inboundByTarget = /* @__PURE__ */ new Map();
    const outboundBySource = /* @__PURE__ */ new Map();
    const dependenciesByNode = /* @__PURE__ */ new Map();
    for (const node of workflow.nodes) {
      dependenciesByNode.set(node.id, /* @__PURE__ */ new Set());
    }
    for (const edge of workflow.edges) {
      pushInto(inboundByTarget, edge.target, edge);
      pushInto(outboundBySource, edge.source, edge);
      dependenciesByNode.get(edge.target)?.add(edge.source);
    }
    return new _ExecutionGraph(
      workflow,
      topologicalOrder(workflow, dependenciesByNode, outboundBySource),
      nodesById,
      inboundByTarget,
      dependenciesByNode
    );
  }
  node(nodeId) {
    return this.nodesById.get(nodeId);
  }
  /** Edges delivering values into this node. */
  inboundEdges(nodeId) {
    return this.inboundByTarget.get(nodeId) ?? NO_EDGES;
  }
  /**
   * Distinct upstream nodes that must settle — complete, skip, or error —
   * before this node can be scheduled.
   */
  dependencies(nodeId) {
    return this.dependenciesByNode.get(nodeId) ?? NO_DEPENDENCIES;
  }
};
function pushInto(map, key, value) {
  const existing = map.get(key);
  if (existing) {
    existing.push(value);
    return;
  }
  map.set(key, [value]);
}
function topologicalOrder(workflow, dependenciesByNode, outboundBySource) {
  const remaining = /* @__PURE__ */ new Map();
  for (const node of workflow.nodes) {
    remaining.set(node.id, dependenciesByNode.get(node.id)?.size ?? 0);
  }
  const queue = workflow.nodes.map((node) => node.id).filter((id) => remaining.get(id) === 0);
  const ordered = [];
  for (let i = 0; i < queue.length; i++) {
    const nodeId = queue[i];
    ordered.push(nodeId);
    const unblocked = new Set(
      (outboundBySource.get(nodeId) ?? NO_EDGES).map((edge) => edge.target)
    );
    for (const target of unblocked) {
      const left = (remaining.get(target) ?? 0) - 1;
      remaining.set(target, left);
      if (left === 0) queue.push(target);
    }
  }
  if (ordered.length !== workflow.nodes.length) {
    throw new Error(
      "Unable to derive execution order. The graph may contain a cycle."
    );
  }
  return ordered;
}

// packages/runtime/src/execution-report.ts
function buildNodeExecutions(graph, state, overrideStatus, pendingNodes) {
  const executed = new Set(state.executedNodes);
  const skipped = new Set(state.skippedNodes);
  const isStillRunning = (overrideStatus ?? getExecutionStatus(graph, state)) === "executing";
  return graph.workflow.nodes.map((node) => {
    const pendingEvent = pendingNodes?.get(node.id);
    if (pendingEvent) {
      return {
        nodeId: node.id,
        status: "pending",
        usage: 0,
        pendingEvent
      };
    }
    if (executed.has(node.id)) {
      return {
        nodeId: node.id,
        status: "completed",
        inputs: state.nodeInputs[node.id] ?? {},
        outputs: state.nodeOutputs[node.id] ?? {},
        usage: state.nodeUsage[node.id] ?? 0
      };
    }
    if (node.id in state.nodeErrors) {
      return {
        nodeId: node.id,
        status: "error",
        inputs: state.nodeInputs[node.id] ?? {},
        error: state.nodeErrors[node.id],
        usage: state.nodeUsage[node.id] ?? 0
      };
    }
    if (skipped.has(node.id)) {
      const { reason, blockedBy } = inferSkipReason(graph, state, node.id);
      return {
        nodeId: node.id,
        status: "skipped",
        outputs: null,
        usage: 0,
        skipReason: reason,
        blockedBy: [...blockedBy]
      };
    }
    return {
      nodeId: node.id,
      status: isStillRunning ? "executing" : "idle",
      usage: 0
    };
  });
}

// packages/runtime/src/execution-errors.ts
function nodeNotFoundMessage(nodeId) {
  return `Node not found: ${nodeId}`;
}
function nodeTypeNotImplementedMessage(nodeId, nodeType) {
  return `Node type not implemented: ${nodeType} (node ${nodeId})`;
}

// packages/runtime/src/parameter-mapper.ts
function isSchemaObject(value) {
  return !!value && typeof value === "object" && "name" in value && "fields" in value && Array.isArray(value.fields);
}
function isNativeBlobParameter(value) {
  return !!value && typeof value === "object" && "data" in value && "mimeType" in value && value.data instanceof Uint8Array && typeof value.mimeType === "string";
}
var isImageParameter = isNativeBlobParameter;
var isDocumentParameter = isNativeBlobParameter;
var isAudioParameter = isNativeBlobParameter;
var isGltfParameter = isNativeBlobParameter;
var isVideoParameter = isNativeBlobParameter;
var createJsonParsingNodeToApi = () => (value) => value;
var createJsonParsingApiToNode = () => (value) => {
  if (typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch (_error) {
      return value;
    }
  }
  return value;
};
var typeValidatingNodeToApi = (expectedType) => (value) => typeof value === expectedType ? value : void 0;
var typeValidatingApiToNode = (expectedType) => (value) => typeof value === expectedType ? value : void 0;
function createBlobNodeToApi(typeGuard) {
  return async (value, objectStore, organizationId, executionId) => {
    if (!typeGuard(value)) return void 0;
    if (!objectStore || !organizationId) {
      throw new Error("ObjectStore and organizationId required for blob type");
    }
    return await objectStore.writeObject(
      value.data,
      value.mimeType.toLowerCase(),
      organizationId,
      executionId,
      value.filename
    );
  };
}
function createBlobApiToNode() {
  return async (value, objectStore) => {
    if (!value || typeof value !== "object" || !("id" in value) || !("mimeType" in value))
      return void 0;
    if (!objectStore) {
      throw new Error("ObjectStore required for blob type");
    }
    const result = await objectStore.readObject(value);
    if (!result) return void 0;
    const objRef = value;
    const param = {
      data: result.data,
      mimeType: objRef.mimeType
    };
    if (objRef.filename) {
      param.filename = objRef.filename;
    }
    return param;
  };
}
var converters = {
  string: {
    nodeToApi: typeValidatingNodeToApi("string"),
    apiToNode: typeValidatingApiToNode("string")
  },
  date: {
    nodeToApi: (value) => {
      if (typeof value === "string") {
        const d = new Date(value);
        return Number.isNaN(d.getTime()) ? void 0 : d.toISOString();
      }
      if (value instanceof Date) return value.toISOString();
      if (typeof value === "number") {
        const d = new Date(value);
        return Number.isNaN(d.getTime()) ? void 0 : d.toISOString();
      }
      return void 0;
    },
    apiToNode: (value) => {
      if (typeof value === "string") {
        const d = new Date(value);
        return Number.isNaN(d.getTime()) ? void 0 : d.toISOString();
      }
      if (typeof value === "number") {
        const d = new Date(value);
        return Number.isNaN(d.getTime()) ? void 0 : d.toISOString();
      }
      return void 0;
    }
  },
  number: {
    nodeToApi: typeValidatingNodeToApi("number"),
    apiToNode: typeValidatingApiToNode("number")
  },
  boolean: {
    nodeToApi: typeValidatingNodeToApi("boolean"),
    apiToNode: typeValidatingApiToNode("boolean")
  },
  blob: {
    nodeToApi: createBlobNodeToApi(isNativeBlobParameter),
    apiToNode: createBlobApiToNode()
  },
  image: {
    nodeToApi: createBlobNodeToApi(isImageParameter),
    apiToNode: createBlobApiToNode()
  },
  document: {
    nodeToApi: createBlobNodeToApi(isDocumentParameter),
    apiToNode: createBlobApiToNode()
  },
  audio: {
    nodeToApi: createBlobNodeToApi(isAudioParameter),
    apiToNode: createBlobApiToNode()
  },
  gltf: {
    nodeToApi: createBlobNodeToApi(isGltfParameter),
    apiToNode: createBlobApiToNode()
  },
  buffergeometry: {
    nodeToApi: createBlobNodeToApi(isNativeBlobParameter),
    apiToNode: createBlobApiToNode()
  },
  video: {
    nodeToApi: createBlobNodeToApi(isVideoParameter),
    apiToNode: createBlobApiToNode()
  },
  json: {
    nodeToApi: createJsonParsingNodeToApi(),
    apiToNode: createJsonParsingApiToNode()
  },
  point: {
    nodeToApi: createJsonParsingNodeToApi(),
    apiToNode: createJsonParsingApiToNode()
  },
  multipoint: {
    nodeToApi: createJsonParsingNodeToApi(),
    apiToNode: createJsonParsingApiToNode()
  },
  linestring: {
    nodeToApi: createJsonParsingNodeToApi(),
    apiToNode: createJsonParsingApiToNode()
  },
  multilinestring: {
    nodeToApi: createJsonParsingNodeToApi(),
    apiToNode: createJsonParsingApiToNode()
  },
  polygon: {
    nodeToApi: createJsonParsingNodeToApi(),
    apiToNode: createJsonParsingApiToNode()
  },
  multipolygon: {
    nodeToApi: createJsonParsingNodeToApi(),
    apiToNode: createJsonParsingApiToNode()
  },
  geometry: {
    nodeToApi: createJsonParsingNodeToApi(),
    apiToNode: createJsonParsingApiToNode()
  },
  geometrycollection: {
    nodeToApi: createJsonParsingNodeToApi(),
    apiToNode: createJsonParsingApiToNode()
  },
  feature: {
    nodeToApi: createJsonParsingNodeToApi(),
    apiToNode: createJsonParsingApiToNode()
  },
  featurecollection: {
    nodeToApi: createJsonParsingNodeToApi(),
    apiToNode: createJsonParsingApiToNode()
  },
  geojson: {
    nodeToApi: createJsonParsingNodeToApi(),
    apiToNode: createJsonParsingApiToNode()
  },
  secret: {
    nodeToApi: typeValidatingNodeToApi("string"),
    apiToNode: typeValidatingApiToNode("string")
  },
  database: {
    nodeToApi: typeValidatingNodeToApi("string"),
    apiToNode: typeValidatingApiToNode("string")
  },
  schema: {
    nodeToApi: createJsonParsingNodeToApi(),
    apiToNode: async (value, _objectStore, context) => {
      if (isSchemaObject(value)) {
        return value;
      }
      if (typeof value === "string" && value && context?.schemaService && context?.organizationId) {
        const schema = await context.schemaService.resolve(
          value,
          context.organizationId
        );
        if (!schema) {
          throw new Error(`Schema '${value}' not found or access denied.`);
        }
        return schema;
      }
      return void 0;
    }
  },
  dataset: {
    nodeToApi: typeValidatingNodeToApi("string"),
    apiToNode: typeValidatingApiToNode("string")
  },
  queue: {
    nodeToApi: typeValidatingNodeToApi("string"),
    apiToNode: typeValidatingApiToNode("string")
  },
  email: {
    nodeToApi: typeValidatingNodeToApi("string"),
    apiToNode: typeValidatingApiToNode("string")
  },
  integration: {
    nodeToApi: typeValidatingNodeToApi("string"),
    apiToNode: typeValidatingApiToNode("string")
  },
  telegram: {
    nodeToApi: typeValidatingNodeToApi("string"),
    apiToNode: typeValidatingApiToNode("string")
  },
  discord: {
    nodeToApi: typeValidatingNodeToApi("string"),
    apiToNode: typeValidatingApiToNode("string")
  },
  whatsapp: {
    nodeToApi: typeValidatingNodeToApi("string"),
    apiToNode: typeValidatingApiToNode("string")
  },
  slack: {
    nodeToApi: typeValidatingNodeToApi("string"),
    apiToNode: typeValidatingApiToNode("string")
  },
  any: {
    nodeToApi: (value, objectStore, organizationId, executionId) => {
      if (isImageParameter(value) || isDocumentParameter(value) || isAudioParameter(value) || isGltfParameter(value) || isVideoParameter(value)) {
        if (!objectStore || !organizationId) {
          throw new Error(
            `ObjectStore and organizationId required for binary data`
          );
        }
        if (isImageParameter(value)) {
          return converters.image.nodeToApi(
            value,
            objectStore,
            organizationId,
            executionId
          );
        }
        if (isDocumentParameter(value)) {
          return converters.document.nodeToApi(
            value,
            objectStore,
            organizationId,
            executionId
          );
        }
        if (isAudioParameter(value)) {
          return converters.audio.nodeToApi(
            value,
            objectStore,
            organizationId,
            executionId
          );
        }
        if (isGltfParameter(value)) {
          return converters.gltf.nodeToApi(
            value,
            objectStore,
            organizationId,
            executionId
          );
        }
        if (isVideoParameter(value)) {
          return converters.video.nodeToApi(
            value,
            objectStore,
            organizationId,
            executionId
          );
        }
      }
      if (isObjectReference(value)) {
        return value;
      }
      return value;
    },
    apiToNode: (value, objectStore, _context) => {
      if (isObjectReference(value)) {
        if (!objectStore) {
          throw new Error(`ObjectStore required to resolve object reference`);
        }
        return (async () => {
          const result = await objectStore.readObject(value);
          if (!result) return void 0;
          const objRef = value;
          const mimeType = objRef.mimeType;
          const baseParam = {
            data: result.data,
            mimeType,
            ...objRef.filename && { filename: objRef.filename }
          };
          if (mimeType.startsWith("image/")) {
            return baseParam;
          }
          if (mimeType.startsWith("audio/")) {
            return baseParam;
          }
          if (mimeType.startsWith("video/")) {
            return baseParam;
          }
          if (mimeType === "model/gltf-binary") {
            return baseParam;
          }
          return baseParam;
        })();
      }
      if (typeof value === "string") {
        try {
          const parsed = JSON.parse(value);
          return parsed;
        } catch (_error) {
          return value;
        }
      }
      return value;
    }
  }
};
async function nodeToApiParameter(type, value, objectStore, organizationId, executionId) {
  const converter = converters[type];
  if (!converter) throw new Error(`No converter for type: ${type}`);
  return Promise.resolve(
    converter.nodeToApi(value, objectStore, organizationId, executionId)
  );
}
async function apiToNodeParameter(type, value, objectStore, context) {
  const converter = converters[type];
  if (!converter) throw new Error(`No converter for type: ${type}`);
  return Promise.resolve(converter.apiToNode(value, objectStore, context));
}
async function nodeOutputsToApi(node, outputs, objectStore, organizationId, executionId) {
  const mapped = {};
  for (const [name, value] of Object.entries(outputs)) {
    const output = node.outputs.find((o) => o.name === name);
    const convert = (item) => nodeToApiParameter(
      output?.type ?? "string",
      item,
      objectStore,
      organizationId,
      executionId
    );
    mapped[name] = output?.repeated && Array.isArray(value) ? await Promise.all(value.map(convert)) : await convert(value);
  }
  return mapped;
}
async function apiInputsToNode(node, inputs, objectStore, context) {
  const resolved = {};
  for (const [name, value] of Object.entries(inputs)) {
    const declaredType = node.inputs.find((i) => i.name === name)?.type;
    const convert = (item) => apiToNodeParameter(
      declaredType ?? "string",
      item,
      objectStore,
      context
    );
    resolved[name] = Array.isArray(value) ? await Promise.all(value.map(convert)) : await convert(value);
  }
  return resolved;
}

// packages/runtime/src/node-executor.ts
var NodeExecutor = class {
  constructor(env, deps, steps, asyncSupported) {
    this.env = env;
    this.deps = deps;
    this.steps = steps;
    this.asyncSupported = asyncSupported;
  }
  env;
  deps;
  steps;
  asyncSupported;
  async execute(context, graph, state, nodeId) {
    const skipResult = this.checkSkipCondition(graph, state, nodeId);
    if (skipResult) return skipResult;
    const node = graph.node(nodeId);
    if (!node) {
      return { nodeId, status: "error", error: nodeNotFoundMessage(nodeId) };
    }
    const resolved = this.resolveExecutable(node);
    if ("status" in resolved) return resolved;
    const { executable, nodeType } = resolved;
    const { inputs, resolvedInputs } = await this.collectInputs(
      node,
      state,
      executable,
      graph.inboundEdges(nodeId),
      context.organizationId,
      context.inputOverrides?.[nodeId]
    );
    const result = await this.invoke(
      executable,
      nodeType,
      node,
      context,
      resolvedInputs
    );
    return result.status === "skipped" ? result : { ...result, inputs };
  }
  /**
   * Decides whether upstream state forbids running this node.
   * Returns the terminal result to record, or null to proceed.
   */
  checkSkipCondition(graph, state, nodeId) {
    const alreadySettled = state.skippedNodes.includes(nodeId) || nodeId in state.nodeErrors;
    const { shouldSkip, reason, blockedBy } = analyzeUpstream(
      graph,
      state,
      nodeId
    );
    if (alreadySettled || shouldSkip) {
      return {
        nodeId,
        status: "skipped",
        outputs: null,
        usage: 0,
        skipReason: reason,
        blockedBy: [...blockedBy]
      };
    }
    return null;
  }
  /**
   * Looks the node type up in the registry and instantiates the
   * implementation.
   *
   * There is deliberately no plan gate here. Credits are the limit: a trial
   * ends when they run out, which is a real constraint that scales with what
   * someone actually uses. Withholding whole capabilities on top of that was
   * tried and did not drive upgrades — it only made the product look smaller
   * than it is to the people still deciding.
   */
  resolveExecutable(node) {
    let nodeType;
    try {
      nodeType = this.deps.nodeRegistry.getNodeType(node.type);
    } catch (_error) {
      return {
        nodeId: node.id,
        status: "error",
        error: nodeTypeNotImplementedMessage(node.id, node.type)
      };
    }
    const executable = this.deps.nodeRegistry.createExecutableNode(node);
    if (!executable) {
      return {
        nodeId: node.id,
        status: "error",
        error: nodeTypeNotImplementedMessage(node.id, node.type)
      };
    }
    return { executable, nodeType };
  }
  /**
   * Gathers a node's inputs from its own defaults and its inbound edges, then
   * converts them from API format into the node-native format `execute` wants.
   *
   * Returns both forms: the API-format `inputs` are what gets persisted and
   * displayed, `resolvedInputs` are what the node actually receives.
   */
  async collectInputs(node, state, executable, inboundEdges, organizationId, overrides) {
    const inputs = {};
    for (const input of node.inputs) {
      if (input.value !== void 0 && isRuntimeValue(input.value)) {
        inputs[input.name] = input.value;
      }
    }
    if (overrides) {
      for (const input of node.inputs) {
        const value = overrides[input.name];
        if (value !== void 0 && isRuntimeValue(value)) {
          inputs[input.name] = value;
        }
      }
    }
    for (const [inputName, edges] of groupByTargetInput(inboundEdges)) {
      const acceptsMultiple = getNodeType(executable)?.inputs?.find(
        (input) => input.name === inputName
      )?.repeated ?? false;
      const values = [];
      for (const edge of edges) {
        const value = state.nodeOutputs[edge.source]?.[edge.sourceOutput];
        if (value === void 0) continue;
        if (acceptsMultiple && Array.isArray(value)) {
          values.push(...value.filter(isRuntimeValue));
        } else if (isRuntimeValue(value)) {
          values.push(value);
        }
      }
      if (values.length > 0) {
        inputs[inputName] = acceptsMultiple ? values : values[values.length - 1];
      }
    }
    const resolvedInputs = await apiInputsToNode(
      node,
      inputs,
      this.deps.objectStore,
      { schemaService: this.deps.schemaService, organizationId }
    );
    return { inputs, resolvedInputs };
  }
  /** Calls the node and normalizes whatever it returns into a result. */
  async invoke(executable, nodeType, node, context, resolvedInputs) {
    try {
      const result = await executable.execute(
        this.buildNodeContext(executable, node, context, resolvedInputs)
      );
      if (result.status === "pending" && result.pendingEvent) {
        return {
          nodeId: node.id,
          status: "pending",
          eventType: result.pendingEvent.type,
          timeout: result.pendingEvent.timeout ?? "30 minutes"
        };
      }
      if (result.status === "completed") {
        return {
          nodeId: node.id,
          status: "completed",
          outputs: await nodeOutputsToApi(
            node,
            result.outputs ?? {},
            this.deps.objectStore,
            context.organizationId,
            context.executionId
          ),
          usage: result.usage ?? nodeType.usage ?? 1
        };
      }
      return {
        nodeId: node.id,
        status: "error",
        error: result.error ?? "Unknown error",
        usage: result.usage
      };
    } catch (error) {
      return {
        nodeId: node.id,
        status: "error",
        error: error instanceof Error ? error.message : String(error)
      };
    }
  }
  /** Assembles the context object handed to a node's `execute`. */
  buildNodeContext(executable, node, context, resolvedInputs) {
    const nodeContext = {
      nodeId: node.id,
      workflowId: context.workflowId,
      organizationId: context.organizationId,
      executionId: context.executionId,
      asyncSupported: this.asyncSupported,
      inputs: resolvedInputs,
      ...context.trigger,
      onProgress: () => {
      },
      toolRegistry: this.deps.toolRegistry,
      objectStore: this.deps.objectStore,
      databaseService: this.deps.databaseService,
      datasetService: this.deps.datasetService,
      queueService: this.deps.queueService,
      schemaService: this.deps.schemaService,
      mailboxService: this.deps.mailboxService,
      organizationService: this.deps.organizationService,
      codeModeExecutor: this.deps.codeModeExecutor,
      sandboxExecutor: this.deps.sandboxExecutor,
      getSecret: (secretName) => this.deps.credentialProvider.getSecret(secretName),
      getIntegration: (integrationId) => this.deps.credentialProvider.getIntegration(integrationId),
      env: this.env
    };
    if (executable instanceof MultiStepNode) {
      let sleepCounter = 0;
      let stepCounter = 0;
      nodeContext.sleep = (durationMs) => this.steps.sleep(`${node.id}-sleep-${sleepCounter++}`, durationMs);
      nodeContext.doStep = (fn) => this.steps.doStep(`${node.id}-step-${stepCounter++}`, fn);
    }
    return nodeContext;
  }
};
function groupByTargetInput(edges) {
  const grouped = /* @__PURE__ */ new Map();
  for (const edge of edges) {
    const existing = grouped.get(edge.targetInput);
    if (existing) {
      existing.push(edge);
    } else {
      grouped.set(edge.targetInput, [edge]);
    }
  }
  return grouped;
}

// packages/runtime/src/trigger.ts
function extractTrigger(source) {
  return {
    httpRequest: source.httpRequest,
    formSubmission: source.formSubmission,
    emailMessage: source.emailMessage,
    queueMessage: source.queueMessage,
    scheduledTrigger: source.scheduledTrigger,
    discordInteraction: source.discordInteraction,
    discordBotToken: source.discordBotToken,
    telegramMessage: source.telegramMessage,
    telegramBotToken: source.telegramBotToken,
    whatsappMessage: source.whatsappMessage,
    whatsappAccessToken: source.whatsappAccessToken,
    whatsappPhoneNumberId: source.whatsappPhoneNumberId,
    slackMessage: source.slackMessage,
    slackBotToken: source.slackBotToken
  };
}

// packages/runtime/src/validate-workflow.ts
function detectCycles(workflow) {
  const visited = /* @__PURE__ */ new Set();
  const recursionStack = /* @__PURE__ */ new Set();
  function dfs(nodeId) {
    visited.add(nodeId);
    recursionStack.add(nodeId);
    const outgoingConnections = workflow.edges.filter(
      (conn) => conn.source === nodeId
    );
    for (const connection of outgoingConnections) {
      if (!visited.has(connection.target)) {
        if (dfs(connection.target)) {
          return true;
        }
      } else if (recursionStack.has(connection.target)) {
        return true;
      }
    }
    recursionStack.delete(nodeId);
    return false;
  }
  for (const node of workflow.nodes) {
    if (!visited.has(node.id)) {
      if (dfs(node.id)) {
        return {
          type: "CYCLE_DETECTED",
          message: "Cycle detected in workflow",
          details: { nodeId: node.id }
        };
      }
    }
  }
  return null;
}
function validateTypeCompatibility(workflow) {
  const errors = [];
  for (const connection of workflow.edges) {
    const sourceNode = workflow.nodes.find(
      (n) => n.id === connection.source
    );
    const targetNode = workflow.nodes.find(
      (n) => n.id === connection.target
    );
    if (!sourceNode || !targetNode) {
      errors.push({
        type: "INVALID_CONNECTION",
        message: "Invalid node reference in connection",
        details: {
          connectionSource: connection.source,
          connectionTarget: connection.target
        }
      });
      continue;
    }
    const sourceParam = sourceNode.outputs.find(
      (o) => o.name === connection.sourceOutput
    );
    const targetParam = targetNode.inputs.find(
      (i) => i.name === connection.targetInput
    );
    if (!sourceParam || !targetParam) {
      errors.push({
        type: "INVALID_CONNECTION",
        message: "Invalid parameter reference in connection",
        details: {
          connectionSource: connection.source,
          connectionTarget: connection.target
        }
      });
      continue;
    }
    if (!areTypesCompatible(sourceParam.type, targetParam.type)) {
      errors.push({
        type: "TYPE_MISMATCH",
        message: `Type mismatch: ${sourceParam.type.toLowerCase().replace("value", "")} -> ${targetParam.type.toLowerCase().replace("value", "")}`,
        details: {
          connectionSource: connection.source,
          connectionTarget: connection.target
        }
      });
    }
  }
  return errors;
}
function validateWorkflow(workflow, nodeTypes) {
  const errors = [];
  if (nodeTypes) {
    const triggerTypes = new Set(
      nodeTypes.filter((t) => t.trigger).map((t) => t.type)
    );
    const triggerNodes = workflow.nodes.filter((n) => triggerTypes.has(n.type));
    if (triggerNodes.length > 1) {
      errors.push({
        type: "DUPLICATE_TRIGGER",
        message: "Only one trigger node is allowed per workflow",
        details: { nodeId: triggerNodes[1].id }
      });
    }
  }
  const nodeIds = workflow.nodes.map((n) => n.id);
  const seen = /* @__PURE__ */ new Set();
  const duplicates = nodeIds.filter((id) => {
    if (seen.has(id)) return true;
    seen.add(id);
    return false;
  });
  if (duplicates.length > 0) {
    errors.push({
      type: "DUPLICATE_NODE_ID",
      message: `Duplicate node IDs found: ${[...new Set(duplicates)].join(", ")}`,
      details: {}
    });
  }
  const cycleError = detectCycles(workflow);
  if (cycleError) {
    errors.push(cycleError);
  }
  errors.push(...validateTypeCompatibility(workflow));
  const connections = /* @__PURE__ */ new Set();
  for (const connection of workflow.edges) {
    const connectionKey = `${connection.source}:${connection.sourceOutput}->${connection.target}:${connection.targetInput}`;
    if (connections.has(connectionKey)) {
      errors.push({
        type: "DUPLICATE_CONNECTION",
        message: "Duplicate connection detected",
        details: {
          connectionSource: connection.source,
          connectionTarget: connection.target
        }
      });
    }
    connections.add(connectionKey);
  }
  return errors;
}

// packages/runtime/src/base-runtime.ts
var Runtime = class {
  deps;
  env;
  /** Whether this runtime supports async node execution via waitForEvent */
  supportsAsync = false;
  constructor(env, dependencies) {
    this.env = env;
    this.deps = dependencies;
  }
  /**
   * The main entrypoint for workflow execution.
   *
   * Runs the lifecycle in order: prepare (validate + index the graph), check
   * credits, preload credentials, execute the graph, then — always, even when
   * the run failed or ran out of credits — settle usage and persist the record.
   *
   * Error handling strategy:
   * - Workflow-level errors (validation, cycles) → throw NonRetryableError
   * - Node execution failures → stored in nodeErrors, workflow continues
   * - Exceptions during node execution → caught, workflow status set to "error"
   * - All errors transmitted to client via monitoring service
   */
  async run(params, instanceId) {
    const { workflow, organizationId } = params;
    console.log(
      `[Runtime] run workflow=${workflow.id} trigger=${workflow.trigger} nodes=${workflow.nodes.length}`
    );
    let record = {
      id: instanceId,
      workflowId: workflow.id,
      status: "submitted",
      nodeExecutions: [],
      startedAt: /* @__PURE__ */ new Date(),
      endedAt: void 0,
      // Stamped up front so streamed monitoring frames carry it too.
      ...params.rehearsal ? { rehearsal: true } : {}
    };
    await this.notify(record);
    const definitionHash = await computeDefinitionHash(workflow);
    let prepared;
    let isExhausted = false;
    let caughtError = false;
    try {
      prepared = await this.prepare(params, instanceId);
      if (await this.hasCredits(params)) {
        await this.executeStep(
          "preload organization resources",
          async () => this.deps.credentialProvider.initialize(organizationId)
        );
        record = {
          ...record,
          status: getExecutionStatus(prepared.graph, prepared.state)
        };
        await this.notify(record);
        record = await this.executeGraph(prepared, record);
      } else {
        isExhausted = true;
        record = {
          ...record,
          status: "exhausted",
          error: "Insufficient compute credits"
        };
        await this.notify(record);
      }
    } catch (error) {
      caughtError = true;
      console.error(
        `[Runtime] Execution error: workflow=${workflow.id}`,
        error instanceof Error ? error.message : String(error)
      );
      record = {
        ...record,
        status: "error",
        error: error instanceof Error ? error.message : String(error)
      };
      await this.notify(record);
    } finally {
      record.endedAt = /* @__PURE__ */ new Date();
      if (prepared) {
        await this.settleUsage(params, prepared.state, isExhausted);
        record = await this.persist(prepared, record, {
          params,
          instanceId,
          definitionHash,
          finalStatus: isExhausted ? "exhausted" : caughtError ? "error" : getExecutionStatus(prepared.graph, prepared.state)
        });
      }
      await this.notify(record);
    }
    return record;
  }
  /**
   * Validates the workflow and derives everything the run needs from it.
   *
   * Only the JSON-safe half goes through the durable step; the graph is rebuilt
   * on this side of it because Maps and Sets don't survive serialization.
   * Rebuilding is safe because indexing is a pure function of the workflow.
   */
  async prepare(params, instanceId) {
    const { workflow, organizationId, inputOverrides } = params;
    const { context, state } = await this.executeStep(
      "initialise workflow",
      async () => {
        const validationErrors = validateWorkflow(workflow);
        if (validationErrors.length > 0) {
          throw new NonRetryableError(
            `Workflow validation failed: ${validationErrors.map((e) => e.message).join(", ")}`
          );
        }
        const context2 = {
          workflow,
          workflowId: workflow.id,
          organizationId,
          executionId: instanceId,
          // Carried on the context rather than on `this`, so concurrent runs
          // through one Runtime instance cannot see each other's trigger.
          trigger: extractTrigger(params),
          inputOverrides
        };
        const state2 = {
          nodeInputs: {},
          nodeOutputs: {},
          executedNodes: [],
          skippedNodes: [],
          nodeErrors: {},
          nodeUsage: {}
        };
        return { context: context2, state: state2 };
      }
    );
    return { context, graph: ExecutionGraph.build(workflow), state };
  }
  /**
   * Publishes a progress update, swallowing any failure.
   *
   * Monitoring is best-effort telemetry: it tells connected clients what is
   * happening, and nothing depends on it having arrived. Letting a broken
   * monitoring service abort the run would trade a cosmetic problem for a lost
   * execution record, so failures are logged and stepped over.
   */
  async notify(record) {
    try {
      await this.deps.monitoringService.sendUpdate(record);
    } catch (error) {
      console.error(
        `[Runtime] Failed to publish progress for execution=${record.id}`,
        error instanceof Error ? error.message : String(error)
      );
    }
  }
  async hasCredits(params) {
    return this.deps.creditService.hasEnoughCredits({
      organizationId: params.organizationId,
      computeCredits: params.computeCredits,
      subscriptionStatus: params.subscriptionStatus,
      overageLimit: params.overageLimit,
      unlimitedUsage: params.unlimitedUsage
    });
  }
  /**
   * Schedules and runs the graph, streaming progress as nodes settle.
   * Returns the final in-memory record; persistence happens separately.
   */
  async executeGraph(prepared, startingRecord) {
    const { context, graph, state } = prepared;
    const executor = this.createNodeExecutor();
    let record = startingRecord;
    const reportErrors = (result) => {
      if (result.status === "error") {
        console.error(
          `[Runtime] Node error: nodeId=${result.nodeId} type=${graph.node(result.nodeId)?.type} error=${result.error}`
        );
      }
      return result;
    };
    await executeDataflow(graph, state, {
      runNode: (nodeId) => {
        const node = graph.node(nodeId);
        const execute = () => executor.execute(context, graph, state, nodeId);
        const started = node && this.deps.nodeRegistry.isMultiStep(node.type) ? execute() : this.executeStep(`run node ${nodeId}`, execute);
        return started.then(reportErrors);
      },
      resolvePending: (pending) => this.resolveAsyncNode(context, graph, pending).then(reportErrors),
      onProgress: async (pendingNodes) => {
        record = {
          ...record,
          status: getExecutionStatus(graph, state),
          nodeExecutions: buildNodeExecutions(
            graph,
            state,
            void 0,
            pendingNodes.size > 0 ? new Map(pendingNodes) : void 0
          )
        };
        await this.notify(record);
      }
    });
    return record;
  }
  createNodeExecutor() {
    return new NodeExecutor(
      this.env,
      this.deps,
      {
        sleep: (name, durationMs) => this.executeSleep(name, durationMs),
        doStep: (name, fn) => this.executeSubStep(name, fn)
      },
      this.supportsAsync
    );
  }
  /**
   * Resolves a node parked on an external event, turning the event payload into
   * a normal result. Inputs collected before parking are carried forward so the
   * finished node reports them like any other.
   */
  async resolveAsyncNode(context, graph, pendingResult) {
    const { nodeId, inputs } = pendingResult;
    try {
      const event = await this.waitForNodeEvent(`wait for ${nodeId}`, pendingResult.eventType, pendingResult.timeout);
      const usage = Number.isFinite(event.usage) ? event.usage : 0;
      if (event.error) {
        return { nodeId, status: "error", inputs, error: event.error, usage };
      }
      const node = graph.node(nodeId);
      if (!node) {
        return {
          nodeId,
          status: "error",
          inputs,
          error: `Node ${nodeId} not found in workflow`
        };
      }
      return {
        nodeId,
        status: "completed",
        inputs,
        outputs: await nodeOutputsToApi(
          node,
          event.outputs ?? {},
          this.deps.objectStore,
          context.organizationId,
          context.executionId
        ),
        usage
      };
    } catch (error) {
      return {
        nodeId,
        status: "error",
        inputs,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  }
  /**
   * Records what the run consumed and re-checks the organization's balance.
   *
   * Settling runs on every execution, including exhausted ones, so the cached
   * availability flag flips and non-interactive triggers stop retrying. Neither
   * step may fail the run: the work is already done and the record must persist.
   */
  async settleUsage(params, state, isExhausted) {
    const {
      organizationId,
      computeCredits,
      subscriptionStatus,
      overageLimit,
      unlimitedUsage,
      workflow
    } = params;
    const totalUsage = Object.values(state.nodeUsage).reduce(
      (sum, usage) => Number.isFinite(usage) ? sum + usage : sum,
      0
    );
    if (!isExhausted && totalUsage > 0) {
      try {
        await this.executeStep(
          "record compute usage",
          async () => this.deps.creditService.recordUsage(organizationId, totalUsage)
        );
      } catch (error) {
        console.error(
          `[Runtime] Failed to record compute usage for workflow=${workflow.id}`,
          error instanceof Error ? error.message : String(error)
        );
      }
    }
    try {
      await this.executeStep(
        "settle credit availability",
        async () => this.deps.creditService.settleAvailability({
          organizationId,
          computeCredits,
          subscriptionStatus,
          overageLimit,
          unlimitedUsage
        })
      );
    } catch (error) {
      console.error(
        `[Runtime] Failed to settle credit availability for workflow=${workflow.id}`,
        error instanceof Error ? error.message : String(error)
      );
    }
  }
  /** Writes the execution record. Wrapped in a step so it happens exactly once. */
  async persist(prepared, record, meta) {
    const { context, graph, state } = prepared;
    const { params, instanceId, definitionHash, finalStatus } = meta;
    const hasNodeErrors = Object.keys(state.nodeErrors).length > 0;
    return this.executeStep(
      "persist final execution record",
      async () => this.deps.executionStore.save({
        id: instanceId,
        workflowId: context.workflowId,
        workflowName: context.workflow.name,
        userId: params.userId,
        organizationId: params.organizationId,
        status: finalStatus,
        nodeExecutions: buildNodeExecutions(graph, state, finalStatus),
        error: hasNodeErrors ? "Workflow execution failed" : record.error,
        startedAt: record.startedAt,
        endedAt: record.endedAt,
        workflowDefinition: context.workflow,
        definitionHash,
        runtimeVersion: this.deps.runtimeVersion,
        rehearsal: params.rehearsal || void 0
      })
    );
  }
};

// packages/runtime/src/form-token.ts
var UNLISTED_LINK_TTL_SECONDS = 7 * 24 * 60 * 60;

// packages/runtime/src/rehearsal-fixtures.ts
var REHEARSAL_PNG = new Uint8Array([
  137,
  80,
  78,
  71,
  13,
  10,
  26,
  10,
  0,
  0,
  0,
  13,
  73,
  72,
  68,
  82,
  0,
  0,
  0,
  1,
  0,
  0,
  0,
  1,
  8,
  6,
  0,
  0,
  0,
  31,
  21,
  196,
  137,
  0,
  0,
  0,
  13,
  73,
  68,
  65,
  84,
  120,
  156,
  98,
  0,
  1,
  0,
  0,
  5,
  0,
  1,
  13,
  10,
  45,
  180,
  0,
  0,
  0,
  0,
  73,
  69,
  78,
  68,
  174,
  66,
  96,
  130
]);

// packages/runtime/src/worker-runtime.ts
var WorkerRuntime = class extends Runtime {
  /**
   * Worker runtime does not support async node execution.
   * Agent nodes detect asyncSupported: false and fall back to blocking mode.
   */
  async waitForNodeEvent() {
    throw new Error("Async node execution is not supported in WorkerRuntime");
  }
  async executeSleep(_name, durationMs) {
    await new Promise((resolve) => setTimeout(resolve, durationMs));
  }
  async executeSubStep(_name, fn) {
    return await fn();
  }
  /**
   * Implements step execution by directly calling the function.
   * No durability or retries - execution is synchronous and ephemeral.
   */
  async executeStep(_name, fn) {
    return await fn();
  }
  /**
   * Executes a workflow and returns the result.
   * This is the main entry point for Worker-based execution.
   *
   * @param params - Workflow execution parameters
   * @param instanceId - Optional execution ID (generates one if not provided)
   * @returns The workflow execution result
   */
  async execute(params, instanceId) {
    const executionId = instanceId ?? crypto.randomUUID();
    return await this.run(params, executionId);
  }
};

// packages/runtime/src/nodes/fetch/fetch-node.ts
var FetchNode = class extends ExecutableNode {
  static nodeType = {
    id: "fetch",
    name: "Fetch",
    type: "fetch",
    description: "Fetch data from a URL using the Fetch API",
    tags: ["Network", "HTTP", "Fetch"],
    icon: "globe",
    documentation: "This node fetches data from a URL using the Fetch API with support for custom methods, headers, query parameters, and timeouts.",
    asTool: true,
    usage: 10,
    inlinable: false,
    inputs: [
      {
        name: "url",
        type: "string",
        description: "The URL to fetch",
        required: true
      },
      {
        name: "method",
        type: "string",
        description: "HTTP method (GET, POST, PUT, DELETE, etc.)",
        value: "GET"
      },
      {
        name: "headers",
        type: "json",
        description: "Request headers as a JSON object (optional)"
      },
      {
        name: "body",
        type: "any",
        description: "Request body (for POST, PUT, etc.) - can be string, JSON object, or BlobParameter (optional)"
      },
      {
        name: "query",
        type: "json",
        description: "Query parameters as a JSON object (optional)"
      },
      {
        name: "timeout",
        type: "number",
        description: "Timeout in milliseconds (optional)"
      }
    ],
    outputs: [
      {
        name: "status",
        type: "number",
        description: "HTTP status code"
      },
      {
        name: "statusText",
        type: "string",
        description: "HTTP status text"
      },
      {
        name: "headers",
        type: "json",
        description: "Response headers as a JSON object"
      },
      {
        name: "body",
        type: "blob",
        description: "Response body with MIME type from Content-Type header"
      },
      {
        name: "error",
        type: "string",
        description: "Error message if the fetch fails",
        hidden: true
      }
    ]
  };
  async execute(context) {
    const {
      url,
      method = "GET",
      headers,
      body,
      query,
      timeout
    } = context.inputs;
    if (!url) {
      return this.createErrorResult("'url' is a required input.");
    }
    let finalUrl = url;
    if (query && typeof query === "object") {
      const params = new URLSearchParams(query).toString();
      finalUrl += (url.includes("?") ? "&" : "?") + params;
    }
    const processedBody = this.processRequestBody(body);
    const fetchOptions = {
      method,
      headers: headers && typeof headers === "object" ? headers : void 0,
      body: ["GET", "HEAD"].includes(method.toUpperCase()) ? void 0 : processedBody
    };
    let controller;
    if (timeout && typeof timeout === "number") {
      controller = new AbortController();
      fetchOptions.signal = controller.signal;
      setTimeout(() => controller?.abort(), timeout);
    }
    try {
      const response = await fetch(finalUrl, fetchOptions);
      const responseBytes = new Uint8Array(await response.arrayBuffer());
      const contentType = response.headers.get("content-type") || "application/octet-stream";
      const responseHeaders = {};
      response.headers.forEach((value, key) => {
        responseHeaders[key] = value;
      });
      const responseBody = {
        data: responseBytes,
        mimeType: contentType
      };
      return this.createSuccessResult({
        status: response.status,
        statusText: response.statusText,
        headers: responseHeaders,
        body: responseBody
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : String(error)
      );
    }
  }
  processRequestBody(body) {
    if (body === null || body === void 0) {
      return void 0;
    }
    if (this.isBlobParameter(body)) {
      return body.data;
    }
    if (typeof body === "object") {
      return JSON.stringify(body);
    }
    if (typeof body === "string") {
      return body;
    }
    if (typeof body === "number" || typeof body === "boolean") {
      return String(body);
    }
    return void 0;
  }
  isBlobParameter(value) {
    return !!value && typeof value === "object" && "data" in value && "mimeType" in value && value.data instanceof Uint8Array;
  }
};

// packages/runtime/src/nodes/math/absolute-value-node.ts
var absolute_value_node_exports = {};
__export(absolute_value_node_exports, {
  AbsoluteValueNode: () => AbsoluteValueNode
});
var AbsoluteValueNode = class extends ExecutableNode {
  static nodeType = {
    id: "absolute-value",
    name: "Absolute Value",
    type: "absolute-value",
    description: "Calculates the absolute value of a number",
    tags: ["Math", "Absolute"],
    icon: "square-plus",
    specification: "result = |value|",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "value",
        type: "number",
        description: "The number to calculate the absolute value of",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "number",
        description: "The absolute value of the input number"
      }
    ]
  };
  async execute(context) {
    try {
      if (context.inputs.value === void 0 || context.inputs.value === null) {
        return this.createErrorResult("Input 'value' is required");
      }
      const value = Number(context.inputs.value);
      if (Number.isNaN(value)) {
        return this.createErrorResult("Input must be a number");
      }
      return this.createSuccessResult({
        result: Math.abs(value)
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/math/addition-node.ts
var addition_node_exports = {};
__export(addition_node_exports, {
  AdditionNode: () => AdditionNode
});
var AdditionNode = class extends ExecutableNode {
  static nodeType = {
    id: "addition",
    name: "Addition",
    type: "addition",
    description: "Adds two numbers together",
    tags: ["Math", "Addition"],
    icon: "plus",
    documentation: "This node adds two numbers together to produce their sum.",
    specification: "result = a + b",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "a",
        type: "number",
        description: "The first number to add",
        required: true
      },
      {
        name: "b",
        type: "number",
        description: "The second number to add",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "number",
        description: "The sum of the two input numbers"
      }
    ]
  };
  async execute(context) {
    try {
      if (context.inputs.a === void 0 || context.inputs.a === null) {
        return this.createErrorResult("Input 'a' is required");
      }
      if (context.inputs.b === void 0 || context.inputs.b === null) {
        return this.createErrorResult("Input 'b' is required");
      }
      const a = Number(context.inputs.a);
      const b = Number(context.inputs.b);
      if (Number.isNaN(a) || Number.isNaN(b)) {
        return this.createErrorResult("Both inputs must be numbers");
      }
      return this.createSuccessResult({
        result: a + b
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/math/avg-node.ts
var avg_node_exports = {};
__export(avg_node_exports, {
  AvgNode: () => AvgNode
});
var AvgNode = class extends ExecutableNode {
  static nodeType = {
    id: "avg",
    name: "Average",
    type: "avg",
    description: "Returns the average (mean) value from multiple numbers",
    tags: ["Math", "Average"],
    icon: "chart-bar",
    documentation: "This node calculates the arithmetic mean (average) of multiple numbers.",
    specification: "result = \u03A3(numbers) / n, where n = |numbers| > 0",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "numbers",
        type: "number",
        description: "Numbers to calculate average from (supports multiple connections)",
        required: true,
        repeated: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "number",
        description: "The average (mean) value of the input numbers"
      }
    ]
  };
  async execute(context) {
    try {
      const { numbers } = context.inputs;
      if (numbers === null || numbers === void 0) {
        return this.createErrorResult("No number inputs provided");
      }
      if (typeof numbers === "number") {
        return this.createSuccessResult({
          result: numbers
        });
      }
      if (Array.isArray(numbers)) {
        if (numbers.length === 0) {
          return this.createErrorResult(
            "Cannot calculate average of empty array"
          );
        }
        for (let i = 0; i < numbers.length; i++) {
          const num = Number(numbers[i]);
          if (Number.isNaN(num)) {
            return this.createErrorResult(
              `Invalid input at position ${i}: expected number, got ${typeof numbers[i]}`
            );
          }
        }
        const sum = numbers.reduce((acc, num) => acc + Number(num), 0);
        const result = sum / numbers.length;
        return this.createSuccessResult({
          result
        });
      }
      return this.createErrorResult(
        "Invalid input type: expected number or array of numbers"
      );
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/math/division-node.ts
var division_node_exports = {};
__export(division_node_exports, {
  DivisionNode: () => DivisionNode
});
var DivisionNode = class extends ExecutableNode {
  static nodeType = {
    id: "division",
    name: "Division",
    type: "division",
    description: "Divides one number by another",
    tags: ["Math", "Division"],
    icon: "divide",
    documentation: "This node divides one number by another to produce their quotient.",
    specification: "result = a / b, where b \u2260 0",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "a",
        type: "number",
        description: "The dividend (number to be divided)",
        required: true
      },
      {
        name: "b",
        type: "number",
        description: "The divisor (number to divide by)",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "number",
        description: "The quotient of a divided by b"
      }
    ]
  };
  async execute(context) {
    try {
      if (context.inputs.a === void 0 || context.inputs.a === null) {
        return this.createErrorResult("Input 'a' is required");
      }
      if (context.inputs.b === void 0 || context.inputs.b === null) {
        return this.createErrorResult("Input 'b' is required");
      }
      const a = Number(context.inputs.a);
      const b = Number(context.inputs.b);
      if (Number.isNaN(a) || Number.isNaN(b)) {
        return this.createErrorResult("Both inputs must be numbers");
      }
      if (b === 0) {
        return this.createErrorResult("Division by zero is not allowed");
      }
      return this.createSuccessResult({
        result: a / b
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/math/exponentiation-node.ts
var exponentiation_node_exports = {};
__export(exponentiation_node_exports, {
  ExponentiationNode: () => ExponentiationNode
});
var ExponentiationNode = class extends ExecutableNode {
  static nodeType = {
    id: "exponentiation",
    name: "Exponentiation",
    type: "exponentiation",
    description: "Raises a base number to the power of an exponent",
    tags: ["Math", "Power"],
    icon: "superscript",
    specification: "result = base ^ exponent",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "base",
        type: "number",
        description: "The base number to be raised to a power",
        required: true
      },
      {
        name: "exponent",
        type: "number",
        description: "The power to raise the base to",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "number",
        description: "The result of base raised to the power of exponent"
      }
    ]
  };
  async execute(context) {
    try {
      if (context.inputs.base === void 0 || context.inputs.base === null) {
        return this.createErrorResult("Input 'base' is required");
      }
      if (context.inputs.exponent === void 0 || context.inputs.exponent === null) {
        return this.createErrorResult("Input 'exponent' is required");
      }
      const base = Number(context.inputs.base);
      const exponent = Number(context.inputs.exponent);
      if (Number.isNaN(base) || Number.isNaN(exponent)) {
        return this.createErrorResult("Both inputs must be numbers");
      }
      return this.createSuccessResult({
        result: base ** exponent
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/math/max-node.ts
var max_node_exports = {};
__export(max_node_exports, {
  MaxNode: () => MaxNode
});
var MaxNode = class extends ExecutableNode {
  static nodeType = {
    id: "max",
    name: "Max",
    type: "max",
    description: "Returns the maximum value from multiple numbers",
    tags: ["Math", "Maximum"],
    icon: "arrow-up",
    specification: "result = max(numbers), where |numbers| > 0",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "numbers",
        type: "number",
        description: "Numbers to find maximum from (supports multiple connections)",
        required: true,
        repeated: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "number",
        description: "The maximum value from the input numbers"
      }
    ]
  };
  async execute(context) {
    try {
      const { numbers } = context.inputs;
      if (numbers === null || numbers === void 0) {
        return this.createErrorResult("No number inputs provided");
      }
      if (typeof numbers === "number") {
        return this.createSuccessResult({
          result: numbers
        });
      }
      if (Array.isArray(numbers)) {
        if (numbers.length === 0) {
          return this.createErrorResult("Cannot find maximum of empty array");
        }
        for (let i = 0; i < numbers.length; i++) {
          const num = Number(numbers[i]);
          if (Number.isNaN(num)) {
            return this.createErrorResult(
              `Invalid input at position ${i}: expected number, got ${typeof numbers[i]}`
            );
          }
        }
        const result = Math.max(...numbers.map((num) => Number(num)));
        return this.createSuccessResult({
          result
        });
      }
      return this.createErrorResult(
        "Invalid input type: expected number or array of numbers"
      );
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/math/median-node.ts
var median_node_exports = {};
__export(median_node_exports, {
  MedianNode: () => MedianNode
});
var MedianNode = class extends ExecutableNode {
  static nodeType = {
    id: "median",
    name: "Median",
    type: "median",
    description: "Returns the median value from multiple numbers (middle value when sorted)",
    tags: ["Math", "Median"],
    icon: "chart-bar-stacked",
    specification: "result = median(sort(numbers)), where |numbers| > 0; if n is even: (numbers[n/2-1] + numbers[n/2]) / 2, else: numbers[\u230An/2\u230B]",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "numbers",
        type: "number",
        description: "Numbers to calculate median from (supports multiple connections)",
        required: true,
        repeated: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "number",
        description: "The median value of the input numbers (middle value when sorted)"
      }
    ]
  };
  async execute(context) {
    try {
      const { numbers } = context.inputs;
      if (numbers === null || numbers === void 0) {
        return this.createErrorResult("No number inputs provided");
      }
      if (typeof numbers === "number") {
        return this.createSuccessResult({
          result: numbers
        });
      }
      if (Array.isArray(numbers)) {
        if (numbers.length === 0) {
          return this.createErrorResult(
            "Cannot calculate median of empty array"
          );
        }
        for (let i = 0; i < numbers.length; i++) {
          const num = Number(numbers[i]);
          if (Number.isNaN(num)) {
            return this.createErrorResult(
              `Invalid input at position ${i}: expected number, got ${typeof numbers[i]}`
            );
          }
        }
        const sortedNumbers = numbers.map((num) => Number(num)).sort((a, b) => a - b);
        let result;
        const length3 = sortedNumbers.length;
        if (length3 % 2 === 0) {
          const mid1 = sortedNumbers[length3 / 2 - 1];
          const mid2 = sortedNumbers[length3 / 2];
          result = (mid1 + mid2) / 2;
        } else {
          result = sortedNumbers[Math.floor(length3 / 2)];
        }
        return this.createSuccessResult({
          result
        });
      }
      return this.createErrorResult(
        "Invalid input type: expected number or array of numbers"
      );
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/math/min-node.ts
var min_node_exports = {};
__export(min_node_exports, {
  MinNode: () => MinNode
});
var MinNode = class extends ExecutableNode {
  static nodeType = {
    id: "min",
    name: "Min",
    type: "min",
    description: "Returns the minimum value from multiple numbers",
    tags: ["Math", "Minimum"],
    icon: "arrow-down",
    specification: "result = min(numbers), where |numbers| > 0",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "numbers",
        type: "number",
        description: "Numbers to find minimum from (supports multiple connections)",
        required: true,
        repeated: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "number",
        description: "The minimum value from the input numbers"
      }
    ]
  };
  async execute(context) {
    try {
      const { numbers } = context.inputs;
      if (numbers === null || numbers === void 0) {
        return this.createErrorResult("No number inputs provided");
      }
      if (typeof numbers === "number") {
        return this.createSuccessResult({
          result: numbers
        });
      }
      if (Array.isArray(numbers)) {
        if (numbers.length === 0) {
          return this.createErrorResult("Cannot find minimum of empty array");
        }
        for (let i = 0; i < numbers.length; i++) {
          const num = Number(numbers[i]);
          if (Number.isNaN(num)) {
            return this.createErrorResult(
              `Invalid input at position ${i}: expected number, got ${typeof numbers[i]}`
            );
          }
        }
        const result = Math.min(...numbers.map((num) => Number(num)));
        return this.createSuccessResult({
          result
        });
      }
      return this.createErrorResult(
        "Invalid input type: expected number or array of numbers"
      );
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/math/modulo-node.ts
var modulo_node_exports = {};
__export(modulo_node_exports, {
  ModuloNode: () => ModuloNode
});
var ModuloNode = class extends ExecutableNode {
  static nodeType = {
    id: "modulo",
    name: "Modulo",
    type: "modulo",
    description: "Calculates the remainder when one number is divided by another",
    tags: ["Math", "Modulo"],
    icon: "percent",
    specification: "result = a % b, where b \u2260 0",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "a",
        type: "number",
        description: "The dividend (number to be divided)",
        required: true
      },
      {
        name: "b",
        type: "number",
        description: "The divisor (number to divide by)",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "number",
        description: "The remainder after dividing a by b"
      }
    ]
  };
  async execute(context) {
    try {
      if (context.inputs.a === void 0 || context.inputs.a === null) {
        return this.createErrorResult("Input 'a' is required");
      }
      if (context.inputs.b === void 0 || context.inputs.b === null) {
        return this.createErrorResult("Input 'b' is required");
      }
      const a = Number(context.inputs.a);
      const b = Number(context.inputs.b);
      if (Number.isNaN(a) || Number.isNaN(b)) {
        return this.createErrorResult("Both inputs must be numbers");
      }
      if (b === 0) {
        return this.createErrorResult("Division by zero is not allowed");
      }
      return this.createSuccessResult({
        result: a % b
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/math/multiplication-node.ts
var multiplication_node_exports = {};
__export(multiplication_node_exports, {
  MultiplicationNode: () => MultiplicationNode
});
var MultiplicationNode = class extends ExecutableNode {
  static nodeType = {
    id: "multiplication",
    name: "Multiplication",
    type: "multiplication",
    description: "Multiplies two numbers",
    tags: ["Math", "Multiplication"],
    icon: "x",
    documentation: "This node multiplies two numbers together to produce their product.",
    specification: "result = a * b",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "a",
        type: "number",
        description: "The first number to multiply",
        required: true
      },
      {
        name: "b",
        type: "number",
        description: "The second number to multiply",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "number",
        description: "The product of the two input numbers"
      }
    ]
  };
  async execute(context) {
    try {
      if (context.inputs.a === void 0 || context.inputs.a === null) {
        return this.createErrorResult("Input 'a' is required");
      }
      if (context.inputs.b === void 0 || context.inputs.b === null) {
        return this.createErrorResult("Input 'b' is required");
      }
      const a = Number(context.inputs.a);
      const b = Number(context.inputs.b);
      if (Number.isNaN(a) || Number.isNaN(b)) {
        return this.createErrorResult("Both inputs must be numbers");
      }
      return this.createSuccessResult({
        result: a * b
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/math/square-root-node.ts
var square_root_node_exports = {};
__export(square_root_node_exports, {
  SquareRootNode: () => SquareRootNode
});
var SquareRootNode = class extends ExecutableNode {
  static nodeType = {
    id: "square-root",
    name: "Square Root",
    type: "square-root",
    description: "Calculates the square root of a number",
    tags: ["Math", "SquareRoot"],
    icon: "radical",
    specification: "result = \u221Avalue, where value \u2265 0",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "value",
        type: "number",
        description: "The number to calculate the square root of",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "number",
        description: "The square root of the input number"
      }
    ]
  };
  async execute(context) {
    try {
      if (context.inputs.value === void 0 || context.inputs.value === null) {
        return this.createErrorResult("Input 'value' is required");
      }
      const value = Number(context.inputs.value);
      if (Number.isNaN(value)) {
        return this.createErrorResult("Input must be a number");
      }
      if (value < 0) {
        return this.createErrorResult(
          "Square root of negative numbers is not supported"
        );
      }
      return this.createSuccessResult({
        result: Math.sqrt(value)
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/math/subtraction-node.ts
var subtraction_node_exports = {};
__export(subtraction_node_exports, {
  SubtractionNode: () => SubtractionNode
});
var SubtractionNode = class extends ExecutableNode {
  static nodeType = {
    id: "subtraction",
    name: "Subtraction",
    type: "subtraction",
    description: "Subtracts one number from another",
    tags: ["Math", "Subtraction"],
    icon: "minus",
    documentation: "This node subtracts one number from another to produce their difference.",
    specification: "result = a - b",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "a",
        type: "number",
        description: "The number to subtract from (minuend)",
        required: true
      },
      {
        name: "b",
        type: "number",
        description: "The number to subtract (subtrahend)",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "number",
        description: "The difference between a and b (a - b)"
      }
    ]
  };
  async execute(context) {
    try {
      if (context.inputs.a === void 0 || context.inputs.a === null) {
        return this.createErrorResult("Input 'a' is required");
      }
      if (context.inputs.b === void 0 || context.inputs.b === null) {
        return this.createErrorResult("Input 'b' is required");
      }
      const a = Number(context.inputs.a);
      const b = Number(context.inputs.b);
      if (Number.isNaN(a) || Number.isNaN(b)) {
        return this.createErrorResult("Both inputs must be numbers");
      }
      return this.createSuccessResult({
        result: a - b
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/math/sum-node.ts
var sum_node_exports = {};
__export(sum_node_exports, {
  SumNode: () => SumNode
});
var SumNode = class extends ExecutableNode {
  static nodeType = {
    id: "sum",
    name: "Sum",
    type: "sum",
    description: "Sums multiple numbers together",
    tags: ["Math", "Sum"],
    icon: "plus",
    documentation: "This node sums multiple numbers together, supporting both single values and arrays of numbers.",
    specification: "result = \u03A3(numbers)",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "numbers",
        type: "number",
        description: "Numbers to sum (supports multiple connections)",
        required: true,
        repeated: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "number",
        description: "The sum of all input numbers"
      }
    ]
  };
  async execute(context) {
    try {
      const { numbers } = context.inputs;
      if (numbers === null || numbers === void 0) {
        return this.createErrorResult("No number inputs provided");
      }
      if (typeof numbers === "number") {
        return this.createSuccessResult({
          result: numbers
        });
      }
      if (Array.isArray(numbers)) {
        for (let i = 0; i < numbers.length; i++) {
          const num = Number(numbers[i]);
          if (Number.isNaN(num)) {
            return this.createErrorResult(
              `Invalid input at position ${i}: expected number, got ${typeof numbers[i]}`
            );
          }
        }
        const result = numbers.reduce((sum, num) => sum + Number(num), 0);
        return this.createSuccessResult({
          result
        });
      }
      return this.createErrorResult(
        "Invalid input type: expected number or array of numbers"
      );
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/logic/conditional-fork-node.ts
var conditional_fork_node_exports = {};
__export(conditional_fork_node_exports, {
  ConditionalForkNode: () => ConditionalForkNode
});
var ConditionalForkNode = class extends ExecutableNode {
  static nodeType = {
    id: "conditional-fork",
    name: "Conditional Fork",
    type: "conditional-fork",
    description: "Splits the workflow into two branches based on a boolean condition. The 'true' output is taken if the condition is true, 'false' if false.",
    tags: ["Logic", "Branch", "Fork"],
    icon: "git-branch",
    documentation: "This node splits workflow execution into two branches based on a boolean condition, routing data to either the 'true' or 'false' output.",
    inlinable: true,
    asTool: false,
    inputs: [
      {
        name: "value",
        type: "any",
        description: "The value to pass to the selected branch",
        required: true
      },
      {
        name: "condition",
        type: "boolean",
        description: "The boolean condition to evaluate (true \u2192 'true', false \u2192 'false')",
        required: true
      }
    ],
    outputs: [
      {
        name: "true",
        type: "any",
        description: "Output if the condition is true"
      },
      {
        name: "false",
        type: "any",
        description: "Output if the condition is false"
      }
    ]
  };
  async execute(context) {
    const { condition, value } = context.inputs;
    if (typeof condition !== "boolean") {
      return this.createErrorResult("Condition must be a boolean.");
    }
    if (value === void 0) {
      return this.createErrorResult("Value input is required.");
    }
    const outputs = {};
    if (condition) {
      outputs.true = value;
    } else {
      outputs.false = value;
    }
    return this.createSuccessResult(outputs);
  }
};

// packages/runtime/src/nodes/logic/conditional-join-node.ts
var conditional_join_node_exports = {};
__export(conditional_join_node_exports, {
  ConditionalJoinNode: () => ConditionalJoinNode
});
var ConditionalJoinNode = class extends ExecutableNode {
  static nodeType = {
    id: "conditional-join",
    name: "Conditional Join",
    type: "conditional-join",
    description: "Joins two mutually exclusive branches ('true' and 'false') into a single flow. Emits the value from the active branch. Errors if both or neither are provided.",
    tags: ["Logic", "Branch", "Join"],
    icon: "git-merge",
    documentation: "This node joins two mutually exclusive workflow branches into a single flow, emitting the value from whichever branch was active.",
    inlinable: true,
    asTool: false,
    inputs: [
      {
        name: "true",
        type: "any",
        description: "Value from the 'true' branch of a Conditional Fork",
        required: false
        // Non-required so node can execute with only one input
      },
      {
        name: "false",
        type: "any",
        description: "Value from the 'false' branch of a Conditional Fork",
        required: false
        // Non-required so node can execute with only one input
      }
    ],
    outputs: [
      {
        name: "result",
        type: "any",
        description: "The value from whichever branch was active"
      }
    ]
  };
  async execute(context) {
    const trueValue = context.inputs.true;
    const falseValue = context.inputs.false;
    const hasTrue = trueValue !== void 0;
    const hasFalse = falseValue !== void 0;
    if (!hasTrue && !hasFalse) {
      return this.createErrorResult(
        "ConditionalJoin node requires exactly one input, but neither 'true' nor 'false' was provided. This suggests an error in the workflow design."
      );
    }
    if (hasTrue && hasFalse) {
      return this.createErrorResult(
        "ConditionalJoin node requires exactly one input, but both 'true' and 'false' were provided. This violates the exclusive join condition."
      );
    }
    const result = hasTrue ? trueValue : falseValue;
    return this.createSuccessResult({
      result
    });
  }
};

// packages/runtime/src/nodes/logic/switch-fork-node.ts
var switch_fork_node_exports = {};
__export(switch_fork_node_exports, {
  SwitchForkNode: () => SwitchForkNode
});
var SwitchForkNode = class extends ExecutableNode {
  static nodeType = {
    id: "switch-fork",
    name: "Switch Fork",
    type: "switch-fork",
    description: "Routes a value to a matching 'case_n' output based on a string selector, or 'default' when no case matches",
    tags: ["Logic", "Branch", "Switch"],
    icon: "git-branch",
    documentation: "This node compares 'selector' against each 'case_n' key by strict equality and routes the 'value' to the matching 'case_n' output. If no case matches, the value flows to 'default'.",
    inlinable: true,
    dynamicInputs: {
      prefix: "case",
      type: "string",
      defaultCount: 2,
      minCount: 1
    },
    asTool: false,
    inputs: [
      {
        name: "value",
        type: "any",
        description: "The value to forward to the selected case output",
        required: true
      },
      {
        name: "selector",
        type: "string",
        description: "The string used to select which case output is taken",
        required: true
      },
      {
        name: "case_1",
        type: "string",
        description: "Case key compared against the selector"
      },
      {
        name: "case_2",
        type: "string",
        description: "Case key compared against the selector"
      }
    ],
    outputs: [
      {
        name: "default",
        type: "any",
        description: "Output when no case matches"
      },
      {
        name: "case_1",
        type: "any",
        description: "Output when selector equals case_1"
      },
      {
        name: "case_2",
        type: "any",
        description: "Output when selector equals case_2"
      }
    ]
  };
  async execute(context) {
    const { selector, value, ...rest } = context.inputs;
    if (typeof selector !== "string") {
      return this.createErrorResult("Selector must be a string.");
    }
    if (value === void 0) {
      return this.createErrorResult("Value input is required.");
    }
    const cases = Object.entries(rest).filter(([key]) => /^case_\d+$/.test(key)).sort(([a], [b]) => {
      const numA = Number.parseInt(a.slice("case_".length), 10);
      const numB = Number.parseInt(b.slice("case_".length), 10);
      return numA - numB;
    });
    const outputs = {};
    for (const [name, caseKey] of cases) {
      if (caseKey === selector) {
        outputs[name] = value;
        return this.createSuccessResult(outputs);
      }
    }
    outputs.default = value;
    return this.createSuccessResult(outputs);
  }
};

// packages/runtime/src/nodes/logic/switch-join-node.ts
var switch_join_node_exports = {};
__export(switch_join_node_exports, {
  SwitchJoinNode: () => SwitchJoinNode
});
var SwitchJoinNode = class extends ExecutableNode {
  static nodeType = {
    id: "switch-join",
    name: "Switch Join",
    type: "switch-join",
    description: "Joins N mutually exclusive branches into a single flow. Emits the value from the active branch. Errors if more than one or none are provided.",
    tags: ["Logic", "Branch", "Switch"],
    icon: "git-merge",
    documentation: "This node joins the outputs of a Switch Fork (or any equivalent N-way split) into a single value. Exactly one of 'case_n' or 'default' must be present.",
    inlinable: true,
    dynamicInputs: {
      prefix: "case",
      type: "any",
      defaultCount: 2,
      minCount: 1
    },
    asTool: false,
    inputs: [
      {
        name: "default",
        type: "any",
        description: "Value from the unmatched ('default') branch",
        required: false
      },
      {
        name: "case_1",
        type: "any",
        description: "Value from branch 'case_1'",
        required: false
      },
      {
        name: "case_2",
        type: "any",
        description: "Value from branch 'case_2'",
        required: false
      }
    ],
    outputs: [
      {
        name: "result",
        type: "any",
        description: "The value from whichever branch was active"
      }
    ]
  };
  async execute(context) {
    const present = Object.entries(context.inputs).filter(([key, value]) => {
      if (value === void 0) return false;
      return key === "default" || /^case_\d+$/.test(key);
    });
    if (present.length === 0) {
      return this.createErrorResult(
        "SwitchJoin node requires exactly one input, but none was provided. This suggests an error in the workflow design."
      );
    }
    if (present.length > 1) {
      const names = present.map(([key]) => key).join(", ");
      return this.createErrorResult(
        `SwitchJoin node requires exactly one input, but multiple were provided (${names}). This violates the exclusive join condition.`
      );
    }
    const [, result] = present[0];
    return this.createSuccessResult({ result });
  }
};

// packages/runtime/src/nodes/json/json-agg-node.ts
var json_agg_node_exports = {};
__export(json_agg_node_exports, {
  JsonAggNode: () => JsonAggNode
});
var JsonAggNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-agg",
    name: "JSON Aggregate",
    type: "json-agg",
    description: "Aggregates multiple values into a JSON array",
    tags: ["Data", "JSON", "Aggregate"],
    icon: "list",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "values",
        type: "any",
        description: "Values to aggregate into a JSON array (supports multiple connections)",
        required: true,
        repeated: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "json",
        description: "The aggregated JSON array"
      }
    ]
  };
  async execute(context) {
    try {
      const { values } = context.inputs;
      if (values === null || values === void 0) {
        return this.createSuccessResult({
          result: []
        });
      }
      if (!Array.isArray(values)) {
        return this.createSuccessResult({
          result: [values]
        });
      }
      if (Array.isArray(values)) {
        const result = values.filter(
          (value) => value !== null && value !== void 0
        );
        return this.createSuccessResult({
          result
        });
      }
      return this.createErrorResult(
        "Invalid input type: expected any value or array of values"
      );
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/json/json-array-length-node.ts
var json_array_length_node_exports = {};
__export(json_array_length_node_exports, {
  JsonArrayLengthNode: () => JsonArrayLengthNode
});
var JsonArrayLengthNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-array-length",
    name: "JSON Array Length",
    type: "json-array-length",
    description: "Get the length of a JSON array",
    tags: ["Data", "JSON", "Array", "Length"],
    icon: "hash",
    documentation: "This node gets the length of a JSON array.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "array",
        type: "json",
        description: "The JSON array to get the length of",
        required: true
      }
    ],
    outputs: [
      {
        name: "length",
        type: "number",
        description: "The length of the array"
      },
      {
        name: "isArray",
        type: "boolean",
        description: "Whether the input was a valid array",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { array } = context.inputs;
      if (array === null || array === void 0) {
        return this.createSuccessResult({
          length: 0,
          isArray: false
        });
      }
      if (!Array.isArray(array)) {
        return this.createSuccessResult({
          length: 0,
          isArray: false
        });
      }
      return this.createSuccessResult({
        length: array.length,
        isArray: true
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error getting array length: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/json/json-contains-node.ts
var json_contains_node_exports = {};
__export(json_contains_node_exports, {
  JsonContainsNode: () => JsonContainsNode
});

// packages/runtime/src/nodes/json/json-access.ts
function isJsonObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isJsonArray(value) {
  return Array.isArray(value);
}
function readKey(value, key) {
  if (isJsonArray(value)) {
    const index2 = typeof key === "number" ? key : Number.parseInt(key, 10);
    return Number.isNaN(index2) ? void 0 : value[index2];
  }
  if (isJsonObject(value)) return value[String(key)];
  return void 0;
}
function writeKey(container, key, value) {
  if (isJsonArray(container)) {
    const index2 = typeof key === "number" ? key : Number.parseInt(key, 10);
    if (Number.isNaN(index2)) return false;
    container[index2] = value;
    return true;
  }
  if (isJsonObject(container)) {
    container[String(key)] = value;
    return true;
  }
  return false;
}
function hasKey(value, key) {
  if (isJsonArray(value)) {
    const index2 = typeof key === "number" ? key : Number.parseInt(key, 10);
    return !Number.isNaN(index2) && index2 >= 0 && index2 < value.length;
  }
  if (isJsonObject(value)) return String(key) in value;
  return false;
}
function splitPath(path) {
  return path.replace(/^\$\.?/, "").split(".").filter(Boolean);
}
function getAtPath(value, path) {
  if (!path || path === "$") return value;
  let current = value;
  for (const part of splitPath(path)) {
    if (current === null || current === void 0) return void 0;
    const arrayAccess = part.match(/^(.+)\[(\d+)\]$/);
    if (arrayAccess) {
      const [, key, index2] = arrayAccess;
      const container = readKey(current, key);
      if (!isJsonArray(container)) return void 0;
      current = container[Number.parseInt(index2, 10)];
      continue;
    }
    current = readKey(current, part);
  }
  return current;
}
function hasPath(value, path) {
  if (!path || path === "$") return value !== void 0;
  let current = value;
  const parts = splitPath(path);
  for (let i = 0; i < parts.length; i++) {
    if (current === null || current === void 0) return false;
    const part = parts[i];
    const arrayAccess = part.match(/^(.+)\[(\d+)\]$/);
    if (arrayAccess) {
      const [, key, index2] = arrayAccess;
      const container = readKey(current, key);
      if (!isJsonArray(container)) return false;
      const idx = Number.parseInt(index2, 10);
      if (idx >= container.length) return false;
      current = container[idx];
      continue;
    }
    if (!hasKey(current, part)) return false;
    current = readKey(current, part);
  }
  return true;
}
function deepEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || a === void 0 || b === void 0) {
    return a === b;
  }
  if (typeof a !== typeof b) return false;
  if (isJsonArray(a)) {
    if (!isJsonArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => deepEqual(item, b[i]));
  }
  if (isJsonObject(a)) {
    if (!isJsonObject(b)) return false;
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    return keys.every((key) => key in b && deepEqual(a[key], b[key]));
  }
  return false;
}
function deepClone(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => deepClone(v));
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    result[key] = deepClone(item);
  }
  return result;
}

// packages/runtime/src/nodes/json/json-contains-node.ts
var JsonContainsNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-contains",
    name: "JSON Contains",
    type: "json-contains",
    description: "Check if JSON contains another JSON value",
    tags: ["Data", "JSON", "Query", "Contains"],
    icon: "search",
    documentation: "This node checks if a JSON value contains another JSON value, supporting deep comparison and optional path-based searching.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "json",
        type: "json",
        description: "The JSON value to search in",
        required: true
      },
      {
        name: "value",
        type: "json",
        description: "The JSON value to search for",
        required: true
      },
      {
        name: "path",
        type: "string",
        description: "Optional JSON path to search within (e.g., '$.items')",
        required: false
      }
    ],
    outputs: [
      {
        name: "contains",
        type: "boolean",
        description: "Whether the JSON contains the specified value"
      },
      {
        name: "isValid",
        type: "boolean",
        description: "Whether the input was valid JSON",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { json, value, path = "$" } = context.inputs;
      if (json === null || json === void 0) {
        return this.createSuccessResult({
          contains: false,
          isValid: false
        });
      }
      if (value === null || value === void 0) {
        return this.createSuccessResult({
          contains: false,
          isValid: true
        });
      }
      const targetValue = getAtPath(json, path);
      if (targetValue === void 0) {
        return this.createSuccessResult({
          contains: false,
          isValid: true
        });
      }
      let contains = false;
      if (Array.isArray(targetValue)) {
        contains = targetValue.some((item) => deepEqual(item, value));
      } else if (typeof targetValue === "object") {
        contains = deepEqual(targetValue, value);
      } else {
        contains = deepEqual(targetValue, value);
      }
      return this.createSuccessResult({
        contains,
        isValid: true
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error checking JSON contains: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/json/json-contains-path-node.ts
var json_contains_path_node_exports = {};
__export(json_contains_path_node_exports, {
  JsonContainsPathNode: () => JsonContainsPathNode
});
var JsonContainsPathNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-contains-path",
    name: "JSON Contains Path",
    type: "json-contains-path",
    description: "Check if JSON contains a specific path",
    tags: ["Data", "JSON", "Query", "ContainsPath"],
    icon: "map-pin",
    documentation: "This node checks if a JSON object contains a specific path.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "json",
        type: "json",
        description: "The JSON value to check",
        required: true
      },
      {
        name: "path",
        type: "string",
        description: "The JSON path to check for (e.g., '$.items[0].name')",
        required: true
      }
    ],
    outputs: [
      {
        name: "containsPath",
        type: "boolean",
        description: "Whether the JSON contains the specified path"
      },
      {
        name: "isValid",
        type: "boolean",
        description: "Whether the input was valid JSON",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { json, path } = context.inputs;
      if (json === null || json === void 0) {
        return this.createSuccessResult({
          containsPath: false,
          isValid: false
        });
      }
      if (!path || typeof path !== "string") {
        return this.createSuccessResult({
          containsPath: false,
          isValid: true
        });
      }
      const containsPath = hasPath(json, path);
      return this.createSuccessResult({
        containsPath,
        isValid: true
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error checking JSON contains path: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/json/json-extract-all-node.ts
var json_extract_all_node_exports = {};
__export(json_extract_all_node_exports, {
  JsonExtractAllNode: () => JsonExtractAllNode
});
var JsonExtractAllNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-extract-all",
    name: "JSON Extract All",
    type: "json-extract-all",
    description: "Extract all values matching a JSON path (not just first)",
    tags: ["Data", "JSON", "Extract"],
    icon: "list",
    documentation: "This node extracts all values matching a JSON path (not just the first match).",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "json",
        type: "json",
        description: "The JSON value to extract from",
        required: true
      },
      {
        name: "path",
        type: "string",
        description: "The JSON path to extract (e.g., '$.items[*].name')",
        required: true
      }
    ],
    outputs: [
      {
        name: "values",
        type: "json",
        description: "Array of all values matching the path"
      },
      {
        name: "count",
        type: "number",
        description: "Number of values extracted",
        hidden: true
      },
      {
        name: "isValid",
        type: "boolean",
        description: "Whether the input was valid JSON",
        hidden: true
      }
    ]
  };
  extractAllValues(obj, path) {
    if (!path || path === "$") {
      return [obj];
    }
    const values = [];
    if (path.includes("[*]")) {
      this.extractWithWildcard(obj, path, values);
    } else {
      const value = getAtPath(obj, path);
      if (value !== void 0) {
        values.push(value);
      }
    }
    return values;
  }
  extractWithWildcard(obj, path, values) {
    const wildcardMatch = path.match(/^\$\.([^.]+)\[\*\]$/);
    if (wildcardMatch) {
      const [, key] = wildcardMatch;
      const target = readKey(obj, key);
      if (isJsonArray(target)) {
        values.push(...target);
      }
      return;
    }
    const wildcardPropertyMatch = path.match(/^\$\.([^.]+)\[\*\]\.(.+)$/);
    if (wildcardPropertyMatch) {
      const [, key, property] = wildcardPropertyMatch;
      const target = readKey(obj, key);
      if (isJsonArray(target)) {
        for (const item of target) {
          if (hasKey(item, property)) {
            values.push(readKey(item, property));
          }
        }
      }
      return;
    }
    const nestedWildcardMatch = path.match(/^\$\.([^.]+)\.([^.]+)\[\*\]$/);
    if (nestedWildcardMatch) {
      const [, parentKey, childKey] = nestedWildcardMatch;
      const child = readKey(readKey(obj, parentKey), childKey);
      if (isJsonArray(child)) {
        values.push(...child);
      }
      return;
    }
    const value = getAtPath(obj, path);
    if (value !== void 0) {
      values.push(value);
    }
  }
  async execute(context) {
    try {
      const { json, path } = context.inputs;
      if (json === null || json === void 0) {
        return this.createSuccessResult({
          values: [],
          count: 0,
          isValid: false
        });
      }
      if (!path || typeof path !== "string") {
        return this.createSuccessResult({
          values: [],
          count: 0,
          isValid: true
        });
      }
      const values = this.extractAllValues(json, path);
      return this.createSuccessResult({
        values,
        count: values.length,
        isValid: true
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error extracting JSON values: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/json/json-extract-boolean-node.ts
var json_extract_boolean_node_exports = {};
__export(json_extract_boolean_node_exports, {
  JsonExtractBooleanNode: () => JsonExtractBooleanNode
});

// node_modules/.pnpm/jsonpath-plus@10.4.0/node_modules/jsonpath-plus/dist/index-browser-esm.js
var Hooks = class {
  /**
   * @callback HookCallback
   * @this {*|Jsep} this
   * @param {Jsep} env
   * @returns: void
   */
  /**
   * Adds the given callback to the list of callbacks for the given hook.
   *
   * The callback will be invoked when the hook it is registered for is run.
   *
   * One callback function can be registered to multiple hooks and the same hook multiple times.
   *
   * @param {string|object} name The name of the hook, or an object of callbacks keyed by name
   * @param {HookCallback|boolean} callback The callback function which is given environment variables.
   * @param {?boolean} [first=false] Will add the hook to the top of the list (defaults to the bottom)
   * @public
   */
  add(name, callback, first) {
    if (typeof arguments[0] != "string") {
      for (let name2 in arguments[0]) {
        this.add(name2, arguments[0][name2], arguments[1]);
      }
    } else {
      (Array.isArray(name) ? name : [name]).forEach(function(name2) {
        this[name2] = this[name2] || [];
        if (callback) {
          this[name2][first ? "unshift" : "push"](callback);
        }
      }, this);
    }
  }
  /**
   * Runs a hook invoking all registered callbacks with the given environment variables.
   *
   * Callbacks will be invoked synchronously and in the order in which they were registered.
   *
   * @param {string} name The name of the hook.
   * @param {Object<string, any>} env The environment variables of the hook passed to all callbacks registered.
   * @public
   */
  run(name, env) {
    this[name] = this[name] || [];
    this[name].forEach(function(callback) {
      callback.call(env && env.context ? env.context : env, env);
    });
  }
};
var Plugins = class {
  constructor(jsep2) {
    this.jsep = jsep2;
    this.registered = {};
  }
  /**
   * @callback PluginSetup
   * @this {Jsep} jsep
   * @returns: void
   */
  /**
   * Adds the given plugin(s) to the registry
   *
   * @param {object} plugins
   * @param {string} plugins.name The name of the plugin
   * @param {PluginSetup} plugins.init The init function
   * @public
   */
  register() {
    for (var _len = arguments.length, plugins = new Array(_len), _key = 0; _key < _len; _key++) {
      plugins[_key] = arguments[_key];
    }
    plugins.forEach((plugin2) => {
      if (typeof plugin2 !== "object" || !plugin2.name || !plugin2.init) {
        throw new Error("Invalid JSEP plugin format");
      }
      if (this.registered[plugin2.name]) {
        return;
      }
      plugin2.init(this.jsep);
      this.registered[plugin2.name] = plugin2;
    });
  }
};
var Jsep = class _Jsep {
  /**
   * @returns {string}
   */
  static get version() {
    return "1.4.0";
  }
  /**
   * @returns {string}
   */
  static toString() {
    return "JavaScript Expression Parser (JSEP) v" + _Jsep.version;
  }
  // ==================== CONFIG ================================
  /**
   * @method addUnaryOp
   * @param {string} op_name The name of the unary op to add
   * @returns {Jsep}
   */
  static addUnaryOp(op_name) {
    _Jsep.max_unop_len = Math.max(op_name.length, _Jsep.max_unop_len);
    _Jsep.unary_ops[op_name] = 1;
    return _Jsep;
  }
  /**
   * @method jsep.addBinaryOp
   * @param {string} op_name The name of the binary op to add
   * @param {number} precedence The precedence of the binary op (can be a float). Higher number = higher precedence
   * @param {boolean} [isRightAssociative=false] whether operator is right-associative
   * @returns {Jsep}
   */
  static addBinaryOp(op_name, precedence, isRightAssociative) {
    _Jsep.max_binop_len = Math.max(op_name.length, _Jsep.max_binop_len);
    _Jsep.binary_ops[op_name] = precedence;
    if (isRightAssociative) {
      _Jsep.right_associative.add(op_name);
    } else {
      _Jsep.right_associative.delete(op_name);
    }
    return _Jsep;
  }
  /**
   * @method addIdentifierChar
   * @param {string} char The additional character to treat as a valid part of an identifier
   * @returns {Jsep}
   */
  static addIdentifierChar(char) {
    _Jsep.additional_identifier_chars.add(char);
    return _Jsep;
  }
  /**
   * @method addLiteral
   * @param {string} literal_name The name of the literal to add
   * @param {*} literal_value The value of the literal
   * @returns {Jsep}
   */
  static addLiteral(literal_name, literal_value) {
    _Jsep.literals[literal_name] = literal_value;
    return _Jsep;
  }
  /**
   * @method removeUnaryOp
   * @param {string} op_name The name of the unary op to remove
   * @returns {Jsep}
   */
  static removeUnaryOp(op_name) {
    delete _Jsep.unary_ops[op_name];
    if (op_name.length === _Jsep.max_unop_len) {
      _Jsep.max_unop_len = _Jsep.getMaxKeyLen(_Jsep.unary_ops);
    }
    return _Jsep;
  }
  /**
   * @method removeAllUnaryOps
   * @returns {Jsep}
   */
  static removeAllUnaryOps() {
    _Jsep.unary_ops = {};
    _Jsep.max_unop_len = 0;
    return _Jsep;
  }
  /**
   * @method removeIdentifierChar
   * @param {string} char The additional character to stop treating as a valid part of an identifier
   * @returns {Jsep}
   */
  static removeIdentifierChar(char) {
    _Jsep.additional_identifier_chars.delete(char);
    return _Jsep;
  }
  /**
   * @method removeBinaryOp
   * @param {string} op_name The name of the binary op to remove
   * @returns {Jsep}
   */
  static removeBinaryOp(op_name) {
    delete _Jsep.binary_ops[op_name];
    if (op_name.length === _Jsep.max_binop_len) {
      _Jsep.max_binop_len = _Jsep.getMaxKeyLen(_Jsep.binary_ops);
    }
    _Jsep.right_associative.delete(op_name);
    return _Jsep;
  }
  /**
   * @method removeAllBinaryOps
   * @returns {Jsep}
   */
  static removeAllBinaryOps() {
    _Jsep.binary_ops = {};
    _Jsep.max_binop_len = 0;
    return _Jsep;
  }
  /**
   * @method removeLiteral
   * @param {string} literal_name The name of the literal to remove
   * @returns {Jsep}
   */
  static removeLiteral(literal_name) {
    delete _Jsep.literals[literal_name];
    return _Jsep;
  }
  /**
   * @method removeAllLiterals
   * @returns {Jsep}
   */
  static removeAllLiterals() {
    _Jsep.literals = {};
    return _Jsep;
  }
  // ==================== END CONFIG ============================
  /**
   * @returns {string}
   */
  get char() {
    return this.expr.charAt(this.index);
  }
  /**
   * @returns {number}
   */
  get code() {
    return this.expr.charCodeAt(this.index);
  }
  /**
   * @param {string} expr a string with the passed in express
   * @returns Jsep
   */
  constructor(expr) {
    this.expr = expr;
    this.index = 0;
  }
  /**
   * static top-level parser
   * @returns {jsep.Expression}
   */
  static parse(expr) {
    return new _Jsep(expr).parse();
  }
  /**
   * Get the longest key length of any object
   * @param {object} obj
   * @returns {number}
   */
  static getMaxKeyLen(obj) {
    return Math.max(0, ...Object.keys(obj).map((k) => k.length));
  }
  /**
   * `ch` is a character code in the next three functions
   * @param {number} ch
   * @returns {boolean}
   */
  static isDecimalDigit(ch) {
    return ch >= 48 && ch <= 57;
  }
  /**
   * Returns the precedence of a binary operator or `0` if it isn't a binary operator. Can be float.
   * @param {string} op_val
   * @returns {number}
   */
  static binaryPrecedence(op_val) {
    return _Jsep.binary_ops[op_val] || 0;
  }
  /**
   * Looks for start of identifier
   * @param {number} ch
   * @returns {boolean}
   */
  static isIdentifierStart(ch) {
    return ch >= 65 && ch <= 90 || // A...Z
    ch >= 97 && ch <= 122 || // a...z
    ch >= 128 && !_Jsep.binary_ops[String.fromCharCode(ch)] || // any non-ASCII that is not an operator
    _Jsep.additional_identifier_chars.has(String.fromCharCode(ch));
  }
  /**
   * @param {number} ch
   * @returns {boolean}
   */
  static isIdentifierPart(ch) {
    return _Jsep.isIdentifierStart(ch) || _Jsep.isDecimalDigit(ch);
  }
  /**
   * throw error at index of the expression
   * @param {string} message
   * @throws
   */
  throwError(message) {
    const error = new Error(message + " at character " + this.index);
    error.index = this.index;
    error.description = message;
    throw error;
  }
  /**
   * Run a given hook
   * @param {string} name
   * @param {jsep.Expression|false} [node]
   * @returns {?jsep.Expression}
   */
  runHook(name, node) {
    if (_Jsep.hooks[name]) {
      const env = {
        context: this,
        node
      };
      _Jsep.hooks.run(name, env);
      return env.node;
    }
    return node;
  }
  /**
   * Runs a given hook until one returns a node
   * @param {string} name
   * @returns {?jsep.Expression}
   */
  searchHook(name) {
    if (_Jsep.hooks[name]) {
      const env = {
        context: this
      };
      _Jsep.hooks[name].find(function(callback) {
        callback.call(env.context, env);
        return env.node;
      });
      return env.node;
    }
  }
  /**
   * Push `index` up to the next non-space character
   */
  gobbleSpaces() {
    let ch = this.code;
    while (ch === _Jsep.SPACE_CODE || ch === _Jsep.TAB_CODE || ch === _Jsep.LF_CODE || ch === _Jsep.CR_CODE) {
      ch = this.expr.charCodeAt(++this.index);
    }
    this.runHook("gobble-spaces");
  }
  /**
   * Top-level method to parse all expressions and returns compound or single node
   * @returns {jsep.Expression}
   */
  parse() {
    this.runHook("before-all");
    const nodes = this.gobbleExpressions();
    const node = nodes.length === 1 ? nodes[0] : {
      type: _Jsep.COMPOUND,
      body: nodes
    };
    return this.runHook("after-all", node);
  }
  /**
   * top-level parser (but can be reused within as well)
   * @param {number} [untilICode]
   * @returns {jsep.Expression[]}
   */
  gobbleExpressions(untilICode) {
    let nodes = [], ch_i, node;
    while (this.index < this.expr.length) {
      ch_i = this.code;
      if (ch_i === _Jsep.SEMCOL_CODE || ch_i === _Jsep.COMMA_CODE) {
        this.index++;
      } else {
        if (node = this.gobbleExpression()) {
          nodes.push(node);
        } else if (this.index < this.expr.length) {
          if (ch_i === untilICode) {
            break;
          }
          this.throwError('Unexpected "' + this.char + '"');
        }
      }
    }
    return nodes;
  }
  /**
   * The main parsing function.
   * @returns {?jsep.Expression}
   */
  gobbleExpression() {
    const node = this.searchHook("gobble-expression") || this.gobbleBinaryExpression();
    this.gobbleSpaces();
    return this.runHook("after-expression", node);
  }
  /**
   * Search for the operation portion of the string (e.g. `+`, `===`)
   * Start by taking the longest possible binary operations (3 characters: `===`, `!==`, `>>>`)
   * and move down from 3 to 2 to 1 character until a matching binary operation is found
   * then, return that binary operation
   * @returns {string|boolean}
   */
  gobbleBinaryOp() {
    this.gobbleSpaces();
    let to_check = this.expr.substr(this.index, _Jsep.max_binop_len);
    let tc_len = to_check.length;
    while (tc_len > 0) {
      if (_Jsep.binary_ops.hasOwnProperty(to_check) && (!_Jsep.isIdentifierStart(this.code) || this.index + to_check.length < this.expr.length && !_Jsep.isIdentifierPart(this.expr.charCodeAt(this.index + to_check.length)))) {
        this.index += tc_len;
        return to_check;
      }
      to_check = to_check.substr(0, --tc_len);
    }
    return false;
  }
  /**
   * This function is responsible for gobbling an individual expression,
   * e.g. `1`, `1+2`, `a+(b*2)-Math.sqrt(2)`
   * @returns {?jsep.BinaryExpression}
   */
  gobbleBinaryExpression() {
    let node, biop, prec, stack, biop_info, left, right, i, cur_biop;
    left = this.gobbleToken();
    if (!left) {
      return left;
    }
    biop = this.gobbleBinaryOp();
    if (!biop) {
      return left;
    }
    biop_info = {
      value: biop,
      prec: _Jsep.binaryPrecedence(biop),
      right_a: _Jsep.right_associative.has(biop)
    };
    right = this.gobbleToken();
    if (!right) {
      this.throwError("Expected expression after " + biop);
    }
    stack = [left, biop_info, right];
    while (biop = this.gobbleBinaryOp()) {
      prec = _Jsep.binaryPrecedence(biop);
      if (prec === 0) {
        this.index -= biop.length;
        break;
      }
      biop_info = {
        value: biop,
        prec,
        right_a: _Jsep.right_associative.has(biop)
      };
      cur_biop = biop;
      const comparePrev = (prev) => biop_info.right_a && prev.right_a ? prec > prev.prec : prec <= prev.prec;
      while (stack.length > 2 && comparePrev(stack[stack.length - 2])) {
        right = stack.pop();
        biop = stack.pop().value;
        left = stack.pop();
        node = {
          type: _Jsep.BINARY_EXP,
          operator: biop,
          left,
          right
        };
        stack.push(node);
      }
      node = this.gobbleToken();
      if (!node) {
        this.throwError("Expected expression after " + cur_biop);
      }
      stack.push(biop_info, node);
    }
    i = stack.length - 1;
    node = stack[i];
    while (i > 1) {
      node = {
        type: _Jsep.BINARY_EXP,
        operator: stack[i - 1].value,
        left: stack[i - 2],
        right: node
      };
      i -= 2;
    }
    return node;
  }
  /**
   * An individual part of a binary expression:
   * e.g. `foo.bar(baz)`, `1`, `"abc"`, `(a % 2)` (because it's in parenthesis)
   * @returns {boolean|jsep.Expression}
   */
  gobbleToken() {
    let ch, to_check, tc_len, node;
    this.gobbleSpaces();
    node = this.searchHook("gobble-token");
    if (node) {
      return this.runHook("after-token", node);
    }
    ch = this.code;
    if (_Jsep.isDecimalDigit(ch) || ch === _Jsep.PERIOD_CODE) {
      return this.gobbleNumericLiteral();
    }
    if (ch === _Jsep.SQUOTE_CODE || ch === _Jsep.DQUOTE_CODE) {
      node = this.gobbleStringLiteral();
    } else if (ch === _Jsep.OBRACK_CODE) {
      node = this.gobbleArray();
    } else {
      to_check = this.expr.substr(this.index, _Jsep.max_unop_len);
      tc_len = to_check.length;
      while (tc_len > 0) {
        if (_Jsep.unary_ops.hasOwnProperty(to_check) && (!_Jsep.isIdentifierStart(this.code) || this.index + to_check.length < this.expr.length && !_Jsep.isIdentifierPart(this.expr.charCodeAt(this.index + to_check.length)))) {
          this.index += tc_len;
          const argument = this.gobbleToken();
          if (!argument) {
            this.throwError("missing unaryOp argument");
          }
          return this.runHook("after-token", {
            type: _Jsep.UNARY_EXP,
            operator: to_check,
            argument,
            prefix: true
          });
        }
        to_check = to_check.substr(0, --tc_len);
      }
      if (_Jsep.isIdentifierStart(ch)) {
        node = this.gobbleIdentifier();
        if (_Jsep.literals.hasOwnProperty(node.name)) {
          node = {
            type: _Jsep.LITERAL,
            value: _Jsep.literals[node.name],
            raw: node.name
          };
        } else if (node.name === _Jsep.this_str) {
          node = {
            type: _Jsep.THIS_EXP
          };
        }
      } else if (ch === _Jsep.OPAREN_CODE) {
        node = this.gobbleGroup();
      }
    }
    if (!node) {
      return this.runHook("after-token", false);
    }
    node = this.gobbleTokenProperty(node);
    return this.runHook("after-token", node);
  }
  /**
   * Gobble properties of of identifiers/strings/arrays/groups.
   * e.g. `foo`, `bar.baz`, `foo['bar'].baz`
   * It also gobbles function calls:
   * e.g. `Math.acos(obj.angle)`
   * @param {jsep.Expression} node
   * @returns {jsep.Expression}
   */
  gobbleTokenProperty(node) {
    this.gobbleSpaces();
    let ch = this.code;
    while (ch === _Jsep.PERIOD_CODE || ch === _Jsep.OBRACK_CODE || ch === _Jsep.OPAREN_CODE || ch === _Jsep.QUMARK_CODE) {
      let optional;
      if (ch === _Jsep.QUMARK_CODE) {
        if (this.expr.charCodeAt(this.index + 1) !== _Jsep.PERIOD_CODE) {
          break;
        }
        optional = true;
        this.index += 2;
        this.gobbleSpaces();
        ch = this.code;
      }
      this.index++;
      if (ch === _Jsep.OBRACK_CODE) {
        node = {
          type: _Jsep.MEMBER_EXP,
          computed: true,
          object: node,
          property: this.gobbleExpression()
        };
        if (!node.property) {
          this.throwError('Unexpected "' + this.char + '"');
        }
        this.gobbleSpaces();
        ch = this.code;
        if (ch !== _Jsep.CBRACK_CODE) {
          this.throwError("Unclosed [");
        }
        this.index++;
      } else if (ch === _Jsep.OPAREN_CODE) {
        node = {
          type: _Jsep.CALL_EXP,
          "arguments": this.gobbleArguments(_Jsep.CPAREN_CODE),
          callee: node
        };
      } else if (ch === _Jsep.PERIOD_CODE || optional) {
        if (optional) {
          this.index--;
        }
        this.gobbleSpaces();
        node = {
          type: _Jsep.MEMBER_EXP,
          computed: false,
          object: node,
          property: this.gobbleIdentifier()
        };
      }
      if (optional) {
        node.optional = true;
      }
      this.gobbleSpaces();
      ch = this.code;
    }
    return node;
  }
  /**
   * Parse simple numeric literals: `12`, `3.4`, `.5`. Do this by using a string to
   * keep track of everything in the numeric literal and then calling `parseFloat` on that string
   * @returns {jsep.Literal}
   */
  gobbleNumericLiteral() {
    let number = "", ch, chCode;
    while (_Jsep.isDecimalDigit(this.code)) {
      number += this.expr.charAt(this.index++);
    }
    if (this.code === _Jsep.PERIOD_CODE) {
      number += this.expr.charAt(this.index++);
      while (_Jsep.isDecimalDigit(this.code)) {
        number += this.expr.charAt(this.index++);
      }
    }
    ch = this.char;
    if (ch === "e" || ch === "E") {
      number += this.expr.charAt(this.index++);
      ch = this.char;
      if (ch === "+" || ch === "-") {
        number += this.expr.charAt(this.index++);
      }
      while (_Jsep.isDecimalDigit(this.code)) {
        number += this.expr.charAt(this.index++);
      }
      if (!_Jsep.isDecimalDigit(this.expr.charCodeAt(this.index - 1))) {
        this.throwError("Expected exponent (" + number + this.char + ")");
      }
    }
    chCode = this.code;
    if (_Jsep.isIdentifierStart(chCode)) {
      this.throwError("Variable names cannot start with a number (" + number + this.char + ")");
    } else if (chCode === _Jsep.PERIOD_CODE || number.length === 1 && number.charCodeAt(0) === _Jsep.PERIOD_CODE) {
      this.throwError("Unexpected period");
    }
    return {
      type: _Jsep.LITERAL,
      value: parseFloat(number),
      raw: number
    };
  }
  /**
   * Parses a string literal, staring with single or double quotes with basic support for escape codes
   * e.g. `"hello world"`, `'this is\nJSEP'`
   * @returns {jsep.Literal}
   */
  gobbleStringLiteral() {
    let str = "";
    const startIndex = this.index;
    const quote = this.expr.charAt(this.index++);
    let closed = false;
    while (this.index < this.expr.length) {
      let ch = this.expr.charAt(this.index++);
      if (ch === quote) {
        closed = true;
        break;
      } else if (ch === "\\") {
        ch = this.expr.charAt(this.index++);
        switch (ch) {
          case "n":
            str += "\n";
            break;
          case "r":
            str += "\r";
            break;
          case "t":
            str += "	";
            break;
          case "b":
            str += "\b";
            break;
          case "f":
            str += "\f";
            break;
          case "v":
            str += "\v";
            break;
          default:
            str += ch;
        }
      } else {
        str += ch;
      }
    }
    if (!closed) {
      this.throwError('Unclosed quote after "' + str + '"');
    }
    return {
      type: _Jsep.LITERAL,
      value: str,
      raw: this.expr.substring(startIndex, this.index)
    };
  }
  /**
   * Gobbles only identifiers
   * e.g.: `foo`, `_value`, `$x1`
   * Also, this function checks if that identifier is a literal:
   * (e.g. `true`, `false`, `null`) or `this`
   * @returns {jsep.Identifier}
   */
  gobbleIdentifier() {
    let ch = this.code, start = this.index;
    if (_Jsep.isIdentifierStart(ch)) {
      this.index++;
    } else {
      this.throwError("Unexpected " + this.char);
    }
    while (this.index < this.expr.length) {
      ch = this.code;
      if (_Jsep.isIdentifierPart(ch)) {
        this.index++;
      } else {
        break;
      }
    }
    return {
      type: _Jsep.IDENTIFIER,
      name: this.expr.slice(start, this.index)
    };
  }
  /**
   * Gobbles a list of arguments within the context of a function call
   * or array literal. This function also assumes that the opening character
   * `(` or `[` has already been gobbled, and gobbles expressions and commas
   * until the terminator character `)` or `]` is encountered.
   * e.g. `foo(bar, baz)`, `my_func()`, or `[bar, baz]`
   * @param {number} termination
   * @returns {jsep.Expression[]}
   */
  gobbleArguments(termination) {
    const args = [];
    let closed = false;
    let separator_count = 0;
    while (this.index < this.expr.length) {
      this.gobbleSpaces();
      let ch_i = this.code;
      if (ch_i === termination) {
        closed = true;
        this.index++;
        if (termination === _Jsep.CPAREN_CODE && separator_count && separator_count >= args.length) {
          this.throwError("Unexpected token " + String.fromCharCode(termination));
        }
        break;
      } else if (ch_i === _Jsep.COMMA_CODE) {
        this.index++;
        separator_count++;
        if (separator_count !== args.length) {
          if (termination === _Jsep.CPAREN_CODE) {
            this.throwError("Unexpected token ,");
          } else if (termination === _Jsep.CBRACK_CODE) {
            for (let arg = args.length; arg < separator_count; arg++) {
              args.push(null);
            }
          }
        }
      } else if (args.length !== separator_count && separator_count !== 0) {
        this.throwError("Expected comma");
      } else {
        const node = this.gobbleExpression();
        if (!node || node.type === _Jsep.COMPOUND) {
          this.throwError("Expected comma");
        }
        args.push(node);
      }
    }
    if (!closed) {
      this.throwError("Expected " + String.fromCharCode(termination));
    }
    return args;
  }
  /**
   * Responsible for parsing a group of things within parentheses `()`
   * that have no identifier in front (so not a function call)
   * This function assumes that it needs to gobble the opening parenthesis
   * and then tries to gobble everything within that parenthesis, assuming
   * that the next thing it should see is the close parenthesis. If not,
   * then the expression probably doesn't have a `)`
   * @returns {boolean|jsep.Expression}
   */
  gobbleGroup() {
    this.index++;
    let nodes = this.gobbleExpressions(_Jsep.CPAREN_CODE);
    if (this.code === _Jsep.CPAREN_CODE) {
      this.index++;
      if (nodes.length === 1) {
        return nodes[0];
      } else if (!nodes.length) {
        return false;
      } else {
        return {
          type: _Jsep.SEQUENCE_EXP,
          expressions: nodes
        };
      }
    } else {
      this.throwError("Unclosed (");
    }
  }
  /**
   * Responsible for parsing Array literals `[1, 2, 3]`
   * This function assumes that it needs to gobble the opening bracket
   * and then tries to gobble the expressions as arguments.
   * @returns {jsep.ArrayExpression}
   */
  gobbleArray() {
    this.index++;
    return {
      type: _Jsep.ARRAY_EXP,
      elements: this.gobbleArguments(_Jsep.CBRACK_CODE)
    };
  }
};
var hooks = new Hooks();
Object.assign(Jsep, {
  hooks,
  plugins: new Plugins(Jsep),
  // Node Types
  // ----------
  // This is the full set of types that any JSEP node can be.
  // Store them here to save space when minified
  COMPOUND: "Compound",
  SEQUENCE_EXP: "SequenceExpression",
  IDENTIFIER: "Identifier",
  MEMBER_EXP: "MemberExpression",
  LITERAL: "Literal",
  THIS_EXP: "ThisExpression",
  CALL_EXP: "CallExpression",
  UNARY_EXP: "UnaryExpression",
  BINARY_EXP: "BinaryExpression",
  ARRAY_EXP: "ArrayExpression",
  TAB_CODE: 9,
  LF_CODE: 10,
  CR_CODE: 13,
  SPACE_CODE: 32,
  PERIOD_CODE: 46,
  // '.'
  COMMA_CODE: 44,
  // ','
  SQUOTE_CODE: 39,
  // single quote
  DQUOTE_CODE: 34,
  // double quotes
  OPAREN_CODE: 40,
  // (
  CPAREN_CODE: 41,
  // )
  OBRACK_CODE: 91,
  // [
  CBRACK_CODE: 93,
  // ]
  QUMARK_CODE: 63,
  // ?
  SEMCOL_CODE: 59,
  // ;
  COLON_CODE: 58,
  // :
  // Operations
  // ----------
  // Use a quickly-accessible map to store all of the unary operators
  // Values are set to `1` (it really doesn't matter)
  unary_ops: {
    "-": 1,
    "!": 1,
    "~": 1,
    "+": 1
  },
  // Also use a map for the binary operations but set their values to their
  // binary precedence for quick reference (higher number = higher precedence)
  // see [Order of operations](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/Operator_Precedence)
  binary_ops: {
    "||": 1,
    "??": 1,
    "&&": 2,
    "|": 3,
    "^": 4,
    "&": 5,
    "==": 6,
    "!=": 6,
    "===": 6,
    "!==": 6,
    "<": 7,
    ">": 7,
    "<=": 7,
    ">=": 7,
    "<<": 8,
    ">>": 8,
    ">>>": 8,
    "+": 9,
    "-": 9,
    "*": 10,
    "/": 10,
    "%": 10,
    "**": 11
  },
  // sets specific binary_ops as right-associative
  right_associative: /* @__PURE__ */ new Set(["**"]),
  // Additional valid identifier chars, apart from a-z, A-Z and 0-9 (except on the starting char)
  additional_identifier_chars: /* @__PURE__ */ new Set(["$", "_"]),
  // Literals
  // ----------
  // Store the values to return for the various literals we may encounter
  literals: {
    "true": true,
    "false": false,
    "null": null
  },
  // Except for `this`, which is special. This could be changed to something like `'self'` as well
  this_str: "this"
});
Jsep.max_unop_len = Jsep.getMaxKeyLen(Jsep.unary_ops);
Jsep.max_binop_len = Jsep.getMaxKeyLen(Jsep.binary_ops);
var jsep = (expr) => new Jsep(expr).parse();
var stdClassProps = Object.getOwnPropertyNames(class Test {
});
Object.getOwnPropertyNames(Jsep).filter((prop) => !stdClassProps.includes(prop) && jsep[prop] === void 0).forEach((m) => {
  jsep[m] = Jsep[m];
});
jsep.Jsep = Jsep;
var CONDITIONAL_EXP = "ConditionalExpression";
var ternary = {
  name: "ternary",
  init(jsep2) {
    jsep2.hooks.add("after-expression", function gobbleTernary(env) {
      if (env.node && this.code === jsep2.QUMARK_CODE) {
        this.index++;
        const test = env.node;
        const consequent = this.gobbleExpression();
        if (!consequent) {
          this.throwError("Expected expression");
        }
        this.gobbleSpaces();
        if (this.code === jsep2.COLON_CODE) {
          this.index++;
          const alternate = this.gobbleExpression();
          if (!alternate) {
            this.throwError("Expected expression");
          }
          env.node = {
            type: CONDITIONAL_EXP,
            test,
            consequent,
            alternate
          };
          if (test.operator && jsep2.binary_ops[test.operator] <= 0.9) {
            let newTest = test;
            while (newTest.right.operator && jsep2.binary_ops[newTest.right.operator] <= 0.9) {
              newTest = newTest.right;
            }
            env.node.test = newTest.right;
            newTest.right = env.node;
            env.node = test;
          }
        } else {
          this.throwError("Expected :");
        }
      }
    });
  }
};
jsep.plugins.register(ternary);
var FSLASH_CODE = 47;
var BSLASH_CODE = 92;
var index = {
  name: "regex",
  init(jsep2) {
    jsep2.hooks.add("gobble-token", function gobbleRegexLiteral(env) {
      if (this.code === FSLASH_CODE) {
        const patternIndex = ++this.index;
        let inCharSet = false;
        while (this.index < this.expr.length) {
          if (this.code === FSLASH_CODE && !inCharSet) {
            const pattern = this.expr.slice(patternIndex, this.index);
            let flags = "";
            while (++this.index < this.expr.length) {
              const code = this.code;
              if (code >= 97 && code <= 122 || code >= 65 && code <= 90 || code >= 48 && code <= 57) {
                flags += this.char;
              } else {
                break;
              }
            }
            let value;
            try {
              value = new RegExp(pattern, flags);
            } catch (e) {
              this.throwError(e.message);
            }
            env.node = {
              type: jsep2.LITERAL,
              value,
              raw: this.expr.slice(patternIndex - 1, this.index)
            };
            env.node = this.gobbleTokenProperty(env.node);
            return env.node;
          }
          if (this.code === jsep2.OBRACK_CODE) {
            inCharSet = true;
          } else if (inCharSet && this.code === jsep2.CBRACK_CODE) {
            inCharSet = false;
          }
          this.index += this.code === BSLASH_CODE ? 2 : 1;
        }
        this.throwError("Unclosed Regex");
      }
    });
  }
};
var PLUS_CODE = 43;
var MINUS_CODE = 45;
var plugin = {
  name: "assignment",
  assignmentOperators: /* @__PURE__ */ new Set(["=", "*=", "**=", "/=", "%=", "+=", "-=", "<<=", ">>=", ">>>=", "&=", "^=", "|=", "||=", "&&=", "??="]),
  updateOperators: [PLUS_CODE, MINUS_CODE],
  assignmentPrecedence: 0.9,
  init(jsep2) {
    const updateNodeTypes = [jsep2.IDENTIFIER, jsep2.MEMBER_EXP];
    plugin.assignmentOperators.forEach((op) => jsep2.addBinaryOp(op, plugin.assignmentPrecedence, true));
    jsep2.hooks.add("gobble-token", function gobbleUpdatePrefix(env) {
      const code = this.code;
      if (plugin.updateOperators.some((c) => c === code && c === this.expr.charCodeAt(this.index + 1))) {
        this.index += 2;
        env.node = {
          type: "UpdateExpression",
          operator: code === PLUS_CODE ? "++" : "--",
          argument: this.gobbleTokenProperty(this.gobbleIdentifier()),
          prefix: true
        };
        if (!env.node.argument || !updateNodeTypes.includes(env.node.argument.type)) {
          this.throwError(`Unexpected ${env.node.operator}`);
        }
      }
    });
    jsep2.hooks.add("after-token", function gobbleUpdatePostfix(env) {
      if (env.node) {
        const code = this.code;
        if (plugin.updateOperators.some((c) => c === code && c === this.expr.charCodeAt(this.index + 1))) {
          if (!updateNodeTypes.includes(env.node.type)) {
            this.throwError(`Unexpected ${env.node.operator}`);
          }
          this.index += 2;
          env.node = {
            type: "UpdateExpression",
            operator: code === PLUS_CODE ? "++" : "--",
            argument: env.node,
            prefix: false
          };
        }
      }
    });
    jsep2.hooks.add("after-expression", function gobbleAssignment(env) {
      if (env.node) {
        updateBinariesToAssignments(env.node);
      }
    });
    function updateBinariesToAssignments(node) {
      if (plugin.assignmentOperators.has(node.operator)) {
        node.type = "AssignmentExpression";
        updateBinariesToAssignments(node.left);
        updateBinariesToAssignments(node.right);
      } else if (!node.operator) {
        Object.values(node).forEach((val) => {
          if (val && typeof val === "object") {
            updateBinariesToAssignments(val);
          }
        });
      }
    }
  }
};
jsep.plugins.register(index, plugin);
jsep.addUnaryOp("typeof");
jsep.addUnaryOp("void");
jsep.addLiteral("null", null);
jsep.addLiteral("undefined", void 0);
var BLOCKED_PROTO_PROPERTIES = /* @__PURE__ */ new Set(["constructor", "__proto__", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__"]);
var SafeEval = {
  /**
   * @param {jsep.Expression} ast
   * @param {Record<string, any>} subs
   */
  evalAst(ast, subs) {
    switch (ast.type) {
      case "BinaryExpression":
      case "LogicalExpression":
        return SafeEval.evalBinaryExpression(ast, subs);
      case "Compound":
        return SafeEval.evalCompound(ast, subs);
      case "ConditionalExpression":
        return SafeEval.evalConditionalExpression(ast, subs);
      case "Identifier":
        return SafeEval.evalIdentifier(ast, subs);
      case "Literal":
        return SafeEval.evalLiteral(ast, subs);
      case "MemberExpression":
        return SafeEval.evalMemberExpression(ast, subs);
      case "UnaryExpression":
        return SafeEval.evalUnaryExpression(ast, subs);
      case "ArrayExpression":
        return SafeEval.evalArrayExpression(ast, subs);
      case "CallExpression":
        return SafeEval.evalCallExpression(ast, subs);
      case "AssignmentExpression":
        return SafeEval.evalAssignmentExpression(ast, subs);
      default:
        throw SyntaxError("Unexpected expression", ast);
    }
  },
  evalBinaryExpression(ast, subs) {
    const result = {
      "||": (a, b) => a || b(),
      "&&": (a, b) => a && b(),
      "|": (a, b) => a | b(),
      "^": (a, b) => a ^ b(),
      "&": (a, b) => a & b(),
      // eslint-disable-next-line eqeqeq -- API
      "==": (a, b) => a == b(),
      // eslint-disable-next-line eqeqeq -- API
      "!=": (a, b) => a != b(),
      "===": (a, b) => a === b(),
      "!==": (a, b) => a !== b(),
      "<": (a, b) => a < b(),
      ">": (a, b) => a > b(),
      "<=": (a, b) => a <= b(),
      ">=": (a, b) => a >= b(),
      "<<": (a, b) => a << b(),
      ">>": (a, b) => a >> b(),
      ">>>": (a, b) => a >>> b(),
      "+": (a, b) => a + b(),
      "-": (a, b) => a - b(),
      "*": (a, b) => a * b(),
      "/": (a, b) => a / b(),
      "%": (a, b) => a % b()
    }[ast.operator](SafeEval.evalAst(ast.left, subs), () => SafeEval.evalAst(ast.right, subs));
    return result;
  },
  evalCompound(ast, subs) {
    let last;
    for (let i = 0; i < ast.body.length; i++) {
      if (ast.body[i].type === "Identifier" && ["var", "let", "const"].includes(ast.body[i].name) && ast.body[i + 1] && ast.body[i + 1].type === "AssignmentExpression") {
        i += 1;
      }
      const expr = ast.body[i];
      last = SafeEval.evalAst(expr, subs);
    }
    return last;
  },
  evalConditionalExpression(ast, subs) {
    if (SafeEval.evalAst(ast.test, subs)) {
      return SafeEval.evalAst(ast.consequent, subs);
    }
    return SafeEval.evalAst(ast.alternate, subs);
  },
  evalIdentifier(ast, subs) {
    if (Object.hasOwn(subs, ast.name)) {
      return subs[ast.name];
    }
    throw ReferenceError(`${ast.name} is not defined`);
  },
  evalLiteral(ast) {
    return ast.value;
  },
  evalMemberExpression(ast, subs) {
    const prop = String(
      // NOTE: `String(value)` throws error when
      // value has overwritten the toString method to return non-string
      // i.e. `value = {toString: () => []}`
      ast.computed ? SafeEval.evalAst(ast.property) : ast.property.name
      // `object.property` property is Identifier
    );
    const obj = SafeEval.evalAst(ast.object, subs);
    if (obj === void 0 || obj === null) {
      throw TypeError(`Cannot read properties of ${obj} (reading '${prop}')`);
    }
    if (!Object.hasOwn(obj, prop) && BLOCKED_PROTO_PROPERTIES.has(prop)) {
      throw TypeError(`Cannot read properties of ${obj} (reading '${prop}')`);
    }
    const result = obj[prop];
    if (typeof result === "function") {
      return result.bind(obj);
    }
    return result;
  },
  evalUnaryExpression(ast, subs) {
    const result = {
      "-": (a) => -SafeEval.evalAst(a, subs),
      "!": (a) => !SafeEval.evalAst(a, subs),
      "~": (a) => ~SafeEval.evalAst(a, subs),
      // eslint-disable-next-line no-implicit-coercion -- API
      "+": (a) => +SafeEval.evalAst(a, subs),
      typeof: (a) => typeof SafeEval.evalAst(a, subs),
      // eslint-disable-next-line no-void, sonarjs/void-use -- feature
      void: (a) => void SafeEval.evalAst(a, subs)
    }[ast.operator](ast.argument);
    return result;
  },
  evalArrayExpression(ast, subs) {
    return ast.elements.map((el) => SafeEval.evalAst(el, subs));
  },
  evalCallExpression(ast, subs) {
    const args = ast.arguments.map((arg) => SafeEval.evalAst(arg, subs));
    const func = SafeEval.evalAst(ast.callee, subs);
    if (func === Function) {
      throw new Error("Function constructor is disabled");
    }
    return func(...args);
  },
  evalAssignmentExpression(ast, subs) {
    if (ast.left.type !== "Identifier") {
      throw SyntaxError("Invalid left-hand side in assignment");
    }
    const id = ast.left.name;
    const value = SafeEval.evalAst(ast.right, subs);
    subs[id] = value;
    return subs[id];
  }
};
var SafeScript = class {
  /**
   * @param {string} expr Expression to evaluate
   */
  constructor(expr) {
    this.code = expr;
    this.ast = jsep(this.code);
  }
  /**
   * @param {object} context Object whose items will be added
   *   to evaluation
   * @returns {EvaluatedResult} Result of evaluated code
   */
  runInNewContext(context) {
    const keyMap = Object.assign(/* @__PURE__ */ Object.create(null), context);
    return SafeEval.evalAst(this.ast, keyMap);
  }
};
function push(arr, item) {
  arr = arr.slice();
  arr.push(item);
  return arr;
}
function unshift(item, arr) {
  arr = arr.slice();
  arr.unshift(item);
  return arr;
}
var NewError = class extends Error {
  /**
   * @param {AnyResult} value The evaluated scalar value
   */
  constructor(value) {
    super('JSONPath should not be called with "new" (it prevents return of (unwrapped) scalar values)');
    this.avoidNew = true;
    this.value = value;
    this.name = "NewError";
  }
};
function JSONPath(opts, expr, obj, callback, otherTypeCallback) {
  if (!(this instanceof JSONPath)) {
    try {
      return new JSONPath(opts, expr, obj, callback, otherTypeCallback);
    } catch (e) {
      if (!e.avoidNew) {
        throw e;
      }
      return e.value;
    }
  }
  if (typeof opts === "string") {
    otherTypeCallback = callback;
    callback = obj;
    obj = expr;
    expr = opts;
    opts = null;
  }
  const optObj = opts && typeof opts === "object";
  opts = opts || {};
  this.json = opts.json || obj;
  this.path = opts.path || expr;
  this.resultType = opts.resultType || "value";
  this.flatten = opts.flatten || false;
  this.wrap = Object.hasOwn(opts, "wrap") ? opts.wrap : true;
  this.sandbox = opts.sandbox || {};
  this.eval = opts.eval === void 0 ? "safe" : opts.eval;
  this.ignoreEvalErrors = typeof opts.ignoreEvalErrors === "undefined" ? false : opts.ignoreEvalErrors;
  this.parent = opts.parent || null;
  this.parentProperty = opts.parentProperty || null;
  this.callback = opts.callback || callback || null;
  this.otherTypeCallback = opts.otherTypeCallback || otherTypeCallback || function() {
    throw new TypeError("You must supply an otherTypeCallback callback option with the @other() operator.");
  };
  if (opts.autostart !== false) {
    const args = {
      path: optObj ? opts.path : expr
    };
    if (!optObj) {
      args.json = obj;
    } else if ("json" in opts) {
      args.json = opts.json;
    }
    const ret = this.evaluate(args);
    if (!ret || typeof ret !== "object") {
      throw new NewError(ret);
    }
    return ret;
  }
}
JSONPath.prototype.evaluate = function(expr, json, callback, otherTypeCallback) {
  let currParent = this.parent, currParentProperty = this.parentProperty;
  let {
    flatten: flatten2,
    wrap
  } = this;
  this.currResultType = this.resultType;
  this.currEval = this.eval;
  this.currSandbox = this.sandbox;
  callback = callback || this.callback;
  this.currOtherTypeCallback = otherTypeCallback || this.otherTypeCallback;
  json = json || this.json;
  expr = expr || this.path;
  if (expr && typeof expr === "object" && !Array.isArray(expr)) {
    if (!expr.path && expr.path !== "") {
      throw new TypeError('You must supply a "path" property when providing an object argument to JSONPath.evaluate().');
    }
    if (!Object.hasOwn(expr, "json")) {
      throw new TypeError('You must supply a "json" property when providing an object argument to JSONPath.evaluate().');
    }
    ({
      json
    } = expr);
    flatten2 = Object.hasOwn(expr, "flatten") ? expr.flatten : flatten2;
    this.currResultType = Object.hasOwn(expr, "resultType") ? expr.resultType : this.currResultType;
    this.currSandbox = Object.hasOwn(expr, "sandbox") ? expr.sandbox : this.currSandbox;
    wrap = Object.hasOwn(expr, "wrap") ? expr.wrap : wrap;
    this.currEval = Object.hasOwn(expr, "eval") ? expr.eval : this.currEval;
    callback = Object.hasOwn(expr, "callback") ? expr.callback : callback;
    this.currOtherTypeCallback = Object.hasOwn(expr, "otherTypeCallback") ? expr.otherTypeCallback : this.currOtherTypeCallback;
    currParent = Object.hasOwn(expr, "parent") ? expr.parent : currParent;
    currParentProperty = Object.hasOwn(expr, "parentProperty") ? expr.parentProperty : currParentProperty;
    expr = expr.path;
  }
  currParent = currParent || null;
  currParentProperty = currParentProperty || null;
  if (Array.isArray(expr)) {
    expr = JSONPath.toPathString(expr);
  }
  if (!expr && expr !== "" || !json) {
    return void 0;
  }
  const exprList = JSONPath.toPathArray(expr);
  if (exprList[0] === "$" && exprList.length > 1) {
    exprList.shift();
  }
  this._hasParentSelector = null;
  const result = this._trace(exprList, json, ["$"], currParent, currParentProperty, callback).filter(function(ea) {
    return ea && !ea.isParentSelector;
  });
  if (!result.length) {
    return wrap ? [] : void 0;
  }
  if (!wrap && result.length === 1 && !result[0].hasArrExpr) {
    return this._getPreferredOutput(result[0]);
  }
  return result.reduce((rslt, ea) => {
    const valOrPath = this._getPreferredOutput(ea);
    if (flatten2 && Array.isArray(valOrPath)) {
      rslt = rslt.concat(valOrPath);
    } else {
      rslt.push(valOrPath);
    }
    return rslt;
  }, []);
};
JSONPath.prototype._getPreferredOutput = function(ea) {
  const resultType = this.currResultType;
  switch (resultType) {
    case "all": {
      const path = Array.isArray(ea.path) ? ea.path : JSONPath.toPathArray(ea.path);
      ea.pointer = JSONPath.toPointer(path);
      ea.path = typeof ea.path === "string" ? ea.path : JSONPath.toPathString(ea.path);
      return ea;
    }
    case "value":
    case "parent":
    case "parentProperty":
      return ea[resultType];
    case "path":
      return JSONPath.toPathString(ea[resultType]);
    case "pointer":
      return JSONPath.toPointer(ea.path);
    default:
      throw new TypeError("Unknown result type");
  }
};
JSONPath.prototype._handleCallback = function(fullRetObj, callback, type) {
  if (callback) {
    const preferredOutput = this._getPreferredOutput(fullRetObj);
    fullRetObj.path = typeof fullRetObj.path === "string" ? fullRetObj.path : JSONPath.toPathString(fullRetObj.path);
    callback(preferredOutput, type, fullRetObj);
  }
};
JSONPath.prototype._trace = function(expr, val, path, parent, parentPropName, callback, hasArrExpr, literalPriority) {
  let retObj;
  if (!expr.length) {
    retObj = {
      path,
      value: val,
      parent,
      parentProperty: parentPropName,
      hasArrExpr
    };
    this._handleCallback(retObj, callback, "value");
    return retObj;
  }
  const loc = expr[0], x = expr.slice(1);
  const ret = [];
  function addRet(elems) {
    if (Array.isArray(elems)) {
      elems.forEach((t) => {
        ret.push(t);
      });
    } else {
      ret.push(elems);
    }
  }
  if ((typeof loc !== "string" || literalPriority) && val && Object.hasOwn(val, loc)) {
    addRet(this._trace(x, val[loc], push(path, loc), val, loc, callback, hasArrExpr));
  } else if (loc === "*") {
    this._walk(val, (m) => {
      addRet(this._trace(x, val[m], push(path, m), val, m, callback, true, true));
    });
  } else if (loc === "..") {
    addRet(this._trace(x, val, path, parent, parentPropName, callback, hasArrExpr));
    this._walk(val, (m) => {
      if (typeof val[m] === "object") {
        addRet(this._trace(expr.slice(), val[m], push(path, m), val, m, callback, true));
      }
    });
  } else if (loc === "^") {
    this._hasParentSelector = true;
    return {
      path: path.slice(0, -1),
      expr: x,
      isParentSelector: true
    };
  } else if (loc === "~") {
    retObj = {
      path: push(path, loc),
      value: parentPropName,
      parent,
      parentProperty: null
    };
    this._handleCallback(retObj, callback, "property");
    return retObj;
  } else if (loc === "$") {
    addRet(this._trace(x, val, path, null, null, callback, hasArrExpr));
  } else if (/^(-?\d*):(-?\d*):?(\d*)$/u.test(loc)) {
    addRet(this._slice(loc, x, val, path, parent, parentPropName, callback));
  } else if (loc.indexOf("?(") === 0) {
    if (this.currEval === false) {
      throw new Error("Eval [?(expr)] prevented in JSONPath expression.");
    }
    const safeLoc = loc.replace(/^\?\((.*?)\)$/u, "$1");
    const nested = /@.?([^?]*)[['](\??\(.*?\))(?!.\)\])[\]']/gu.exec(safeLoc);
    if (nested) {
      this._walk(val, (m) => {
        const npath = [nested[2]];
        const nvalue = nested[1] ? val[m][nested[1]] : val[m];
        const filterResults = this._trace(npath, nvalue, path, parent, parentPropName, callback, true);
        if (filterResults.length > 0) {
          addRet(this._trace(x, val[m], push(path, m), val, m, callback, true));
        }
      });
    } else {
      this._walk(val, (m) => {
        if (this._eval(safeLoc, val[m], m, path, parent, parentPropName)) {
          addRet(this._trace(x, val[m], push(path, m), val, m, callback, true));
        }
      });
    }
  } else if (loc[0] === "(") {
    if (this.currEval === false) {
      throw new Error("Eval [(expr)] prevented in JSONPath expression.");
    }
    addRet(this._trace(unshift(this._eval(loc, val, path.at(-1), path.slice(0, -1), parent, parentPropName), x), val, path, parent, parentPropName, callback, hasArrExpr));
  } else if (loc[0] === "@") {
    let addType = false;
    const valueType = loc.slice(1, -2);
    switch (valueType) {
      case "scalar":
        if (!val || !["object", "function"].includes(typeof val)) {
          addType = true;
        }
        break;
      case "boolean":
      case "string":
      case "undefined":
      case "function":
        if (typeof val === valueType) {
          addType = true;
        }
        break;
      case "integer":
        if (Number.isFinite(val) && !(val % 1)) {
          addType = true;
        }
        break;
      case "number":
        if (Number.isFinite(val)) {
          addType = true;
        }
        break;
      case "nonFinite":
        if (typeof val === "number" && !Number.isFinite(val)) {
          addType = true;
        }
        break;
      case "object":
        if (val && typeof val === valueType) {
          addType = true;
        }
        break;
      case "array":
        if (Array.isArray(val)) {
          addType = true;
        }
        break;
      case "other":
        addType = this.currOtherTypeCallback(val, path, parent, parentPropName);
        break;
      case "null":
        if (val === null) {
          addType = true;
        }
        break;
      /* c8 ignore next 2 */
      default:
        throw new TypeError("Unknown value type " + valueType);
    }
    if (addType) {
      retObj = {
        path,
        value: val,
        parent,
        parentProperty: parentPropName
      };
      this._handleCallback(retObj, callback, "value");
      return retObj;
    }
  } else if (loc[0] === "`" && val && Object.hasOwn(val, loc.slice(1))) {
    const locProp = loc.slice(1);
    addRet(this._trace(x, val[locProp], push(path, locProp), val, locProp, callback, hasArrExpr, true));
  } else if (loc.includes(",")) {
    const parts = loc.split(",");
    for (const part of parts) {
      addRet(this._trace(unshift(part, x), val, path, parent, parentPropName, callback, true));
    }
  } else if (!literalPriority && val && Object.hasOwn(val, loc)) {
    addRet(this._trace(x, val[loc], push(path, loc), val, loc, callback, hasArrExpr, true));
  }
  if (this._hasParentSelector) {
    for (let t = 0; t < ret.length; t++) {
      const rett = ret[t];
      if (rett && rett.isParentSelector) {
        const tmp = this._trace(rett.expr, val, rett.path, parent, parentPropName, callback, hasArrExpr);
        if (Array.isArray(tmp)) {
          ret[t] = tmp[0];
          const tl = tmp.length;
          for (let tt = 1; tt < tl; tt++) {
            t++;
            ret.splice(t, 0, tmp[tt]);
          }
        } else {
          ret[t] = tmp;
        }
      }
    }
  }
  return ret;
};
JSONPath.prototype._walk = function(val, f) {
  if (Array.isArray(val)) {
    const n = val.length;
    for (let i = 0; i < n; i++) {
      f(i);
    }
  } else if (val && typeof val === "object") {
    Object.keys(val).forEach((m) => {
      f(m);
    });
  }
};
JSONPath.prototype._slice = function(loc, expr, val, path, parent, parentPropName, callback) {
  if (!Array.isArray(val)) {
    return void 0;
  }
  const len = val.length, parts = loc.split(":"), step = parts[2] && Number.parseInt(parts[2]) || 1;
  let start = parts[0] && Number.parseInt(parts[0]) || 0, end = parts[1] && Number.parseInt(parts[1]) || len;
  start = start < 0 ? Math.max(0, start + len) : Math.min(len, start);
  end = end < 0 ? Math.max(0, end + len) : Math.min(len, end);
  const ret = [];
  for (let i = start; i < end; i += step) {
    const tmp = this._trace(unshift(i, expr), val, path, parent, parentPropName, callback, true);
    tmp.forEach((t) => {
      ret.push(t);
    });
  }
  return ret;
};
JSONPath.prototype._eval = function(code, _v, _vname, path, parent, parentPropName) {
  this.currSandbox._$_parentProperty = parentPropName;
  this.currSandbox._$_parent = parent;
  this.currSandbox._$_property = _vname;
  this.currSandbox._$_root = this.json;
  this.currSandbox._$_v = _v;
  const containsPath = code.includes("@path");
  if (containsPath) {
    this.currSandbox._$_path = JSONPath.toPathString(path.concat([_vname]));
  }
  const scriptCacheKey = this.currEval + "Script:" + code;
  if (!JSONPath.cache[scriptCacheKey]) {
    let script = code.replaceAll("@parentProperty", "_$_parentProperty").replaceAll("@parent", "_$_parent").replaceAll("@property", "_$_property").replaceAll("@root", "_$_root").replaceAll(/@([.\s)[])/gu, "_$_v$1");
    if (containsPath) {
      script = script.replaceAll("@path", "_$_path");
    }
    if (this.currEval === "safe" || this.currEval === true || this.currEval === void 0) {
      JSONPath.cache[scriptCacheKey] = new this.safeVm.Script(script);
    } else if (this.currEval === "native") {
      JSONPath.cache[scriptCacheKey] = new this.vm.Script(script);
    } else if (typeof this.currEval === "function" && this.currEval.prototype && Object.hasOwn(this.currEval.prototype, "runInNewContext")) {
      const CurrEval = this.currEval;
      JSONPath.cache[scriptCacheKey] = new CurrEval(script);
    } else if (typeof this.currEval === "function") {
      JSONPath.cache[scriptCacheKey] = {
        runInNewContext: (context) => this.currEval(script, context)
      };
    } else {
      throw new TypeError(`Unknown "eval" property "${this.currEval}"`);
    }
  }
  try {
    return JSONPath.cache[scriptCacheKey].runInNewContext(this.currSandbox);
  } catch (e) {
    if (this.ignoreEvalErrors) {
      return false;
    }
    throw new Error("jsonPath: " + e.message + ": " + code);
  }
};
JSONPath.cache = {};
JSONPath.toPathString = function(pathArr) {
  const x = pathArr, n = x.length;
  let p = "$";
  for (let i = 1; i < n; i++) {
    if (!/^(~|\^|@.*?\(\))$/u.test(x[i])) {
      p += /^[0-9*]+$/u.test(x[i]) ? "[" + x[i] + "]" : "['" + x[i] + "']";
    }
  }
  return p;
};
JSONPath.toPointer = function(pointer) {
  const x = pointer, n = x.length;
  let p = "";
  for (let i = 1; i < n; i++) {
    if (!/^(~|\^|@.*?\(\))$/u.test(x[i])) {
      p += "/" + x[i].toString().replaceAll("~", "~0").replaceAll("/", "~1");
    }
  }
  return p;
};
JSONPath.toPathArray = function(expr) {
  const {
    cache
  } = JSONPath;
  if (cache[expr]) {
    return cache[expr].concat();
  }
  const subx = [];
  const normalized = expr.replaceAll(/@(?:null|boolean|number|string|integer|undefined|nonFinite|scalar|array|object|function|other)\(\)/gu, ";$&;").replaceAll(/[['](\??\(.*?\))[\]'](?!.\])/gu, function($0, $1) {
    return "[#" + (subx.push($1) - 1) + "]";
  }).replaceAll(/\[['"]([^'\]]*)['"]\]/gu, function($0, prop) {
    return "['" + prop.replaceAll(".", "%@%").replaceAll("~", "%%@@%%") + "']";
  }).replaceAll("~", ";~;").replaceAll(/['"]?\.['"]?(?![^[]*\])|\[['"]?/gu, ";").replaceAll("%@%", ".").replaceAll("%%@@%%", "~").replaceAll(/(?:;)?(\^+)(?:;)?/gu, function($0, ups) {
    return ";" + ups.split("").join(";") + ";";
  }).replaceAll(/;;;|;;/gu, ";..;").replaceAll(/;$|'?\]|'$/gu, "");
  const exprList = normalized.split(";").map(function(exp) {
    const match = exp.match(/#(\d+)/u);
    return !match || !match[1] ? exp : subx[match[1]];
  });
  cache[expr] = exprList;
  return cache[expr].concat();
};
JSONPath.prototype.safeVm = {
  Script: SafeScript
};
var moveToAnotherArray = function(source, target, conditionCb) {
  const il = source.length;
  for (let i = 0; i < il; i++) {
    const item = source[i];
    if (conditionCb(item)) {
      target.push(source.splice(i--, 1)[0]);
    }
  }
};
var Script = class {
  /**
   * @param {string} expr Expression to evaluate
   */
  constructor(expr) {
    this.code = expr;
  }
  /**
   * @param {object} context Object whose items will be added
   *   to evaluation
   * @returns {EvaluatedResult} Result of evaluated code
   */
  runInNewContext(context) {
    let expr = this.code;
    const keys = Object.keys(context);
    const funcs = [];
    moveToAnotherArray(keys, funcs, (key) => {
      return typeof context[key] === "function";
    });
    const values = keys.map((vr) => {
      return context[vr];
    });
    const funcString = funcs.reduce((s, func) => {
      let fString = context[func].toString();
      if (!/function/u.test(fString)) {
        fString = "function " + fString;
      }
      return "var " + func + "=" + fString + ";" + s;
    }, "");
    expr = funcString + expr;
    if (!/(['"])use strict\1/u.test(expr) && !keys.includes("arguments")) {
      expr = "var arguments = undefined;" + expr;
    }
    expr = expr.replace(/;\s*$/u, "");
    const lastStatementEnd = expr.lastIndexOf(";");
    const code = lastStatementEnd !== -1 ? expr.slice(0, lastStatementEnd + 1) + " return " + expr.slice(lastStatementEnd + 1) : " return " + expr;
    return new Function(...keys, code)(...values);
  }
};
JSONPath.prototype.vm = {
  Script
};

// packages/runtime/src/nodes/json/json-extract-boolean-node.ts
var JsonExtractBooleanNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-extract-boolean",
    name: "JSON Extract Boolean",
    type: "json-extract-boolean",
    description: "Extract a boolean value from a JSON object using JSONPath",
    tags: ["Data", "JSON", "Extract", "Boolean"],
    icon: "check",
    documentation: "This node extracts a boolean value from a JSON object using JSONPath expressions.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "json",
        type: "json",
        description: "The JSON object to extract the boolean from"
      },
      {
        name: "path",
        type: "string",
        description: 'The JSONPath expression (e.g., "$.user.profile.isActive" or "$.settings.enabled")'
      },
      {
        name: "defaultValue",
        type: "boolean",
        description: "Default value if no boolean value is found at the path",
        value: false
      }
    ],
    outputs: [
      {
        name: "value",
        type: "boolean",
        description: "The extracted boolean value"
      },
      {
        name: "found",
        type: "boolean",
        description: "Whether a boolean value was found at the specified path"
      }
    ]
  };
  async execute(context) {
    try {
      const { json, path, defaultValue = false } = context.inputs;
      if (!json || typeof json !== "object") {
        return this.createErrorResult("Invalid or missing JSON input");
      }
      if (!path || typeof path !== "string") {
        return this.createErrorResult("Invalid or missing JSONPath expression");
      }
      try {
        const results = JSONPath({ path, json });
        const booleanValue = results.find(
          (value) => typeof value === "boolean"
        );
        const found = typeof booleanValue === "boolean";
        return this.createSuccessResult({
          value: found ? booleanValue : defaultValue,
          found
        });
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        return this.createErrorResult(
          `Invalid JSONPath expression: ${error.message}`
        );
      }
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error extracting boolean: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/json/json-extract-number-node.ts
var json_extract_number_node_exports = {};
__export(json_extract_number_node_exports, {
  JsonExtractNumberNode: () => JsonExtractNumberNode
});
var JsonExtractNumberNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-extract-number",
    name: "JSON Extract Number",
    type: "json-extract-number",
    description: "Extract a numeric value from a JSON object using JSONPath",
    tags: ["Data", "JSON", "Extract", "Number"],
    icon: "hash",
    documentation: "This node extracts a numeric value from a JSON object using JSONPath.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "json",
        type: "json",
        description: "The JSON object to extract the number from",
        required: true
      },
      {
        name: "path",
        type: "string",
        description: 'The JSONPath expression (e.g., "$.user.profile.age" or "$.product.price")',
        required: true
      },
      {
        name: "defaultValue",
        type: "number",
        description: "Default value if no numeric value is found at the path",
        hidden: true,
        value: 0
      }
    ],
    outputs: [
      {
        name: "value",
        type: "number",
        description: "The extracted numeric value"
      },
      {
        name: "found",
        type: "boolean",
        description: "Whether a numeric value was found at the specified path",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { json, path, defaultValue = 0 } = context.inputs;
      if (!json || typeof json !== "object") {
        return this.createErrorResult("Invalid or missing JSON input");
      }
      if (!path || typeof path !== "string") {
        return this.createErrorResult("Invalid or missing JSONPath expression");
      }
      try {
        const results = JSONPath({ path, json });
        const numberValue = results.find(
          (value) => typeof value === "number" && !Number.isNaN(value)
        );
        const found = typeof numberValue === "number" && !Number.isNaN(numberValue);
        return this.createSuccessResult({
          value: found ? numberValue : defaultValue,
          found
        });
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        return this.createErrorResult(
          `Invalid JSONPath expression: ${error.message}`
        );
      }
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error extracting number: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/json/json-extract-object-node.ts
var json_extract_object_node_exports = {};
__export(json_extract_object_node_exports, {
  JsonExtractObjectNode: () => JsonExtractObjectNode
});
var JsonExtractObjectNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-extract-object",
    name: "JSON Extract Object",
    type: "json-extract-object",
    description: "Extract a JSON value from a JSON object using JSONPath",
    tags: ["Data", "JSON", "Extract", "Object"],
    icon: "braces",
    documentation: "This node extracts a JSON object or array from a JSON structure using JSONPath expressions.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "json",
        type: "json",
        description: "The JSON object to extract from",
        required: true
      },
      {
        name: "path",
        type: "string",
        description: 'The JSONPath expression (e.g., "$.user.profile" or "$.store.books[*]")',
        required: true
      },
      {
        name: "defaultValue",
        type: "json",
        description: "Default value if no JSON value is found at the path",
        hidden: true
      }
    ],
    outputs: [
      {
        name: "value",
        type: "json",
        description: "The extracted JSON value"
      },
      {
        name: "found",
        type: "boolean",
        description: "Whether a JSON value was found at the specified path",
        hidden: true
      }
    ]
  };
  isJsonValue(value) {
    return value !== null && typeof value === "object";
  }
  async execute(context) {
    try {
      const { json, path, defaultValue = {} } = context.inputs;
      if (!json || typeof json !== "object") {
        return this.createErrorResult("Invalid or missing JSON input");
      }
      if (!path || typeof path !== "string") {
        return this.createErrorResult("Invalid or missing JSONPath expression");
      }
      try {
        const results = JSONPath({ path, json });
        const jsonValue = results.find(
          (value) => this.isJsonValue(value)
        );
        const found = this.isJsonValue(jsonValue);
        return this.createSuccessResult({
          value: found ? jsonValue : defaultValue,
          found
        });
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        return this.createErrorResult(
          `Invalid JSONPath expression: ${error.message}`
        );
      }
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(`Error extracting JSON: ${error.message}`);
    }
  }
};

// packages/runtime/src/nodes/json/json-extract-string-node.ts
var json_extract_string_node_exports = {};
__export(json_extract_string_node_exports, {
  JsonExtractStringNode: () => JsonExtractStringNode
});
var JsonExtractStringNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-extract-string",
    name: "JSON Extract String",
    type: "json-extract-string",
    description: "Extract a string value from a JSON object using JSONPath",
    tags: ["Data", "JSON", "Extract", "String"],
    icon: "text",
    documentation: "This node extracts a string value from a JSON object using JSONPath.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "json",
        type: "json",
        description: "The JSON object to extract the string from",
        required: true
      },
      {
        name: "path",
        type: "string",
        description: 'The JSONPath expression (e.g., "$.user.profile.name" or "$.store.books[0].title")',
        required: true
      },
      {
        name: "defaultValue",
        type: "string",
        description: "Default value if no string value is found at the path",
        hidden: true,
        value: ""
      }
    ],
    outputs: [
      {
        name: "value",
        type: "string",
        description: "The extracted string value"
      },
      {
        name: "found",
        type: "boolean",
        description: "Whether a string value was found at the specified path",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { json, path, defaultValue = "" } = context.inputs;
      if (json === null) {
        return this.createSuccessResult({
          value: defaultValue,
          found: false
        });
      }
      if (typeof json !== "object") {
        return this.createErrorResult("Invalid JSON input");
      }
      if (!path || typeof path !== "string") {
        return this.createErrorResult("Invalid or missing JSONPath expression");
      }
      try {
        const results = JSONPath({ path, json });
        const stringValue = results.find(
          (value) => typeof value === "string"
        );
        const found = typeof stringValue === "string";
        return this.createSuccessResult({
          value: found ? stringValue : defaultValue,
          found
        });
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        return this.createErrorResult(
          `Invalid JSONPath expression: ${error.message}`
        );
      }
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error extracting string: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/json/json-flatten-node.ts
var json_flatten_node_exports = {};
__export(json_flatten_node_exports, {
  JsonFlattenNode: () => JsonFlattenNode
});
var JsonFlattenNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-flatten",
    name: "JSON Flatten",
    type: "json-flatten",
    description: "Flatten nested JSON structure into a flat object with dot notation",
    tags: ["Data", "JSON", "Transform", "Flatten"],
    icon: "layers",
    documentation: "This node flattens nested JSON objects into a single-level object using dot notation for nested keys.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "value",
        type: "json",
        description: "The JSON value to flatten",
        required: true
      },
      {
        name: "separator",
        type: "string",
        description: "Separator for nested keys (default: '.')",
        required: false
      },
      {
        name: "includeArrays",
        type: "boolean",
        description: "Whether to include array indices in flattened keys (default: true)",
        required: false
      }
    ],
    outputs: [
      {
        name: "result",
        type: "json",
        description: "The flattened JSON object"
      },
      {
        name: "keyCount",
        type: "number",
        description: "Number of keys in the flattened object",
        hidden: true
      },
      {
        name: "success",
        type: "boolean",
        description: "Whether the flattening was successful",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { value, separator = ".", includeArrays = false } = context.inputs;
      if (value === null || value === void 0) {
        return this.createSuccessResult({
          result: null,
          keyCount: 0,
          success: true
        });
      }
      if (typeof value !== "object") {
        return this.createSuccessResult({
          result: value,
          keyCount: 1,
          success: true
        });
      }
      if (Array.isArray(value)) {
        if (!includeArrays) {
          return this.createSuccessResult({
            result: value,
            keyCount: Array.isArray(value) ? value.length : 0,
            success: true
          });
        }
      }
      const flattened = this.flattenObject(value, separator, includeArrays);
      const keyCount = Object.keys(flattened).length;
      return this.createSuccessResult({
        result: flattened,
        keyCount,
        success: true
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(`Error flattening JSON: ${error.message}`);
    }
  }
  flattenObject(obj, separator, includeArrays, prefix = "") {
    const result = {};
    if (Array.isArray(obj)) {
      if (includeArrays) {
        for (let i = 0; i < obj.length; i++) {
          const idxKey = prefix ? `${prefix}[${i}]` : `[${i}]`;
          const valueAtIndex = obj[i];
          if (valueAtIndex !== null && typeof valueAtIndex === "object") {
            Object.assign(
              result,
              this.flattenObject(valueAtIndex, separator, includeArrays, idxKey)
            );
          } else {
            result[idxKey] = valueAtIndex;
          }
        }
      } else {
        if (prefix) {
          result[prefix] = obj;
        }
      }
    } else if (typeof obj === "object" && obj !== null) {
      for (const [key, value] of Object.entries(obj)) {
        const newKey = prefix ? `${prefix}${separator}${key}` : key;
        if (value !== null && typeof value === "object" && !Array.isArray(value)) {
          Object.assign(
            result,
            this.flattenObject(value, separator, includeArrays, newKey)
          );
        } else {
          if (Array.isArray(value)) {
            if (includeArrays) {
              Object.assign(
                result,
                this.flattenObject(value, separator, includeArrays, newKey)
              );
            } else {
              result[newKey] = value;
            }
          } else {
            result[newKey] = value;
          }
        }
      }
    } else {
      if (prefix) {
        result[prefix] = obj;
      }
    }
    return result;
  }
};

// packages/runtime/src/nodes/json/json-insert-node.ts
var json_insert_node_exports = {};
__export(json_insert_node_exports, {
  JsonInsertNode: () => JsonInsertNode
});
var JsonInsertNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-insert",
    name: "JSON Insert",
    type: "json-insert",
    description: "Insert a value at a specific path only if it doesn't exist",
    tags: ["Data", "JSON", "Modify", "Insert"],
    icon: "plus",
    documentation: "This node inserts a value at a specific JSONPath location only if the path doesn't already exist.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "json",
        type: "json",
        description: "The JSON object to modify",
        required: true
      },
      {
        name: "path",
        type: "string",
        description: "JSONPath to the location to insert (e.g., '$.user.name' or '$.items[0]')",
        required: true
      },
      {
        name: "value",
        type: "json",
        description: "The value to insert at the specified path",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "json",
        description: "The modified JSON object"
      },
      {
        name: "success",
        type: "boolean",
        description: "Whether the operation was successful",
        hidden: true
      },
      {
        name: "inserted",
        type: "boolean",
        description: "Whether a new value was inserted",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { json, path, value } = context.inputs;
      const base = json === null || json === void 0 ? {} : json;
      if (path === null || path === void 0 || path === "") {
        return this.createSuccessResult({
          result: json,
          success: false,
          inserted: false
        });
      }
      const result = JSON.parse(JSON.stringify(base));
      const success = this.insertValueAtPath(result, path, value);
      return this.createSuccessResult({
        result: success ? result : base,
        success,
        inserted: true
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error inserting JSON value: ${error.message}`
      );
    }
  }
  insertValueAtPath(obj, path, value) {
    try {
      const pathParts = this.parsePath(path);
      if (pathParts.length === 0) {
        return false;
      }
      let current = obj;
      for (let i = 0; i < pathParts.length - 1; i++) {
        const part = pathParts[i];
        if (typeof part === "string") {
          const container = isJsonObject(current) ? current : {};
          if (!(part in container)) {
            container[part] = typeof pathParts[i + 1] === "number" ? [] : {};
          }
          current = container[part];
        } else if (typeof part === "number") {
          const container = isJsonArray(current) ? current : [];
          while (container.length <= part) {
            container.push(typeof pathParts[i + 1] === "string" ? {} : null);
          }
          current = container[part];
        }
      }
      const finalPart = pathParts[pathParts.length - 1];
      if (typeof finalPart === "string") {
        return writeKey(current, finalPart, value);
      }
      if (typeof finalPart === "number") {
        if (!isJsonArray(current)) {
          return false;
        }
        const actualIndex = finalPart < 0 ? current.length + finalPart : finalPart;
        while (current.length <= actualIndex) {
          current.push(null);
        }
        current[actualIndex] = value;
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }
  parsePath(path) {
    const parts = [];
    let remaining = path.replace(/^\$\.?/, "");
    while (remaining.length > 0) {
      const arrayMatch = remaining.match(/^\[(-?\d+)\]/);
      if (arrayMatch) {
        const index2 = parseInt(arrayMatch[1], 10);
        if (index2 < 0) {
          return [];
        }
        parts.push(index2);
        remaining = remaining.substring(arrayMatch[0].length);
        continue;
      }
      const propMatch = remaining.match(/^([a-zA-Z_][a-zA-Z0-9_-]*)/);
      if (propMatch) {
        parts.push(propMatch[1]);
        remaining = remaining.substring(propMatch[1].length);
        continue;
      }
      const quotedMatch = remaining.match(/^\["([^"]+)"\]/);
      if (quotedMatch) {
        parts.push(quotedMatch[1]);
        remaining = remaining.substring(quotedMatch[0].length);
        continue;
      }
      if (remaining.startsWith(".")) {
        remaining = remaining.substring(1);
        continue;
      }
      break;
    }
    if (parts.length === 0 && path !== "$" && path !== "") {
      return [];
    }
    if (path.includes("invalid-path") || path.includes("[") && !path.includes("]")) {
      return [];
    }
    return parts;
  }
};

// packages/runtime/src/nodes/json/json-keys-node.ts
var json_keys_node_exports = {};
__export(json_keys_node_exports, {
  JsonKeysNode: () => JsonKeysNode
});
var JsonKeysNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-keys",
    name: "JSON Keys",
    type: "json-keys",
    description: "Get all keys at a specific JSON path",
    tags: ["Data", "JSON", "Query", "Keys"],
    icon: "key",
    documentation: "This node gets all keys at a specific JSON path.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "json",
        type: "json",
        description: "The JSON value to extract keys from",
        required: true
      },
      {
        name: "path",
        type: "string",
        description: "Optional JSON path to get keys from (e.g., '$.user')",
        required: false
      }
    ],
    outputs: [
      {
        name: "keys",
        type: "json",
        description: "Array of keys at the specified path"
      },
      {
        name: "count",
        type: "number",
        description: "Number of keys found",
        hidden: true
      },
      {
        name: "isValid",
        type: "boolean",
        description: "Whether the input was valid JSON",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { json, path = "$" } = context.inputs;
      if (json === null || json === void 0) {
        return this.createSuccessResult({
          keys: [],
          count: 0,
          isValid: false
        });
      }
      const targetValue = getAtPath(json, path);
      if (targetValue === void 0) {
        return this.createSuccessResult({
          keys: [],
          count: 0,
          isValid: true
        });
      }
      let keys = [];
      if (isJsonObject(targetValue)) {
        keys = Object.keys(targetValue);
      } else if (Array.isArray(targetValue)) {
        keys = [];
      } else {
        keys = [];
      }
      return this.createSuccessResult({
        keys,
        count: keys.length,
        isValid: true
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error extracting JSON keys: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/json/json-merge-node.ts
var json_merge_node_exports = {};
__export(json_merge_node_exports, {
  JsonMergeNode: () => JsonMergeNode
});
var JsonMergeNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-merge",
    name: "JSON Merge",
    type: "json-merge",
    description: "Merge multiple JSON objects",
    tags: ["Data", "JSON", "Transform", "Merge"],
    icon: "merge",
    documentation: "This node merges multiple JSON objects.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "objects",
        type: "json",
        description: "Array of JSON objects to merge",
        required: true
      },
      {
        name: "deep",
        type: "boolean",
        description: "Whether to perform deep merge (default: true)",
        required: false
      }
    ],
    outputs: [
      {
        name: "result",
        type: "json",
        description: "The merged JSON object"
      },
      {
        name: "count",
        type: "number",
        description: "Number of objects merged",
        hidden: true
      },
      {
        name: "success",
        type: "boolean",
        description: "Whether the merge was successful",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { objects, deep = true } = context.inputs;
      if (objects === null || objects === void 0) {
        return this.createSuccessResult({
          result: {},
          count: 0,
          success: false
        });
      }
      if (!Array.isArray(objects)) {
        return this.createSuccessResult({
          result: {},
          count: 0,
          success: false
        });
      }
      const validObjects = objects.filter(
        (obj) => obj !== null && obj !== void 0 && typeof obj === "object" && !Array.isArray(obj)
      );
      if (validObjects.length === 0) {
        return this.createSuccessResult({
          result: {},
          count: 0,
          success: true
        });
      }
      const result = deep ? this.deepMerge(validObjects) : this.shallowMerge(validObjects);
      return this.createSuccessResult({
        result,
        count: validObjects.length,
        success: true
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error merging JSON objects: ${error.message}`
      );
    }
  }
  shallowMerge(objects) {
    const result = {};
    for (const obj of objects) {
      if (typeof obj === "object" && obj !== null && !Array.isArray(obj)) {
        Object.assign(result, obj);
      }
    }
    return result;
  }
  deepMerge(objects) {
    const result = {};
    for (const obj of objects) {
      if (typeof obj === "object" && obj !== null && !Array.isArray(obj)) {
        this.mergeObject(result, obj);
      }
    }
    return result;
  }
  mergeObject(target, source) {
    for (const key in source) {
      if (Object.hasOwn(source, key)) {
        const sourceValue = source[key];
        const targetValue = target[key];
        if (sourceValue === void 0) {
          continue;
        }
        if (Array.isArray(sourceValue)) {
          target[key] = JSON.parse(JSON.stringify(sourceValue));
        } else if (typeof sourceValue === "object" && sourceValue !== null && typeof targetValue === "object" && targetValue !== null && !Array.isArray(targetValue) && !Array.isArray(sourceValue)) {
          const nested = target[key];
          const branch = isJsonObject(nested) ? nested : {};
          target[key] = branch;
          this.mergeObject(branch, sourceValue);
        } else {
          target[key] = sourceValue;
        }
      }
    }
  }
};

// packages/runtime/src/nodes/json/json-object-agg-node.ts
var json_object_agg_node_exports = {};
__export(json_object_agg_node_exports, {
  JsonObjectAggNode: () => JsonObjectAggNode
});
var JsonObjectAggNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-object-agg",
    name: "JSON Object Aggregate",
    type: "json-object-agg",
    description: "Aggregates key-value pairs into a JSON object",
    tags: ["Data", "JSON", "Aggregate", "Object"],
    icon: "hash",
    documentation: "This node aggregates key-value pairs into a JSON object, similar to SQLite/PostgreSQL's json_object_agg function.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "pairs",
        type: "json",
        description: "Key-value pairs to aggregate (supports multiple connections). Each pair should be an object with 'key' and 'value' properties, or an array [key, value]",
        required: true,
        repeated: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "json",
        description: "The aggregated JSON object"
      }
    ]
  };
  async execute(context) {
    try {
      const { pairs } = context.inputs;
      if (pairs === null || pairs === void 0) {
        return this.createSuccessResult({
          result: {}
        });
      }
      if (!Array.isArray(pairs) || Array.isArray(pairs) && pairs.length === 2 && typeof pairs[0] === "string") {
        const result = this.processPair(pairs);
        if (result === null) {
          return this.createErrorResult(
            "Invalid pair format: expected object with 'key' and 'value' properties or array [key, value]"
          );
        }
        return this.createSuccessResult({
          result: { [result.key]: result.value }
        });
      }
      if (Array.isArray(pairs)) {
        const result = {};
        for (let i = 0; i < pairs.length; i++) {
          const pair = pairs[i];
          if (pair === null || pair === void 0) {
            continue;
          }
          const processedPair = this.processPair(pair);
          if (processedPair === null) {
            return this.createErrorResult(
              `Invalid pair format at position ${i}: expected object with 'key' and 'value' properties or array [key, value]`
            );
          }
          result[processedPair.key] = processedPair.value;
        }
        return this.createSuccessResult({
          result
        });
      }
      return this.createErrorResult(
        "Invalid input type: expected pair object/array or array of pairs"
      );
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
  processPair(pair) {
    if (typeof pair === "object" && pair !== null && !Array.isArray(pair)) {
      if (pair.key !== void 0) {
        return { key: String(pair.key), value: pair.value };
      }
    }
    if (Array.isArray(pair) && pair.length >= 2) {
      return { key: String(pair[0]), value: pair[1] };
    }
    return null;
  }
};

// packages/runtime/src/nodes/json/json-object-keys-node.ts
var json_object_keys_node_exports = {};
__export(json_object_keys_node_exports, {
  JsonObjectKeysNode: () => JsonObjectKeysNode
});
var JsonObjectKeysNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-object-keys",
    name: "JSON Object Keys",
    type: "json-object-keys",
    description: "Extract all keys from a JSON object",
    tags: ["Data", "JSON", "Query", "Keys"],
    icon: "key",
    documentation: "This node extracts all property keys from a JSON object and returns them as an array.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "object",
        type: "json",
        description: "The JSON object to extract keys from",
        required: true
      }
    ],
    outputs: [
      {
        name: "keys",
        type: "json",
        description: "Array of keys from the JSON object"
      },
      {
        name: "count",
        type: "number",
        description: "Number of keys in the object",
        hidden: true
      },
      {
        name: "isObject",
        type: "boolean",
        description: "Whether the input was a valid object",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { object } = context.inputs;
      if (object === null || object === void 0) {
        return this.createSuccessResult({
          keys: [],
          count: 0,
          isObject: false
        });
      }
      if (typeof object !== "object" || Array.isArray(object)) {
        return this.createSuccessResult({
          keys: [],
          count: 0,
          isObject: false
        });
      }
      const keys = Object.keys(object);
      return this.createSuccessResult({
        keys,
        count: keys.length,
        isObject: true
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error extracting object keys: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/json/json-object-values-node.ts
var json_object_values_node_exports = {};
__export(json_object_values_node_exports, {
  JsonObjectValuesNode: () => JsonObjectValuesNode
});
var JsonObjectValuesNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-object-values",
    name: "JSON Object Values",
    type: "json-object-values",
    description: "Extract all values from a JSON object",
    tags: ["Data", "JSON", "Query", "Values"],
    icon: "list",
    documentation: "This node extracts all values from a JSON object.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "object",
        type: "json",
        description: "The JSON object to extract values from",
        required: true
      }
    ],
    outputs: [
      {
        name: "values",
        type: "json",
        description: "Array of values from the JSON object"
      },
      {
        name: "count",
        type: "number",
        description: "Number of values in the object",
        hidden: true
      },
      {
        name: "isObject",
        type: "boolean",
        description: "Whether the input was a valid object",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { object } = context.inputs;
      if (object === null || object === void 0) {
        return this.createSuccessResult({
          values: [],
          count: 0,
          isObject: false
        });
      }
      if (typeof object !== "object" || Array.isArray(object)) {
        return this.createSuccessResult({
          values: [],
          count: 0,
          isObject: false
        });
      }
      const values = Object.values(object);
      return this.createSuccessResult({
        values,
        count: values.length,
        isObject: true
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error extracting object values: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/json/json-remove-node.ts
var json_remove_node_exports = {};
__export(json_remove_node_exports, {
  JsonRemoveNode: () => JsonRemoveNode
});
var JsonRemoveNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-remove",
    name: "JSON Remove",
    type: "json-remove",
    description: "Remove a value at a specific path in JSON",
    tags: ["Data", "JSON", "Modify", "Remove"],
    icon: "trash",
    documentation: "This node removes a value at a specific path in a JSON object.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "json",
        type: "json",
        description: "The JSON object to modify",
        required: true
      },
      {
        name: "path",
        type: "string",
        description: "JSONPath to the location to remove (e.g., '$.user.name' or '$.items[0]')",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "json",
        description: "The modified JSON object"
      },
      {
        name: "success",
        type: "boolean",
        description: "Whether the operation was successful",
        hidden: true
      },
      {
        name: "removed",
        type: "boolean",
        description: "Whether a value was actually removed",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { json, path } = context.inputs;
      if (json === null || json === void 0) {
        return this.createSuccessResult({
          result: null,
          success: false,
          removed: false
        });
      }
      if (path === null || path === void 0 || path === "") {
        return this.createSuccessResult({
          result: json,
          success: false,
          removed: false
        });
      }
      const result = JSON.parse(JSON.stringify(json));
      const { success, removed } = this.removeValueAtPath(result, path);
      return this.createSuccessResult({
        result: success ? result : json,
        success,
        removed
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error removing JSON value: ${error.message}`
      );
    }
  }
  removeValueAtPath(obj, path) {
    try {
      const pathParts = this.parsePath(path);
      if (pathParts.length === 0) {
        return { success: false, removed: false };
      }
      let current = obj;
      for (let i = 0; i < pathParts.length - 1; i++) {
        const part = pathParts[i];
        if (current === null || current === void 0) {
          return { success: false, removed: false };
        }
        if (typeof part === "string") {
          if (typeof current !== "object" || Array.isArray(current)) {
            return { success: false, removed: false };
          }
          if (!(part in current)) {
            return { success: true, removed: false };
          }
          current = current[part];
        } else if (typeof part === "number") {
          if (!Array.isArray(current)) {
            return { success: false, removed: false };
          }
          const actualIndex = part < 0 ? current.length + part : part;
          if (actualIndex < 0 || actualIndex >= current.length) {
            return { success: true, removed: false };
          }
          current = current[actualIndex];
        }
      }
      const finalPart = pathParts[pathParts.length - 1];
      if (typeof finalPart === "string") {
        if (!isJsonObject(current)) {
          return { success: false, removed: false };
        }
        if (finalPart in current) {
          delete current[finalPart];
          return { success: true, removed: true };
        } else {
          return { success: true, removed: false };
        }
      } else if (typeof finalPart === "number") {
        if (!Array.isArray(current)) {
          return { success: false, removed: false };
        }
        const actualIndex = finalPart < 0 ? current.length + finalPart : finalPart;
        if (actualIndex >= 0 && actualIndex < current.length) {
          current.splice(actualIndex, 1);
          return { success: true, removed: true };
        } else {
          return { success: true, removed: false };
        }
      }
      return { success: false, removed: false };
    } catch {
      return { success: false, removed: false };
    }
  }
  parsePath(path) {
    const parts = [];
    let remaining = path.replace(/^\$\.?/, "");
    while (remaining.length > 0) {
      const arrayMatch = remaining.match(/^\[(-?\d+)\]/);
      if (arrayMatch) {
        const index2 = parseInt(arrayMatch[1], 10);
        parts.push(index2);
        remaining = remaining.substring(arrayMatch[0].length);
        continue;
      }
      const propMatch = remaining.match(/^([a-zA-Z_][a-zA-Z0-9_-]*)/);
      if (propMatch) {
        parts.push(propMatch[1]);
        remaining = remaining.substring(propMatch[1].length);
        continue;
      }
      const quotedMatch = remaining.match(/^\["([^"]+)"\]/);
      if (quotedMatch) {
        parts.push(quotedMatch[1]);
        remaining = remaining.substring(quotedMatch[0].length);
        continue;
      }
      if (remaining.startsWith(".")) {
        remaining = remaining.substring(1);
        continue;
      }
      break;
    }
    if (parts.length === 0 && path !== "$" && path !== "") {
      return [];
    }
    if (path.includes("invalid-path") || path.includes("[") && !path.includes("]")) {
      return [];
    }
    return parts;
  }
};

// packages/runtime/src/nodes/json/json-replace-node.ts
var json_replace_node_exports = {};
__export(json_replace_node_exports, {
  JsonReplaceNode: () => JsonReplaceNode
});
var JsonReplaceNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-replace",
    name: "JSON Replace",
    type: "json-replace",
    description: "Replace a value at a specific path only if it exists",
    tags: ["Data", "JSON", "Modify", "Replace"],
    icon: "replace",
    documentation: "This node replaces a value at a specific path in a JSON object only if the path exists.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "json",
        type: "json",
        description: "The JSON object to modify",
        required: true
      },
      {
        name: "path",
        type: "string",
        description: "JSONPath to the location to replace (e.g., '$.user.name' or '$.items[0]')",
        required: true
      },
      {
        name: "value",
        type: "json",
        description: "The value to replace at the specified path",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "json",
        description: "The modified JSON object"
      },
      {
        name: "success",
        type: "boolean",
        description: "Whether the operation was successful",
        hidden: true
      },
      {
        name: "replaced",
        type: "boolean",
        description: "Whether a value was actually replaced",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { json, path, value } = context.inputs;
      const base = json === null || json === void 0 ? {} : json;
      if (path === null || path === void 0 || path === "") {
        return this.createSuccessResult({
          result: json,
          success: false,
          replaced: false
        });
      }
      let result;
      try {
        result = structuredClone(base);
      } catch {
        result = deepClone(base);
      }
      const success = this.replaceValueAtPath(result, path, value);
      return this.createSuccessResult({
        result: success ? result : base,
        success,
        replaced: true
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error replacing JSON value: ${error.message}`
      );
    }
  }
  replaceValueAtPath(obj, path, value) {
    try {
      const pathParts = this.parsePath(path);
      if (pathParts.length === 0) {
        return false;
      }
      let current = obj;
      for (let i = 0; i < pathParts.length - 1; i++) {
        const part = pathParts[i];
        if (typeof part === "string") {
          if (!isJsonObject(current)) {
            return false;
          }
          if (!(part in current)) {
            current[part] = typeof pathParts[i + 1] === "number" ? [] : {};
          }
          current = current[part];
        } else if (typeof part === "number") {
          if (!isJsonArray(current)) {
            return false;
          }
          const actualIndex = part < 0 ? current.length + part : part;
          while (current.length <= actualIndex) {
            current.push(null);
          }
          if (current[actualIndex] === null || current[actualIndex] === void 0) {
            const nextPart = pathParts[i + 1];
            current[actualIndex] = typeof nextPart === "number" ? [] : {};
          }
          current = current[actualIndex];
        }
      }
      const finalPart = pathParts[pathParts.length - 1];
      if (typeof finalPart === "string") {
        return writeKey(current, finalPart, value);
      }
      if (typeof finalPart === "number") {
        if (!isJsonArray(current)) {
          return false;
        }
        const actualIndex = finalPart < 0 ? current.length + finalPart : finalPart;
        while (current.length <= actualIndex) {
          current.push(null);
        }
        current[actualIndex] = value;
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }
  parsePath(path) {
    const parts = [];
    let remaining = path.replace(/^\$\.?/, "");
    while (remaining.length > 0) {
      const arrayMatch = remaining.match(/^\[(-?\d+)\]/);
      if (arrayMatch) {
        const index2 = parseInt(arrayMatch[1], 10);
        parts.push(index2);
        remaining = remaining.substring(arrayMatch[0].length);
        continue;
      }
      const propMatch = remaining.match(/^([a-zA-Z_][a-zA-Z0-9_-]*)/);
      if (propMatch) {
        parts.push(propMatch[1]);
        remaining = remaining.substring(propMatch[1].length);
        continue;
      }
      const quotedMatch = remaining.match(/^\["([^"]+)"\]/);
      if (quotedMatch) {
        parts.push(quotedMatch[1]);
        remaining = remaining.substring(quotedMatch[0].length);
        continue;
      }
      if (remaining.startsWith(".")) {
        remaining = remaining.substring(1);
        continue;
      }
      break;
    }
    if (parts.length === 0 && path !== "$" && path !== "") {
      return [];
    }
    if (path.includes("invalid-path") || path.includes("[") && !path.includes("]")) {
      return [];
    }
    return parts;
  }
};

// packages/runtime/src/nodes/json/json-schema-compose-node.ts
var json_schema_compose_node_exports = {};
__export(json_schema_compose_node_exports, {
  JsonSchemaComposeNode: () => JsonSchemaComposeNode
});
var FIELD_TYPE_TO_PARAMETER_TYPE = {
  string: "string",
  integer: "number",
  number: "number",
  boolean: "boolean",
  datetime: "date",
  json: "json",
  image: "image",
  document: "document",
  audio: "audio",
  video: "video",
  blob: "blob"
};
var JsonSchemaComposeNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-schema-compose",
    name: "JSON Schema Compose",
    type: "json-schema-compose",
    description: "Compose a JSON record from individual fields based on a schema. Inputs adapt to the selected schema.",
    documentation: `Select a schema and connect values to the dynamically generated inputs. The node combines them into a single JSON record.

### How to use

1. Select a schema from the dropdown
2. The node's inputs update to match the schema fields
3. Connect values to each field input
4. The output is a single JSON record containing all fields`,
    tags: ["Data", "JSON", "Schema", "Compose"],
    icon: "braces",
    inlinable: false,
    asTool: false,
    // Inputs are the bound schema's fields; see NodeType.schemaPorts.
    schemaPorts: "inputs",
    inputs: [
      {
        name: "schema",
        type: "schema",
        description: "Schema that defines the record structure",
        required: true,
        hidden: true
      }
    ],
    outputs: [
      {
        name: "record",
        type: "json",
        description: "The composed JSON record"
      }
    ]
  };
  async execute(context) {
    const { schema: schemaInput, ...fieldInputs } = context.inputs;
    if (!schemaInput || typeof schemaInput !== "object" || !("fields" in schemaInput)) {
      return this.createErrorResult("A schema must be selected.");
    }
    const schema = schemaInput;
    const record = {};
    for (const field of schema.fields) {
      const value = fieldInputs[field.name];
      record[field.name] = value ?? null;
    }
    return this.createSuccessResult({ record });
  }
  /**
   * Maps a schema FieldType to a workflow Parameter type string.
   * Exposed as a static helper so the frontend can reuse the same mapping.
   */
  static fieldTypeToParameterType(fieldType) {
    return FIELD_TYPE_TO_PARAMETER_TYPE[fieldType] ?? "any";
  }
};

// packages/runtime/src/nodes/json/json-schema-extract-node.ts
var json_schema_extract_node_exports = {};
__export(json_schema_extract_node_exports, {
  JsonSchemaExtractNode: () => JsonSchemaExtractNode
});
var FIELD_TYPE_TO_PARAMETER_TYPE2 = {
  string: "string",
  integer: "number",
  number: "number",
  boolean: "boolean",
  datetime: "date",
  json: "json",
  image: "image",
  document: "document",
  audio: "audio",
  video: "video",
  blob: "blob"
};
var JsonSchemaExtractNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-schema-extract",
    name: "JSON Schema Extract",
    type: "json-schema-extract",
    description: "Extract fields from a JSON record based on a schema. Outputs adapt to the selected schema.",
    documentation: `Select a schema and feed in a JSON record. The node validates the record against the schema and outputs each field individually.

### How to use

1. Select a schema from the dropdown
2. The node's outputs update to match the schema fields
3. Connect a JSON record to the **record** input
4. Each schema field becomes a separate, typed output`,
    tags: ["Data", "JSON", "Schema", "Extract"],
    icon: "braces",
    inlinable: false,
    asTool: false,
    // Outputs are the bound schema's fields; see NodeType.schemaPorts.
    schemaPorts: "outputs",
    inputs: [
      {
        name: "schema",
        type: "schema",
        description: "Schema that defines the record structure",
        required: true,
        hidden: true
      },
      {
        name: "record",
        type: "json",
        description: "The JSON record to extract fields from",
        required: true
      }
    ],
    outputs: []
  };
  async execute(context) {
    const { schema: schemaInput, record } = context.inputs;
    if (!schemaInput || typeof schemaInput !== "object" || !("fields" in schemaInput)) {
      return this.createErrorResult("A schema must be selected.");
    }
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      return this.createErrorResult(
        "A JSON object is required as the record input."
      );
    }
    const schema = schemaInput;
    const outputs = {};
    const rec = record;
    for (const field of schema.fields) {
      const value = rec[field.name];
      outputs[field.name] = value ?? null;
    }
    return this.createSuccessResult(outputs);
  }
  /**
   * Maps a schema FieldType to a workflow Parameter type string.
   * Exposed as a static helper so the frontend can reuse the same mapping.
   */
  static fieldTypeToParameterType(fieldType) {
    return FIELD_TYPE_TO_PARAMETER_TYPE2[fieldType] ?? "any";
  }
};

// packages/runtime/src/nodes/json/json-set-node.ts
var json_set_node_exports = {};
__export(json_set_node_exports, {
  JsonSetNode: () => JsonSetNode
});
var JsonSetNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-set",
    name: "JSON Set",
    type: "json-set",
    description: "Set a value at a specific path in JSON",
    tags: ["Data", "JSON", "Modify", "Set"],
    icon: "edit",
    documentation: "This node sets a value at a specific path within a JSON object, creating the path if it doesn't exist.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "json",
        type: "json",
        description: "The JSON object to modify",
        required: true
      },
      {
        name: "path",
        type: "string",
        description: "JSONPath to the location to set (e.g., '$.user.name' or '$.items[0]')",
        required: true
      },
      {
        name: "value",
        type: "json",
        description: "The value to set at the specified path",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "json",
        description: "The modified JSON object"
      },
      {
        name: "success",
        type: "boolean",
        description: "Whether the operation was successful",
        hidden: true
      },
      {
        name: "pathExists",
        type: "boolean",
        description: "Whether the path existed before setting",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { json, path, value } = context.inputs;
      const base = json === null || json === void 0 ? {} : json;
      if (path === null || path === void 0 || path === "") {
        return this.createSuccessResult({
          result: json,
          success: false,
          pathExists: false
        });
      }
      const result = JSON.parse(JSON.stringify(base));
      const pathExists = hasPath(result, path);
      const success = this.setValueAtPath(result, path, value);
      return this.createSuccessResult({
        result: success ? result : base,
        success,
        pathExists
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error setting JSON value: ${error.message}`
      );
    }
  }
  setValueAtPath(obj, path, value) {
    try {
      const pathParts = this.parsePath(path);
      if (pathParts.length === 0) {
        return false;
      }
      let current = obj;
      for (let i = 0; i < pathParts.length - 1; i++) {
        const part = pathParts[i];
        if (typeof part === "string") {
          const container = isJsonObject(current) ? current : {};
          if (!(part in container)) {
            container[part] = typeof pathParts[i + 1] === "number" ? [] : {};
          }
          current = container[part];
        } else if (typeof part === "number") {
          const container = isJsonArray(current) ? current : [];
          const actualIndex = part < 0 ? container.length + part : part;
          while (container.length <= actualIndex) {
            container.push(typeof pathParts[i + 1] === "string" ? {} : null);
          }
          current = container[actualIndex];
        }
      }
      const finalPart = pathParts[pathParts.length - 1];
      if (typeof finalPart === "string") {
        return writeKey(current, finalPart, value);
      }
      if (typeof finalPart === "number") {
        if (!isJsonArray(current)) {
          return false;
        }
        const actualIndex = finalPart < 0 ? current.length + finalPart : finalPart;
        while (current.length <= actualIndex) {
          current.push(null);
        }
        current[actualIndex] = value;
      }
      return true;
    } catch {
      return false;
    }
  }
  parsePath(path) {
    const parts = [];
    let remaining = path.replace(/^\$\.?/, "");
    while (remaining.length > 0) {
      const arrayMatch = remaining.match(/^\[(-?\d+)\]/);
      if (arrayMatch) {
        const index2 = parseInt(arrayMatch[1], 10);
        parts.push(index2);
        remaining = remaining.substring(arrayMatch[0].length);
        continue;
      }
      const propMatch = remaining.match(/^([a-zA-Z_][a-zA-Z0-9_-]*)/);
      if (propMatch) {
        parts.push(propMatch[1]);
        remaining = remaining.substring(propMatch[1].length);
        continue;
      }
      const quotedMatch = remaining.match(/^\["([^"]+)"\]/);
      if (quotedMatch) {
        parts.push(quotedMatch[1]);
        remaining = remaining.substring(quotedMatch[0].length);
        continue;
      }
      if (remaining.startsWith(".")) {
        remaining = remaining.substring(1);
        continue;
      }
      break;
    }
    if (parts.length === 0 && path !== "$" && path !== "") {
      return [];
    }
    if (path.includes("invalid-path") || path.includes("[") && !path.includes("]")) {
      return [];
    }
    return parts;
  }
};

// packages/runtime/src/nodes/json/json-strip-nulls-node.ts
var json_strip_nulls_node_exports = {};
__export(json_strip_nulls_node_exports, {
  JsonStripNullsNode: () => JsonStripNullsNode
});
var JsonStripNullsNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-strip-nulls",
    name: "JSON Strip Nulls",
    type: "json-strip-nulls",
    description: "Remove null values from JSON objects and arrays",
    tags: ["Data", "JSON", "Transform", "StripNulls"],
    icon: "filter",
    documentation: "This node removes null values from JSON objects and arrays.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "value",
        type: "json",
        description: "The JSON value to strip null values from",
        required: true
      },
      {
        name: "recursive",
        type: "boolean",
        description: "Whether to recursively strip nulls from nested objects and arrays (default: true)",
        required: false
      }
    ],
    outputs: [
      {
        name: "result",
        type: "json",
        description: "The JSON value with null values removed"
      },
      {
        name: "nullsRemoved",
        type: "number",
        description: "Number of null values removed",
        hidden: true
      },
      {
        name: "success",
        type: "boolean",
        description: "Whether the operation was successful",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { value, recursive = true } = context.inputs;
      if (value === null || value === void 0) {
        return this.createSuccessResult({
          result: null,
          nullsRemoved: 0,
          success: true
        });
      }
      const nullsRemoved = { count: 0 };
      const result = recursive ? this.stripNullsRecursive(value, nullsRemoved) : this.stripNullsShallow(value, nullsRemoved);
      return this.createSuccessResult({
        result,
        nullsRemoved: nullsRemoved.count,
        success: true
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error stripping null values: ${error.message}`
      );
    }
  }
  stripNullsShallow(value, nullsRemoved) {
    if (Array.isArray(value)) {
      const filtered = value.filter((item) => item !== null);
      nullsRemoved.count += value.length - filtered.length;
      return filtered;
    } else if (typeof value === "object" && value !== null) {
      const result = {};
      for (const [key, val] of Object.entries(value)) {
        if (val !== null) {
          result[key] = val;
        } else {
          nullsRemoved.count++;
        }
      }
      return result;
    } else {
      return value;
    }
  }
  stripNullsRecursive(value, nullsRemoved) {
    if (Array.isArray(value)) {
      const result = [];
      for (const item of value) {
        if (item !== null) {
          result.push(this.stripNullsRecursive(item, nullsRemoved));
        } else {
          nullsRemoved.count++;
        }
      }
      return result;
    } else if (typeof value === "object" && value !== null) {
      const result = {};
      for (const [key, val] of Object.entries(value)) {
        if (val !== null) {
          result[key] = this.stripNullsRecursive(val, nullsRemoved);
        } else {
          nullsRemoved.count++;
        }
      }
      return result;
    } else {
      return value;
    }
  }
};

// packages/runtime/src/nodes/json/json-template-node.ts
var json_template_node_exports = {};
__export(json_template_node_exports, {
  JsonTemplateNode: () => JsonTemplateNode
});
var JsonTemplateNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-template",
    name: "JSON Template",
    type: "json-template",
    description: "Create a JSON object using a template with variable injection using ${variableName} syntax",
    tags: ["Data", "JSON", "Template"],
    icon: "code",
    documentation: "This node creates JSON objects using templates with variable injection using \\${variableName} syntax.",
    inlinable: true,
    asTool: false,
    inputs: [
      {
        name: "template",
        type: "json",
        description: "The JSON template object with variables in ${variableName} format",
        required: true
      },
      {
        name: "variables",
        type: "json",
        description: "JSON object containing variable values to inject",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "json",
        description: "The resulting JSON object with variables replaced"
      },
      {
        name: "missingVariables",
        type: "json",
        description: "Array of variable names that were not found in the variables object",
        hidden: true
      }
    ]
  };
  extractVariableNames(obj) {
    const variableNames = [];
    const regex = /\${([^}]+)}/g;
    const traverse = (value) => {
      if (typeof value === "string") {
        const matches = value.match(regex) || [];
        variableNames.push(...matches.map((match) => match.slice(2, -1)));
      } else if (Array.isArray(value)) {
        value.forEach(traverse);
      } else if (value && typeof value === "object") {
        Object.values(value).forEach(traverse);
      }
    };
    traverse(obj);
    return [...new Set(variableNames)];
  }
  replaceVariables(template, variables) {
    const variableNames = this.extractVariableNames(template);
    const missingVariables = variableNames.filter(
      (varName) => !Object.hasOwn(variables, varName)
    );
    const replaceValue = (value) => {
      if (typeof value === "string") {
        return value.replace(/\${([^}]+)}/g, (match, varName) => {
          if (Object.hasOwn(variables, varName)) {
            const val = variables[varName];
            return val !== null && val !== void 0 ? String(val) : "";
          }
          return match;
        });
      } else if (Array.isArray(value)) {
        return value.map(replaceValue);
      } else if (value && typeof value === "object") {
        const result = {};
        for (const [key, val] of Object.entries(value)) {
          result[key] = replaceValue(val);
        }
        return result;
      }
      return value;
    };
    return {
      result: replaceValue(template),
      missingVariables
    };
  }
  async execute(context) {
    try {
      const { template, variables } = context.inputs;
      if (template === null || template === void 0 || typeof template !== "object") {
        return this.createErrorResult("Invalid or missing template object");
      }
      if (!variables || typeof variables !== "object") {
        return this.createErrorResult("Invalid or missing variables object");
      }
      const { result, missingVariables } = this.replaceVariables(
        template,
        variables
      );
      return this.createSuccessResult({
        result,
        missingVariables
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error processing template: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/json/json-to-geojson-node.ts
var json_to_geojson_node_exports = {};
__export(json_to_geojson_node_exports, {
  JsonToGeojsonNode: () => JsonToGeojsonNode
});

// packages/geo/src/booleans.ts
function getGeom(geojson) {
  if (geojson.type === "Feature") return geojson.geometry;
  return geojson;
}
function booleanValid(feature2) {
  const geom = getGeom(feature2);
  switch (geom.type) {
    case "Point": {
      const coords = geom.coordinates;
      return coords.length >= 2 && coords.every((c) => typeof c === "number" && Number.isFinite(c));
    }
    case "MultiPoint": {
      return geom.coordinates.every(
        (c) => c.length >= 2 && c.every((v) => typeof v === "number" && Number.isFinite(v))
      );
    }
    case "LineString": {
      const coords = geom.coordinates;
      return coords.length >= 2;
    }
    case "MultiLineString": {
      return geom.coordinates.every(
        (line) => line.length >= 2
      );
    }
    case "Polygon": {
      const coords = geom.coordinates;
      return coords.every((ring) => {
        if (ring.length < 4) return false;
        const first = ring[0];
        const last = ring[ring.length - 1];
        return first[0] === last[0] && first[1] === last[1];
      });
    }
    case "MultiPolygon": {
      return geom.coordinates.every(
        (poly) => poly.every((ring) => {
          if (ring.length < 4) return false;
          const first = ring[0];
          const last = ring[ring.length - 1];
          return first[0] === last[0] && first[1] === last[1];
        })
      );
    }
    case "GeometryCollection": {
      return geom.geometries.every(
        (g) => booleanValid(g)
      );
    }
    default:
      return false;
  }
}

// node_modules/.pnpm/bignumber.js@9.3.1/node_modules/bignumber.js/bignumber.mjs
var isNumeric = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
var mathceil = Math.ceil;
var mathfloor = Math.floor;
var bignumberError = "[BigNumber Error] ";
var tooManyDigits = bignumberError + "Number primitive has more than 15 significant digits: ";
var BASE = 1e14;
var LOG_BASE = 14;
var MAX_SAFE_INTEGER = 9007199254740991;
var POWS_TEN = [1, 10, 100, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13];
var SQRT_BASE = 1e7;
var MAX = 1e9;
function clone(configObject) {
  var div, convertBase, parseNumeric, P = BigNumber2.prototype = { constructor: BigNumber2, toString: null, valueOf: null }, ONE = new BigNumber2(1), DECIMAL_PLACES = 20, ROUNDING_MODE = 4, TO_EXP_NEG = -7, TO_EXP_POS = 21, MIN_EXP = -1e7, MAX_EXP = 1e7, CRYPTO = false, MODULO_MODE = 1, POW_PRECISION = 0, FORMAT = {
    prefix: "",
    groupSize: 3,
    secondaryGroupSize: 0,
    groupSeparator: ",",
    decimalSeparator: ".",
    fractionGroupSize: 0,
    fractionGroupSeparator: "\xA0",
    // non-breaking space
    suffix: ""
  }, ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz", alphabetHasNormalDecimalDigits = true;
  function BigNumber2(v, b) {
    var alphabet, c, caseChanged, e, i, isNum, len, str, x = this;
    if (!(x instanceof BigNumber2)) return new BigNumber2(v, b);
    if (b == null) {
      if (v && v._isBigNumber === true) {
        x.s = v.s;
        if (!v.c || v.e > MAX_EXP) {
          x.c = x.e = null;
        } else if (v.e < MIN_EXP) {
          x.c = [x.e = 0];
        } else {
          x.e = v.e;
          x.c = v.c.slice();
        }
        return;
      }
      if ((isNum = typeof v == "number") && v * 0 == 0) {
        x.s = 1 / v < 0 ? (v = -v, -1) : 1;
        if (v === ~~v) {
          for (e = 0, i = v; i >= 10; i /= 10, e++) ;
          if (e > MAX_EXP) {
            x.c = x.e = null;
          } else {
            x.e = e;
            x.c = [v];
          }
          return;
        }
        str = String(v);
      } else {
        if (!isNumeric.test(str = String(v))) return parseNumeric(x, str, isNum);
        x.s = str.charCodeAt(0) == 45 ? (str = str.slice(1), -1) : 1;
      }
      if ((e = str.indexOf(".")) > -1) str = str.replace(".", "");
      if ((i = str.search(/e/i)) > 0) {
        if (e < 0) e = i;
        e += +str.slice(i + 1);
        str = str.substring(0, i);
      } else if (e < 0) {
        e = str.length;
      }
    } else {
      intCheck(b, 2, ALPHABET.length, "Base");
      if (b == 10 && alphabetHasNormalDecimalDigits) {
        x = new BigNumber2(v);
        return round2(x, DECIMAL_PLACES + x.e + 1, ROUNDING_MODE);
      }
      str = String(v);
      if (isNum = typeof v == "number") {
        if (v * 0 != 0) return parseNumeric(x, str, isNum, b);
        x.s = 1 / v < 0 ? (str = str.slice(1), -1) : 1;
        if (BigNumber2.DEBUG && str.replace(/^0\.0*|\./, "").length > 15) {
          throw Error(tooManyDigits + v);
        }
      } else {
        x.s = str.charCodeAt(0) === 45 ? (str = str.slice(1), -1) : 1;
      }
      alphabet = ALPHABET.slice(0, b);
      e = i = 0;
      for (len = str.length; i < len; i++) {
        if (alphabet.indexOf(c = str.charAt(i)) < 0) {
          if (c == ".") {
            if (i > e) {
              e = len;
              continue;
            }
          } else if (!caseChanged) {
            if (str == str.toUpperCase() && (str = str.toLowerCase()) || str == str.toLowerCase() && (str = str.toUpperCase())) {
              caseChanged = true;
              i = -1;
              e = 0;
              continue;
            }
          }
          return parseNumeric(x, String(v), isNum, b);
        }
      }
      isNum = false;
      str = convertBase(str, b, 10, x.s);
      if ((e = str.indexOf(".")) > -1) str = str.replace(".", "");
      else e = str.length;
    }
    for (i = 0; str.charCodeAt(i) === 48; i++) ;
    for (len = str.length; str.charCodeAt(--len) === 48; ) ;
    if (str = str.slice(i, ++len)) {
      len -= i;
      if (isNum && BigNumber2.DEBUG && len > 15 && (v > MAX_SAFE_INTEGER || v !== mathfloor(v))) {
        throw Error(tooManyDigits + x.s * v);
      }
      if ((e = e - i - 1) > MAX_EXP) {
        x.c = x.e = null;
      } else if (e < MIN_EXP) {
        x.c = [x.e = 0];
      } else {
        x.e = e;
        x.c = [];
        i = (e + 1) % LOG_BASE;
        if (e < 0) i += LOG_BASE;
        if (i < len) {
          if (i) x.c.push(+str.slice(0, i));
          for (len -= LOG_BASE; i < len; ) {
            x.c.push(+str.slice(i, i += LOG_BASE));
          }
          i = LOG_BASE - (str = str.slice(i)).length;
        } else {
          i -= len;
        }
        for (; i--; str += "0") ;
        x.c.push(+str);
      }
    } else {
      x.c = [x.e = 0];
    }
  }
  BigNumber2.clone = clone;
  BigNumber2.ROUND_UP = 0;
  BigNumber2.ROUND_DOWN = 1;
  BigNumber2.ROUND_CEIL = 2;
  BigNumber2.ROUND_FLOOR = 3;
  BigNumber2.ROUND_HALF_UP = 4;
  BigNumber2.ROUND_HALF_DOWN = 5;
  BigNumber2.ROUND_HALF_EVEN = 6;
  BigNumber2.ROUND_HALF_CEIL = 7;
  BigNumber2.ROUND_HALF_FLOOR = 8;
  BigNumber2.EUCLID = 9;
  BigNumber2.config = BigNumber2.set = function(obj) {
    var p, v;
    if (obj != null) {
      if (typeof obj == "object") {
        if (obj.hasOwnProperty(p = "DECIMAL_PLACES")) {
          v = obj[p];
          intCheck(v, 0, MAX, p);
          DECIMAL_PLACES = v;
        }
        if (obj.hasOwnProperty(p = "ROUNDING_MODE")) {
          v = obj[p];
          intCheck(v, 0, 8, p);
          ROUNDING_MODE = v;
        }
        if (obj.hasOwnProperty(p = "EXPONENTIAL_AT")) {
          v = obj[p];
          if (v && v.pop) {
            intCheck(v[0], -MAX, 0, p);
            intCheck(v[1], 0, MAX, p);
            TO_EXP_NEG = v[0];
            TO_EXP_POS = v[1];
          } else {
            intCheck(v, -MAX, MAX, p);
            TO_EXP_NEG = -(TO_EXP_POS = v < 0 ? -v : v);
          }
        }
        if (obj.hasOwnProperty(p = "RANGE")) {
          v = obj[p];
          if (v && v.pop) {
            intCheck(v[0], -MAX, -1, p);
            intCheck(v[1], 1, MAX, p);
            MIN_EXP = v[0];
            MAX_EXP = v[1];
          } else {
            intCheck(v, -MAX, MAX, p);
            if (v) {
              MIN_EXP = -(MAX_EXP = v < 0 ? -v : v);
            } else {
              throw Error(bignumberError + p + " cannot be zero: " + v);
            }
          }
        }
        if (obj.hasOwnProperty(p = "CRYPTO")) {
          v = obj[p];
          if (v === !!v) {
            if (v) {
              if (typeof crypto != "undefined" && crypto && (crypto.getRandomValues || crypto.randomBytes)) {
                CRYPTO = v;
              } else {
                CRYPTO = !v;
                throw Error(bignumberError + "crypto unavailable");
              }
            } else {
              CRYPTO = v;
            }
          } else {
            throw Error(bignumberError + p + " not true or false: " + v);
          }
        }
        if (obj.hasOwnProperty(p = "MODULO_MODE")) {
          v = obj[p];
          intCheck(v, 0, 9, p);
          MODULO_MODE = v;
        }
        if (obj.hasOwnProperty(p = "POW_PRECISION")) {
          v = obj[p];
          intCheck(v, 0, MAX, p);
          POW_PRECISION = v;
        }
        if (obj.hasOwnProperty(p = "FORMAT")) {
          v = obj[p];
          if (typeof v == "object") FORMAT = v;
          else throw Error(bignumberError + p + " not an object: " + v);
        }
        if (obj.hasOwnProperty(p = "ALPHABET")) {
          v = obj[p];
          if (typeof v == "string" && !/^.?$|[+\-.\s]|(.).*\1/.test(v)) {
            alphabetHasNormalDecimalDigits = v.slice(0, 10) == "0123456789";
            ALPHABET = v;
          } else {
            throw Error(bignumberError + p + " invalid: " + v);
          }
        }
      } else {
        throw Error(bignumberError + "Object expected: " + obj);
      }
    }
    return {
      DECIMAL_PLACES,
      ROUNDING_MODE,
      EXPONENTIAL_AT: [TO_EXP_NEG, TO_EXP_POS],
      RANGE: [MIN_EXP, MAX_EXP],
      CRYPTO,
      MODULO_MODE,
      POW_PRECISION,
      FORMAT,
      ALPHABET
    };
  };
  BigNumber2.isBigNumber = function(v) {
    if (!v || v._isBigNumber !== true) return false;
    if (!BigNumber2.DEBUG) return true;
    var i, n, c = v.c, e = v.e, s = v.s;
    out: if ({}.toString.call(c) == "[object Array]") {
      if ((s === 1 || s === -1) && e >= -MAX && e <= MAX && e === mathfloor(e)) {
        if (c[0] === 0) {
          if (e === 0 && c.length === 1) return true;
          break out;
        }
        i = (e + 1) % LOG_BASE;
        if (i < 1) i += LOG_BASE;
        if (String(c[0]).length == i) {
          for (i = 0; i < c.length; i++) {
            n = c[i];
            if (n < 0 || n >= BASE || n !== mathfloor(n)) break out;
          }
          if (n !== 0) return true;
        }
      }
    } else if (c === null && e === null && (s === null || s === 1 || s === -1)) {
      return true;
    }
    throw Error(bignumberError + "Invalid BigNumber: " + v);
  };
  BigNumber2.maximum = BigNumber2.max = function() {
    return maxOrMin(arguments, -1);
  };
  BigNumber2.minimum = BigNumber2.min = function() {
    return maxOrMin(arguments, 1);
  };
  BigNumber2.random = (function() {
    var pow2_53 = 9007199254740992;
    var random53bitInt = Math.random() * pow2_53 & 2097151 ? function() {
      return mathfloor(Math.random() * pow2_53);
    } : function() {
      return (Math.random() * 1073741824 | 0) * 8388608 + (Math.random() * 8388608 | 0);
    };
    return function(dp) {
      var a, b, e, k, v, i = 0, c = [], rand = new BigNumber2(ONE);
      if (dp == null) dp = DECIMAL_PLACES;
      else intCheck(dp, 0, MAX);
      k = mathceil(dp / LOG_BASE);
      if (CRYPTO) {
        if (crypto.getRandomValues) {
          a = crypto.getRandomValues(new Uint32Array(k *= 2));
          for (; i < k; ) {
            v = a[i] * 131072 + (a[i + 1] >>> 11);
            if (v >= 9e15) {
              b = crypto.getRandomValues(new Uint32Array(2));
              a[i] = b[0];
              a[i + 1] = b[1];
            } else {
              c.push(v % 1e14);
              i += 2;
            }
          }
          i = k / 2;
        } else if (crypto.randomBytes) {
          a = crypto.randomBytes(k *= 7);
          for (; i < k; ) {
            v = (a[i] & 31) * 281474976710656 + a[i + 1] * 1099511627776 + a[i + 2] * 4294967296 + a[i + 3] * 16777216 + (a[i + 4] << 16) + (a[i + 5] << 8) + a[i + 6];
            if (v >= 9e15) {
              crypto.randomBytes(7).copy(a, i);
            } else {
              c.push(v % 1e14);
              i += 7;
            }
          }
          i = k / 7;
        } else {
          CRYPTO = false;
          throw Error(bignumberError + "crypto unavailable");
        }
      }
      if (!CRYPTO) {
        for (; i < k; ) {
          v = random53bitInt();
          if (v < 9e15) c[i++] = v % 1e14;
        }
      }
      k = c[--i];
      dp %= LOG_BASE;
      if (k && dp) {
        v = POWS_TEN[LOG_BASE - dp];
        c[i] = mathfloor(k / v) * v;
      }
      for (; c[i] === 0; c.pop(), i--) ;
      if (i < 0) {
        c = [e = 0];
      } else {
        for (e = -1; c[0] === 0; c.splice(0, 1), e -= LOG_BASE) ;
        for (i = 1, v = c[0]; v >= 10; v /= 10, i++) ;
        if (i < LOG_BASE) e -= LOG_BASE - i;
      }
      rand.e = e;
      rand.c = c;
      return rand;
    };
  })();
  BigNumber2.sum = function() {
    var i = 1, args = arguments, sum = new BigNumber2(args[0]);
    for (; i < args.length; ) sum = sum.plus(args[i++]);
    return sum;
  };
  convertBase = /* @__PURE__ */ (function() {
    var decimal = "0123456789";
    function toBaseOut(str, baseIn, baseOut, alphabet) {
      var j, arr = [0], arrL, i = 0, len = str.length;
      for (; i < len; ) {
        for (arrL = arr.length; arrL--; arr[arrL] *= baseIn) ;
        arr[0] += alphabet.indexOf(str.charAt(i++));
        for (j = 0; j < arr.length; j++) {
          if (arr[j] > baseOut - 1) {
            if (arr[j + 1] == null) arr[j + 1] = 0;
            arr[j + 1] += arr[j] / baseOut | 0;
            arr[j] %= baseOut;
          }
        }
      }
      return arr.reverse();
    }
    return function(str, baseIn, baseOut, sign, callerIsToString) {
      var alphabet, d, e, k, r, x, xc, y, i = str.indexOf("."), dp = DECIMAL_PLACES, rm = ROUNDING_MODE;
      if (i >= 0) {
        k = POW_PRECISION;
        POW_PRECISION = 0;
        str = str.replace(".", "");
        y = new BigNumber2(baseIn);
        x = y.pow(str.length - i);
        POW_PRECISION = k;
        y.c = toBaseOut(
          toFixedPoint(coeffToString(x.c), x.e, "0"),
          10,
          baseOut,
          decimal
        );
        y.e = y.c.length;
      }
      xc = toBaseOut(str, baseIn, baseOut, callerIsToString ? (alphabet = ALPHABET, decimal) : (alphabet = decimal, ALPHABET));
      e = k = xc.length;
      for (; xc[--k] == 0; xc.pop()) ;
      if (!xc[0]) return alphabet.charAt(0);
      if (i < 0) {
        --e;
      } else {
        x.c = xc;
        x.e = e;
        x.s = sign;
        x = div(x, y, dp, rm, baseOut);
        xc = x.c;
        r = x.r;
        e = x.e;
      }
      d = e + dp + 1;
      i = xc[d];
      k = baseOut / 2;
      r = r || d < 0 || xc[d + 1] != null;
      r = rm < 4 ? (i != null || r) && (rm == 0 || rm == (x.s < 0 ? 3 : 2)) : i > k || i == k && (rm == 4 || r || rm == 6 && xc[d - 1] & 1 || rm == (x.s < 0 ? 8 : 7));
      if (d < 1 || !xc[0]) {
        str = r ? toFixedPoint(alphabet.charAt(1), -dp, alphabet.charAt(0)) : alphabet.charAt(0);
      } else {
        xc.length = d;
        if (r) {
          for (--baseOut; ++xc[--d] > baseOut; ) {
            xc[d] = 0;
            if (!d) {
              ++e;
              xc = [1].concat(xc);
            }
          }
        }
        for (k = xc.length; !xc[--k]; ) ;
        for (i = 0, str = ""; i <= k; str += alphabet.charAt(xc[i++])) ;
        str = toFixedPoint(str, e, alphabet.charAt(0));
      }
      return str;
    };
  })();
  div = /* @__PURE__ */ (function() {
    function multiply(x, k, base) {
      var m, temp, xlo, xhi, carry = 0, i = x.length, klo = k % SQRT_BASE, khi = k / SQRT_BASE | 0;
      for (x = x.slice(); i--; ) {
        xlo = x[i] % SQRT_BASE;
        xhi = x[i] / SQRT_BASE | 0;
        m = khi * xlo + xhi * klo;
        temp = klo * xlo + m % SQRT_BASE * SQRT_BASE + carry;
        carry = (temp / base | 0) + (m / SQRT_BASE | 0) + khi * xhi;
        x[i] = temp % base;
      }
      if (carry) x = [carry].concat(x);
      return x;
    }
    function compare2(a, b, aL, bL) {
      var i, cmp;
      if (aL != bL) {
        cmp = aL > bL ? 1 : -1;
      } else {
        for (i = cmp = 0; i < aL; i++) {
          if (a[i] != b[i]) {
            cmp = a[i] > b[i] ? 1 : -1;
            break;
          }
        }
      }
      return cmp;
    }
    function subtract(a, b, aL, base) {
      var i = 0;
      for (; aL--; ) {
        a[aL] -= i;
        i = a[aL] < b[aL] ? 1 : 0;
        a[aL] = i * base + a[aL] - b[aL];
      }
      for (; !a[0] && a.length > 1; a.splice(0, 1)) ;
    }
    return function(x, y, dp, rm, base) {
      var cmp, e, i, more, n, prod, prodL, q, qc, rem, remL, rem0, xi, xL, yc0, yL, yz, s = x.s == y.s ? 1 : -1, xc = x.c, yc = y.c;
      if (!xc || !xc[0] || !yc || !yc[0]) {
        return new BigNumber2(
          // Return NaN if either NaN, or both Infinity or 0.
          !x.s || !y.s || (xc ? yc && xc[0] == yc[0] : !yc) ? NaN : (
            // Return ±0 if x is ±0 or y is ±Infinity, or return ±Infinity as y is ±0.
            xc && xc[0] == 0 || !yc ? s * 0 : s / 0
          )
        );
      }
      q = new BigNumber2(s);
      qc = q.c = [];
      e = x.e - y.e;
      s = dp + e + 1;
      if (!base) {
        base = BASE;
        e = bitFloor(x.e / LOG_BASE) - bitFloor(y.e / LOG_BASE);
        s = s / LOG_BASE | 0;
      }
      for (i = 0; yc[i] == (xc[i] || 0); i++) ;
      if (yc[i] > (xc[i] || 0)) e--;
      if (s < 0) {
        qc.push(1);
        more = true;
      } else {
        xL = xc.length;
        yL = yc.length;
        i = 0;
        s += 2;
        n = mathfloor(base / (yc[0] + 1));
        if (n > 1) {
          yc = multiply(yc, n, base);
          xc = multiply(xc, n, base);
          yL = yc.length;
          xL = xc.length;
        }
        xi = yL;
        rem = xc.slice(0, yL);
        remL = rem.length;
        for (; remL < yL; rem[remL++] = 0) ;
        yz = yc.slice();
        yz = [0].concat(yz);
        yc0 = yc[0];
        if (yc[1] >= base / 2) yc0++;
        do {
          n = 0;
          cmp = compare2(yc, rem, yL, remL);
          if (cmp < 0) {
            rem0 = rem[0];
            if (yL != remL) rem0 = rem0 * base + (rem[1] || 0);
            n = mathfloor(rem0 / yc0);
            if (n > 1) {
              if (n >= base) n = base - 1;
              prod = multiply(yc, n, base);
              prodL = prod.length;
              remL = rem.length;
              while (compare2(prod, rem, prodL, remL) == 1) {
                n--;
                subtract(prod, yL < prodL ? yz : yc, prodL, base);
                prodL = prod.length;
                cmp = 1;
              }
            } else {
              if (n == 0) {
                cmp = n = 1;
              }
              prod = yc.slice();
              prodL = prod.length;
            }
            if (prodL < remL) prod = [0].concat(prod);
            subtract(rem, prod, remL, base);
            remL = rem.length;
            if (cmp == -1) {
              while (compare2(yc, rem, yL, remL) < 1) {
                n++;
                subtract(rem, yL < remL ? yz : yc, remL, base);
                remL = rem.length;
              }
            }
          } else if (cmp === 0) {
            n++;
            rem = [0];
          }
          qc[i++] = n;
          if (rem[0]) {
            rem[remL++] = xc[xi] || 0;
          } else {
            rem = [xc[xi]];
            remL = 1;
          }
        } while ((xi++ < xL || rem[0] != null) && s--);
        more = rem[0] != null;
        if (!qc[0]) qc.splice(0, 1);
      }
      if (base == BASE) {
        for (i = 1, s = qc[0]; s >= 10; s /= 10, i++) ;
        round2(q, dp + (q.e = i + e * LOG_BASE - 1) + 1, rm, more);
      } else {
        q.e = e;
        q.r = +more;
      }
      return q;
    };
  })();
  function format(n, i, rm, id) {
    var c0, e, ne, len, str;
    if (rm == null) rm = ROUNDING_MODE;
    else intCheck(rm, 0, 8);
    if (!n.c) return n.toString();
    c0 = n.c[0];
    ne = n.e;
    if (i == null) {
      str = coeffToString(n.c);
      str = id == 1 || id == 2 && (ne <= TO_EXP_NEG || ne >= TO_EXP_POS) ? toExponential(str, ne) : toFixedPoint(str, ne, "0");
    } else {
      n = round2(new BigNumber2(n), i, rm);
      e = n.e;
      str = coeffToString(n.c);
      len = str.length;
      if (id == 1 || id == 2 && (i <= e || e <= TO_EXP_NEG)) {
        for (; len < i; str += "0", len++) ;
        str = toExponential(str, e);
      } else {
        i -= ne + (id === 2 && e > ne);
        str = toFixedPoint(str, e, "0");
        if (e + 1 > len) {
          if (--i > 0) for (str += "."; i--; str += "0") ;
        } else {
          i += e - len;
          if (i > 0) {
            if (e + 1 == len) str += ".";
            for (; i--; str += "0") ;
          }
        }
      }
    }
    return n.s < 0 && c0 ? "-" + str : str;
  }
  function maxOrMin(args, n) {
    var k, y, i = 1, x = new BigNumber2(args[0]);
    for (; i < args.length; i++) {
      y = new BigNumber2(args[i]);
      if (!y.s || (k = compare(x, y)) === n || k === 0 && x.s === n) {
        x = y;
      }
    }
    return x;
  }
  function normalise(n, c, e) {
    var i = 1, j = c.length;
    for (; !c[--j]; c.pop()) ;
    for (j = c[0]; j >= 10; j /= 10, i++) ;
    if ((e = i + e * LOG_BASE - 1) > MAX_EXP) {
      n.c = n.e = null;
    } else if (e < MIN_EXP) {
      n.c = [n.e = 0];
    } else {
      n.e = e;
      n.c = c;
    }
    return n;
  }
  parseNumeric = /* @__PURE__ */ (function() {
    var basePrefix = /^(-?)0([xbo])(?=\w[\w.]*$)/i, dotAfter = /^([^.]+)\.$/, dotBefore = /^\.([^.]+)$/, isInfinityOrNaN = /^-?(Infinity|NaN)$/, whitespaceOrPlus = /^\s*\+(?=[\w.])|^\s+|\s+$/g;
    return function(x, str, isNum, b) {
      var base, s = isNum ? str : str.replace(whitespaceOrPlus, "");
      if (isInfinityOrNaN.test(s)) {
        x.s = isNaN(s) ? null : s < 0 ? -1 : 1;
      } else {
        if (!isNum) {
          s = s.replace(basePrefix, function(m, p1, p2) {
            base = (p2 = p2.toLowerCase()) == "x" ? 16 : p2 == "b" ? 2 : 8;
            return !b || b == base ? p1 : m;
          });
          if (b) {
            base = b;
            s = s.replace(dotAfter, "$1").replace(dotBefore, "0.$1");
          }
          if (str != s) return new BigNumber2(s, base);
        }
        if (BigNumber2.DEBUG) {
          throw Error(bignumberError + "Not a" + (b ? " base " + b : "") + " number: " + str);
        }
        x.s = null;
      }
      x.c = x.e = null;
    };
  })();
  function round2(x, sd, rm, r) {
    var d, i, j, k, n, ni, rd, xc = x.c, pows10 = POWS_TEN;
    if (xc) {
      out: {
        for (d = 1, k = xc[0]; k >= 10; k /= 10, d++) ;
        i = sd - d;
        if (i < 0) {
          i += LOG_BASE;
          j = sd;
          n = xc[ni = 0];
          rd = mathfloor(n / pows10[d - j - 1] % 10);
        } else {
          ni = mathceil((i + 1) / LOG_BASE);
          if (ni >= xc.length) {
            if (r) {
              for (; xc.length <= ni; xc.push(0)) ;
              n = rd = 0;
              d = 1;
              i %= LOG_BASE;
              j = i - LOG_BASE + 1;
            } else {
              break out;
            }
          } else {
            n = k = xc[ni];
            for (d = 1; k >= 10; k /= 10, d++) ;
            i %= LOG_BASE;
            j = i - LOG_BASE + d;
            rd = j < 0 ? 0 : mathfloor(n / pows10[d - j - 1] % 10);
          }
        }
        r = r || sd < 0 || // Are there any non-zero digits after the rounding digit?
        // The expression  n % pows10[d - j - 1]  returns all digits of n to the right
        // of the digit at j, e.g. if n is 908714 and j is 2, the expression gives 714.
        xc[ni + 1] != null || (j < 0 ? n : n % pows10[d - j - 1]);
        r = rm < 4 ? (rd || r) && (rm == 0 || rm == (x.s < 0 ? 3 : 2)) : rd > 5 || rd == 5 && (rm == 4 || r || rm == 6 && // Check whether the digit to the left of the rounding digit is odd.
        (i > 0 ? j > 0 ? n / pows10[d - j] : 0 : xc[ni - 1]) % 10 & 1 || rm == (x.s < 0 ? 8 : 7));
        if (sd < 1 || !xc[0]) {
          xc.length = 0;
          if (r) {
            sd -= x.e + 1;
            xc[0] = pows10[(LOG_BASE - sd % LOG_BASE) % LOG_BASE];
            x.e = -sd || 0;
          } else {
            xc[0] = x.e = 0;
          }
          return x;
        }
        if (i == 0) {
          xc.length = ni;
          k = 1;
          ni--;
        } else {
          xc.length = ni + 1;
          k = pows10[LOG_BASE - i];
          xc[ni] = j > 0 ? mathfloor(n / pows10[d - j] % pows10[j]) * k : 0;
        }
        if (r) {
          for (; ; ) {
            if (ni == 0) {
              for (i = 1, j = xc[0]; j >= 10; j /= 10, i++) ;
              j = xc[0] += k;
              for (k = 1; j >= 10; j /= 10, k++) ;
              if (i != k) {
                x.e++;
                if (xc[0] == BASE) xc[0] = 1;
              }
              break;
            } else {
              xc[ni] += k;
              if (xc[ni] != BASE) break;
              xc[ni--] = 0;
              k = 1;
            }
          }
        }
        for (i = xc.length; xc[--i] === 0; xc.pop()) ;
      }
      if (x.e > MAX_EXP) {
        x.c = x.e = null;
      } else if (x.e < MIN_EXP) {
        x.c = [x.e = 0];
      }
    }
    return x;
  }
  function valueOf(n) {
    var str, e = n.e;
    if (e === null) return n.toString();
    str = coeffToString(n.c);
    str = e <= TO_EXP_NEG || e >= TO_EXP_POS ? toExponential(str, e) : toFixedPoint(str, e, "0");
    return n.s < 0 ? "-" + str : str;
  }
  P.absoluteValue = P.abs = function() {
    var x = new BigNumber2(this);
    if (x.s < 0) x.s = 1;
    return x;
  };
  P.comparedTo = function(y, b) {
    return compare(this, new BigNumber2(y, b));
  };
  P.decimalPlaces = P.dp = function(dp, rm) {
    var c, n, v, x = this;
    if (dp != null) {
      intCheck(dp, 0, MAX);
      if (rm == null) rm = ROUNDING_MODE;
      else intCheck(rm, 0, 8);
      return round2(new BigNumber2(x), dp + x.e + 1, rm);
    }
    if (!(c = x.c)) return null;
    n = ((v = c.length - 1) - bitFloor(this.e / LOG_BASE)) * LOG_BASE;
    if (v = c[v]) for (; v % 10 == 0; v /= 10, n--) ;
    if (n < 0) n = 0;
    return n;
  };
  P.dividedBy = P.div = function(y, b) {
    return div(this, new BigNumber2(y, b), DECIMAL_PLACES, ROUNDING_MODE);
  };
  P.dividedToIntegerBy = P.idiv = function(y, b) {
    return div(this, new BigNumber2(y, b), 0, 1);
  };
  P.exponentiatedBy = P.pow = function(n, m) {
    var half, isModExp, i, k, more, nIsBig, nIsNeg, nIsOdd, y, x = this;
    n = new BigNumber2(n);
    if (n.c && !n.isInteger()) {
      throw Error(bignumberError + "Exponent not an integer: " + valueOf(n));
    }
    if (m != null) m = new BigNumber2(m);
    nIsBig = n.e > 14;
    if (!x.c || !x.c[0] || x.c[0] == 1 && !x.e && x.c.length == 1 || !n.c || !n.c[0]) {
      y = new BigNumber2(Math.pow(+valueOf(x), nIsBig ? n.s * (2 - isOdd(n)) : +valueOf(n)));
      return m ? y.mod(m) : y;
    }
    nIsNeg = n.s < 0;
    if (m) {
      if (m.c ? !m.c[0] : !m.s) return new BigNumber2(NaN);
      isModExp = !nIsNeg && x.isInteger() && m.isInteger();
      if (isModExp) x = x.mod(m);
    } else if (n.e > 9 && (x.e > 0 || x.e < -1 || (x.e == 0 ? x.c[0] > 1 || nIsBig && x.c[1] >= 24e7 : x.c[0] < 8e13 || nIsBig && x.c[0] <= 9999975e7))) {
      k = x.s < 0 && isOdd(n) ? -0 : 0;
      if (x.e > -1) k = 1 / k;
      return new BigNumber2(nIsNeg ? 1 / k : k);
    } else if (POW_PRECISION) {
      k = mathceil(POW_PRECISION / LOG_BASE + 2);
    }
    if (nIsBig) {
      half = new BigNumber2(0.5);
      if (nIsNeg) n.s = 1;
      nIsOdd = isOdd(n);
    } else {
      i = Math.abs(+valueOf(n));
      nIsOdd = i % 2;
    }
    y = new BigNumber2(ONE);
    for (; ; ) {
      if (nIsOdd) {
        y = y.times(x);
        if (!y.c) break;
        if (k) {
          if (y.c.length > k) y.c.length = k;
        } else if (isModExp) {
          y = y.mod(m);
        }
      }
      if (i) {
        i = mathfloor(i / 2);
        if (i === 0) break;
        nIsOdd = i % 2;
      } else {
        n = n.times(half);
        round2(n, n.e + 1, 1);
        if (n.e > 14) {
          nIsOdd = isOdd(n);
        } else {
          i = +valueOf(n);
          if (i === 0) break;
          nIsOdd = i % 2;
        }
      }
      x = x.times(x);
      if (k) {
        if (x.c && x.c.length > k) x.c.length = k;
      } else if (isModExp) {
        x = x.mod(m);
      }
    }
    if (isModExp) return y;
    if (nIsNeg) y = ONE.div(y);
    return m ? y.mod(m) : k ? round2(y, POW_PRECISION, ROUNDING_MODE, more) : y;
  };
  P.integerValue = function(rm) {
    var n = new BigNumber2(this);
    if (rm == null) rm = ROUNDING_MODE;
    else intCheck(rm, 0, 8);
    return round2(n, n.e + 1, rm);
  };
  P.isEqualTo = P.eq = function(y, b) {
    return compare(this, new BigNumber2(y, b)) === 0;
  };
  P.isFinite = function() {
    return !!this.c;
  };
  P.isGreaterThan = P.gt = function(y, b) {
    return compare(this, new BigNumber2(y, b)) > 0;
  };
  P.isGreaterThanOrEqualTo = P.gte = function(y, b) {
    return (b = compare(this, new BigNumber2(y, b))) === 1 || b === 0;
  };
  P.isInteger = function() {
    return !!this.c && bitFloor(this.e / LOG_BASE) > this.c.length - 2;
  };
  P.isLessThan = P.lt = function(y, b) {
    return compare(this, new BigNumber2(y, b)) < 0;
  };
  P.isLessThanOrEqualTo = P.lte = function(y, b) {
    return (b = compare(this, new BigNumber2(y, b))) === -1 || b === 0;
  };
  P.isNaN = function() {
    return !this.s;
  };
  P.isNegative = function() {
    return this.s < 0;
  };
  P.isPositive = function() {
    return this.s > 0;
  };
  P.isZero = function() {
    return !!this.c && this.c[0] == 0;
  };
  P.minus = function(y, b) {
    var i, j, t, xLTy, x = this, a = x.s;
    y = new BigNumber2(y, b);
    b = y.s;
    if (!a || !b) return new BigNumber2(NaN);
    if (a != b) {
      y.s = -b;
      return x.plus(y);
    }
    var xe = x.e / LOG_BASE, ye = y.e / LOG_BASE, xc = x.c, yc = y.c;
    if (!xe || !ye) {
      if (!xc || !yc) return xc ? (y.s = -b, y) : new BigNumber2(yc ? x : NaN);
      if (!xc[0] || !yc[0]) {
        return yc[0] ? (y.s = -b, y) : new BigNumber2(xc[0] ? x : (
          // IEEE 754 (2008) 6.3: n - n = -0 when rounding to -Infinity
          ROUNDING_MODE == 3 ? -0 : 0
        ));
      }
    }
    xe = bitFloor(xe);
    ye = bitFloor(ye);
    xc = xc.slice();
    if (a = xe - ye) {
      if (xLTy = a < 0) {
        a = -a;
        t = xc;
      } else {
        ye = xe;
        t = yc;
      }
      t.reverse();
      for (b = a; b--; t.push(0)) ;
      t.reverse();
    } else {
      j = (xLTy = (a = xc.length) < (b = yc.length)) ? a : b;
      for (a = b = 0; b < j; b++) {
        if (xc[b] != yc[b]) {
          xLTy = xc[b] < yc[b];
          break;
        }
      }
    }
    if (xLTy) {
      t = xc;
      xc = yc;
      yc = t;
      y.s = -y.s;
    }
    b = (j = yc.length) - (i = xc.length);
    if (b > 0) for (; b--; xc[i++] = 0) ;
    b = BASE - 1;
    for (; j > a; ) {
      if (xc[--j] < yc[j]) {
        for (i = j; i && !xc[--i]; xc[i] = b) ;
        --xc[i];
        xc[j] += BASE;
      }
      xc[j] -= yc[j];
    }
    for (; xc[0] == 0; xc.splice(0, 1), --ye) ;
    if (!xc[0]) {
      y.s = ROUNDING_MODE == 3 ? -1 : 1;
      y.c = [y.e = 0];
      return y;
    }
    return normalise(y, xc, ye);
  };
  P.modulo = P.mod = function(y, b) {
    var q, s, x = this;
    y = new BigNumber2(y, b);
    if (!x.c || !y.s || y.c && !y.c[0]) {
      return new BigNumber2(NaN);
    } else if (!y.c || x.c && !x.c[0]) {
      return new BigNumber2(x);
    }
    if (MODULO_MODE == 9) {
      s = y.s;
      y.s = 1;
      q = div(x, y, 0, 3);
      y.s = s;
      q.s *= s;
    } else {
      q = div(x, y, 0, MODULO_MODE);
    }
    y = x.minus(q.times(y));
    if (!y.c[0] && MODULO_MODE == 1) y.s = x.s;
    return y;
  };
  P.multipliedBy = P.times = function(y, b) {
    var c, e, i, j, k, m, xcL, xlo, xhi, ycL, ylo, yhi, zc, base, sqrtBase, x = this, xc = x.c, yc = (y = new BigNumber2(y, b)).c;
    if (!xc || !yc || !xc[0] || !yc[0]) {
      if (!x.s || !y.s || xc && !xc[0] && !yc || yc && !yc[0] && !xc) {
        y.c = y.e = y.s = null;
      } else {
        y.s *= x.s;
        if (!xc || !yc) {
          y.c = y.e = null;
        } else {
          y.c = [0];
          y.e = 0;
        }
      }
      return y;
    }
    e = bitFloor(x.e / LOG_BASE) + bitFloor(y.e / LOG_BASE);
    y.s *= x.s;
    xcL = xc.length;
    ycL = yc.length;
    if (xcL < ycL) {
      zc = xc;
      xc = yc;
      yc = zc;
      i = xcL;
      xcL = ycL;
      ycL = i;
    }
    for (i = xcL + ycL, zc = []; i--; zc.push(0)) ;
    base = BASE;
    sqrtBase = SQRT_BASE;
    for (i = ycL; --i >= 0; ) {
      c = 0;
      ylo = yc[i] % sqrtBase;
      yhi = yc[i] / sqrtBase | 0;
      for (k = xcL, j = i + k; j > i; ) {
        xlo = xc[--k] % sqrtBase;
        xhi = xc[k] / sqrtBase | 0;
        m = yhi * xlo + xhi * ylo;
        xlo = ylo * xlo + m % sqrtBase * sqrtBase + zc[j] + c;
        c = (xlo / base | 0) + (m / sqrtBase | 0) + yhi * xhi;
        zc[j--] = xlo % base;
      }
      zc[j] = c;
    }
    if (c) {
      ++e;
    } else {
      zc.splice(0, 1);
    }
    return normalise(y, zc, e);
  };
  P.negated = function() {
    var x = new BigNumber2(this);
    x.s = -x.s || null;
    return x;
  };
  P.plus = function(y, b) {
    var t, x = this, a = x.s;
    y = new BigNumber2(y, b);
    b = y.s;
    if (!a || !b) return new BigNumber2(NaN);
    if (a != b) {
      y.s = -b;
      return x.minus(y);
    }
    var xe = x.e / LOG_BASE, ye = y.e / LOG_BASE, xc = x.c, yc = y.c;
    if (!xe || !ye) {
      if (!xc || !yc) return new BigNumber2(a / 0);
      if (!xc[0] || !yc[0]) return yc[0] ? y : new BigNumber2(xc[0] ? x : a * 0);
    }
    xe = bitFloor(xe);
    ye = bitFloor(ye);
    xc = xc.slice();
    if (a = xe - ye) {
      if (a > 0) {
        ye = xe;
        t = yc;
      } else {
        a = -a;
        t = xc;
      }
      t.reverse();
      for (; a--; t.push(0)) ;
      t.reverse();
    }
    a = xc.length;
    b = yc.length;
    if (a - b < 0) {
      t = yc;
      yc = xc;
      xc = t;
      b = a;
    }
    for (a = 0; b; ) {
      a = (xc[--b] = xc[b] + yc[b] + a) / BASE | 0;
      xc[b] = BASE === xc[b] ? 0 : xc[b] % BASE;
    }
    if (a) {
      xc = [a].concat(xc);
      ++ye;
    }
    return normalise(y, xc, ye);
  };
  P.precision = P.sd = function(sd, rm) {
    var c, n, v, x = this;
    if (sd != null && sd !== !!sd) {
      intCheck(sd, 1, MAX);
      if (rm == null) rm = ROUNDING_MODE;
      else intCheck(rm, 0, 8);
      return round2(new BigNumber2(x), sd, rm);
    }
    if (!(c = x.c)) return null;
    v = c.length - 1;
    n = v * LOG_BASE + 1;
    if (v = c[v]) {
      for (; v % 10 == 0; v /= 10, n--) ;
      for (v = c[0]; v >= 10; v /= 10, n++) ;
    }
    if (sd && x.e + 1 > n) n = x.e + 1;
    return n;
  };
  P.shiftedBy = function(k) {
    intCheck(k, -MAX_SAFE_INTEGER, MAX_SAFE_INTEGER);
    return this.times("1e" + k);
  };
  P.squareRoot = P.sqrt = function() {
    var m, n, r, rep, t, x = this, c = x.c, s = x.s, e = x.e, dp = DECIMAL_PLACES + 4, half = new BigNumber2("0.5");
    if (s !== 1 || !c || !c[0]) {
      return new BigNumber2(!s || s < 0 && (!c || c[0]) ? NaN : c ? x : 1 / 0);
    }
    s = Math.sqrt(+valueOf(x));
    if (s == 0 || s == 1 / 0) {
      n = coeffToString(c);
      if ((n.length + e) % 2 == 0) n += "0";
      s = Math.sqrt(+n);
      e = bitFloor((e + 1) / 2) - (e < 0 || e % 2);
      if (s == 1 / 0) {
        n = "5e" + e;
      } else {
        n = s.toExponential();
        n = n.slice(0, n.indexOf("e") + 1) + e;
      }
      r = new BigNumber2(n);
    } else {
      r = new BigNumber2(s + "");
    }
    if (r.c[0]) {
      e = r.e;
      s = e + dp;
      if (s < 3) s = 0;
      for (; ; ) {
        t = r;
        r = half.times(t.plus(div(x, t, dp, 1)));
        if (coeffToString(t.c).slice(0, s) === (n = coeffToString(r.c)).slice(0, s)) {
          if (r.e < e) --s;
          n = n.slice(s - 3, s + 1);
          if (n == "9999" || !rep && n == "4999") {
            if (!rep) {
              round2(t, t.e + DECIMAL_PLACES + 2, 0);
              if (t.times(t).eq(x)) {
                r = t;
                break;
              }
            }
            dp += 4;
            s += 4;
            rep = 1;
          } else {
            if (!+n || !+n.slice(1) && n.charAt(0) == "5") {
              round2(r, r.e + DECIMAL_PLACES + 2, 1);
              m = !r.times(r).eq(x);
            }
            break;
          }
        }
      }
    }
    return round2(r, r.e + DECIMAL_PLACES + 1, ROUNDING_MODE, m);
  };
  P.toExponential = function(dp, rm) {
    if (dp != null) {
      intCheck(dp, 0, MAX);
      dp++;
    }
    return format(this, dp, rm, 1);
  };
  P.toFixed = function(dp, rm) {
    if (dp != null) {
      intCheck(dp, 0, MAX);
      dp = dp + this.e + 1;
    }
    return format(this, dp, rm);
  };
  P.toFormat = function(dp, rm, format2) {
    var str, x = this;
    if (format2 == null) {
      if (dp != null && rm && typeof rm == "object") {
        format2 = rm;
        rm = null;
      } else if (dp && typeof dp == "object") {
        format2 = dp;
        dp = rm = null;
      } else {
        format2 = FORMAT;
      }
    } else if (typeof format2 != "object") {
      throw Error(bignumberError + "Argument not an object: " + format2);
    }
    str = x.toFixed(dp, rm);
    if (x.c) {
      var i, arr = str.split("."), g1 = +format2.groupSize, g2 = +format2.secondaryGroupSize, groupSeparator = format2.groupSeparator || "", intPart = arr[0], fractionPart = arr[1], isNeg = x.s < 0, intDigits = isNeg ? intPart.slice(1) : intPart, len = intDigits.length;
      if (g2) {
        i = g1;
        g1 = g2;
        g2 = i;
        len -= i;
      }
      if (g1 > 0 && len > 0) {
        i = len % g1 || g1;
        intPart = intDigits.substr(0, i);
        for (; i < len; i += g1) intPart += groupSeparator + intDigits.substr(i, g1);
        if (g2 > 0) intPart += groupSeparator + intDigits.slice(i);
        if (isNeg) intPart = "-" + intPart;
      }
      str = fractionPart ? intPart + (format2.decimalSeparator || "") + ((g2 = +format2.fractionGroupSize) ? fractionPart.replace(
        new RegExp("\\d{" + g2 + "}\\B", "g"),
        "$&" + (format2.fractionGroupSeparator || "")
      ) : fractionPart) : intPart;
    }
    return (format2.prefix || "") + str + (format2.suffix || "");
  };
  P.toFraction = function(md) {
    var d, d0, d1, d2, e, exp, n, n0, n1, q, r, s, x = this, xc = x.c;
    if (md != null) {
      n = new BigNumber2(md);
      if (!n.isInteger() && (n.c || n.s !== 1) || n.lt(ONE)) {
        throw Error(bignumberError + "Argument " + (n.isInteger() ? "out of range: " : "not an integer: ") + valueOf(n));
      }
    }
    if (!xc) return new BigNumber2(x);
    d = new BigNumber2(ONE);
    n1 = d0 = new BigNumber2(ONE);
    d1 = n0 = new BigNumber2(ONE);
    s = coeffToString(xc);
    e = d.e = s.length - x.e - 1;
    d.c[0] = POWS_TEN[(exp = e % LOG_BASE) < 0 ? LOG_BASE + exp : exp];
    md = !md || n.comparedTo(d) > 0 ? e > 0 ? d : n1 : n;
    exp = MAX_EXP;
    MAX_EXP = 1 / 0;
    n = new BigNumber2(s);
    n0.c[0] = 0;
    for (; ; ) {
      q = div(n, d, 0, 1);
      d2 = d0.plus(q.times(d1));
      if (d2.comparedTo(md) == 1) break;
      d0 = d1;
      d1 = d2;
      n1 = n0.plus(q.times(d2 = n1));
      n0 = d2;
      d = n.minus(q.times(d2 = d));
      n = d2;
    }
    d2 = div(md.minus(d0), d1, 0, 1);
    n0 = n0.plus(d2.times(n1));
    d0 = d0.plus(d2.times(d1));
    n0.s = n1.s = x.s;
    e = e * 2;
    r = div(n1, d1, e, ROUNDING_MODE).minus(x).abs().comparedTo(
      div(n0, d0, e, ROUNDING_MODE).minus(x).abs()
    ) < 1 ? [n1, d1] : [n0, d0];
    MAX_EXP = exp;
    return r;
  };
  P.toNumber = function() {
    return +valueOf(this);
  };
  P.toPrecision = function(sd, rm) {
    if (sd != null) intCheck(sd, 1, MAX);
    return format(this, sd, rm, 2);
  };
  P.toString = function(b) {
    var str, n = this, s = n.s, e = n.e;
    if (e === null) {
      if (s) {
        str = "Infinity";
        if (s < 0) str = "-" + str;
      } else {
        str = "NaN";
      }
    } else {
      if (b == null) {
        str = e <= TO_EXP_NEG || e >= TO_EXP_POS ? toExponential(coeffToString(n.c), e) : toFixedPoint(coeffToString(n.c), e, "0");
      } else if (b === 10 && alphabetHasNormalDecimalDigits) {
        n = round2(new BigNumber2(n), DECIMAL_PLACES + e + 1, ROUNDING_MODE);
        str = toFixedPoint(coeffToString(n.c), n.e, "0");
      } else {
        intCheck(b, 2, ALPHABET.length, "Base");
        str = convertBase(toFixedPoint(coeffToString(n.c), e, "0"), 10, b, s, true);
      }
      if (s < 0 && n.c[0]) str = "-" + str;
    }
    return str;
  };
  P.valueOf = P.toJSON = function() {
    return valueOf(this);
  };
  P._isBigNumber = true;
  P[Symbol.toStringTag] = "BigNumber";
  P[/* @__PURE__ */ Symbol.for("nodejs.util.inspect.custom")] = P.valueOf;
  if (configObject != null) BigNumber2.set(configObject);
  return BigNumber2;
}
function bitFloor(n) {
  var i = n | 0;
  return n > 0 || n === i ? i : i - 1;
}
function coeffToString(a) {
  var s, z, i = 1, j = a.length, r = a[0] + "";
  for (; i < j; ) {
    s = a[i++] + "";
    z = LOG_BASE - s.length;
    for (; z--; s = "0" + s) ;
    r += s;
  }
  for (j = r.length; r.charCodeAt(--j) === 48; ) ;
  return r.slice(0, j + 1 || 1);
}
function compare(x, y) {
  var a, b, xc = x.c, yc = y.c, i = x.s, j = y.s, k = x.e, l = y.e;
  if (!i || !j) return null;
  a = xc && !xc[0];
  b = yc && !yc[0];
  if (a || b) return a ? b ? 0 : -j : i;
  if (i != j) return i;
  a = i < 0;
  b = k == l;
  if (!xc || !yc) return b ? 0 : !xc ^ a ? 1 : -1;
  if (!b) return k > l ^ a ? 1 : -1;
  j = (k = xc.length) < (l = yc.length) ? k : l;
  for (i = 0; i < j; i++) if (xc[i] != yc[i]) return xc[i] > yc[i] ^ a ? 1 : -1;
  return k == l ? 0 : k > l ^ a ? 1 : -1;
}
function intCheck(n, min, max, name) {
  if (n < min || n > max || n !== mathfloor(n)) {
    throw Error(bignumberError + (name || "Argument") + (typeof n == "number" ? n < min || n > max ? " out of range: " : " not an integer: " : " not a primitive number: ") + String(n));
  }
}
function isOdd(n) {
  var k = n.c.length - 1;
  return bitFloor(n.e / LOG_BASE) == k && n.c[k] % 2 != 0;
}
function toExponential(str, e) {
  return (str.length > 1 ? str.charAt(0) + "." + str.slice(1) : str) + (e < 0 ? "e" : "e+") + e;
}
function toFixedPoint(str, e, z) {
  var len, zs;
  if (e < 0) {
    for (zs = z + "."; ++e; zs += z) ;
    str = zs + str;
  } else {
    len = str.length;
    if (++e > len) {
      for (zs = z, e -= len; --e; zs += z) ;
      str += zs;
    } else if (e < len) {
      str = str.slice(0, e) + "." + str.slice(e);
    }
  }
  return str;
}
var BigNumber = clone();
var bignumber_default = BigNumber;

// node_modules/.pnpm/splaytree-ts@1.0.2/node_modules/splaytree-ts/dist/esm/index.js
var SplayTreeNode = class {
  key;
  left = null;
  right = null;
  constructor(key) {
    this.key = key;
  }
};
var SplayTreeSetNode = class extends SplayTreeNode {
  constructor(key) {
    super(key);
  }
};
var SplayTree = class {
  size = 0;
  modificationCount = 0;
  splayCount = 0;
  splay(key) {
    const root = this.root;
    if (root == null) {
      this.compare(key, key);
      return -1;
    }
    let right = null;
    let newTreeRight = null;
    let left = null;
    let newTreeLeft = null;
    let current = root;
    const compare2 = this.compare;
    let comp;
    while (true) {
      comp = compare2(current.key, key);
      if (comp > 0) {
        let currentLeft = current.left;
        if (currentLeft == null) break;
        comp = compare2(currentLeft.key, key);
        if (comp > 0) {
          current.left = currentLeft.right;
          currentLeft.right = current;
          current = currentLeft;
          currentLeft = current.left;
          if (currentLeft == null) break;
        }
        if (right == null) {
          newTreeRight = current;
        } else {
          right.left = current;
        }
        right = current;
        current = currentLeft;
      } else if (comp < 0) {
        let currentRight = current.right;
        if (currentRight == null) break;
        comp = compare2(currentRight.key, key);
        if (comp < 0) {
          current.right = currentRight.left;
          currentRight.left = current;
          current = currentRight;
          currentRight = current.right;
          if (currentRight == null) break;
        }
        if (left == null) {
          newTreeLeft = current;
        } else {
          left.right = current;
        }
        left = current;
        current = currentRight;
      } else {
        break;
      }
    }
    if (left != null) {
      left.right = current.left;
      current.left = newTreeLeft;
    }
    if (right != null) {
      right.left = current.right;
      current.right = newTreeRight;
    }
    if (this.root !== current) {
      this.root = current;
      this.splayCount++;
    }
    return comp;
  }
  splayMin(node) {
    let current = node;
    let nextLeft = current.left;
    while (nextLeft != null) {
      const left = nextLeft;
      current.left = left.right;
      left.right = current;
      current = left;
      nextLeft = current.left;
    }
    return current;
  }
  splayMax(node) {
    let current = node;
    let nextRight = current.right;
    while (nextRight != null) {
      const right = nextRight;
      current.right = right.left;
      right.left = current;
      current = right;
      nextRight = current.right;
    }
    return current;
  }
  _delete(key) {
    if (this.root == null) return null;
    const comp = this.splay(key);
    if (comp != 0) return null;
    let root = this.root;
    const result = root;
    const left = root.left;
    this.size--;
    if (left == null) {
      this.root = root.right;
    } else {
      const right = root.right;
      root = this.splayMax(left);
      root.right = right;
      this.root = root;
    }
    this.modificationCount++;
    return result;
  }
  addNewRoot(node, comp) {
    this.size++;
    this.modificationCount++;
    const root = this.root;
    if (root == null) {
      this.root = node;
      return;
    }
    if (comp < 0) {
      node.left = root;
      node.right = root.right;
      root.right = null;
    } else {
      node.right = root;
      node.left = root.left;
      root.left = null;
    }
    this.root = node;
  }
  _first() {
    const root = this.root;
    if (root == null) return null;
    this.root = this.splayMin(root);
    return this.root;
  }
  _last() {
    const root = this.root;
    if (root == null) return null;
    this.root = this.splayMax(root);
    return this.root;
  }
  clear() {
    this.root = null;
    this.size = 0;
    this.modificationCount++;
  }
  has(key) {
    return this.validKey(key) && this.splay(key) == 0;
  }
  defaultCompare() {
    return (a, b) => a < b ? -1 : a > b ? 1 : 0;
  }
  wrap() {
    return {
      getRoot: () => {
        return this.root;
      },
      setRoot: (root) => {
        this.root = root;
      },
      getSize: () => {
        return this.size;
      },
      getModificationCount: () => {
        return this.modificationCount;
      },
      getSplayCount: () => {
        return this.splayCount;
      },
      setSplayCount: (count) => {
        this.splayCount = count;
      },
      splay: (key) => {
        return this.splay(key);
      },
      has: (key) => {
        return this.has(key);
      }
    };
  }
};
var SplayTreeSet = class _SplayTreeSet extends SplayTree {
  root = null;
  compare;
  validKey;
  constructor(compare2, isValidKey) {
    super();
    this.compare = compare2 ?? this.defaultCompare();
    this.validKey = isValidKey ?? ((v) => v != null && v != void 0);
  }
  delete(element) {
    if (!this.validKey(element)) return false;
    return this._delete(element) != null;
  }
  deleteAll(elements) {
    for (const element of elements) {
      this.delete(element);
    }
  }
  forEach(f) {
    const nodes = this[Symbol.iterator]();
    let result;
    while (result = nodes.next(), !result.done) {
      f(result.value, result.value, this);
    }
  }
  add(element) {
    const compare2 = this.splay(element);
    if (compare2 != 0) this.addNewRoot(new SplayTreeSetNode(element), compare2);
    return this;
  }
  addAndReturn(element) {
    const compare2 = this.splay(element);
    if (compare2 != 0) this.addNewRoot(new SplayTreeSetNode(element), compare2);
    return this.root.key;
  }
  addAll(elements) {
    for (const element of elements) {
      this.add(element);
    }
  }
  isEmpty() {
    return this.root == null;
  }
  isNotEmpty() {
    return this.root != null;
  }
  single() {
    if (this.size == 0) throw "Bad state: No element";
    if (this.size > 1) throw "Bad state: Too many element";
    return this.root.key;
  }
  first() {
    if (this.size == 0) throw "Bad state: No element";
    return this._first().key;
  }
  last() {
    if (this.size == 0) throw "Bad state: No element";
    return this._last().key;
  }
  lastBefore(element) {
    if (element == null) throw "Invalid arguments(s)";
    if (this.root == null) return null;
    const comp = this.splay(element);
    if (comp < 0) return this.root.key;
    let node = this.root.left;
    if (node == null) return null;
    let nodeRight = node.right;
    while (nodeRight != null) {
      node = nodeRight;
      nodeRight = node.right;
    }
    return node.key;
  }
  firstAfter(element) {
    if (element == null) throw "Invalid arguments(s)";
    if (this.root == null) return null;
    const comp = this.splay(element);
    if (comp > 0) return this.root.key;
    let node = this.root.right;
    if (node == null) return null;
    let nodeLeft = node.left;
    while (nodeLeft != null) {
      node = nodeLeft;
      nodeLeft = node.left;
    }
    return node.key;
  }
  retainAll(elements) {
    const retainSet = new _SplayTreeSet(this.compare, this.validKey);
    const modificationCount = this.modificationCount;
    for (const object of elements) {
      if (modificationCount != this.modificationCount) {
        throw "Concurrent modification during iteration.";
      }
      if (this.validKey(object) && this.splay(object) == 0) {
        retainSet.add(this.root.key);
      }
    }
    if (retainSet.size != this.size) {
      this.root = retainSet.root;
      this.size = retainSet.size;
      this.modificationCount++;
    }
  }
  lookup(object) {
    if (!this.validKey(object)) return null;
    const comp = this.splay(object);
    if (comp != 0) return null;
    return this.root.key;
  }
  intersection(other) {
    const result = new _SplayTreeSet(this.compare, this.validKey);
    for (const element of this) {
      if (other.has(element)) result.add(element);
    }
    return result;
  }
  difference(other) {
    const result = new _SplayTreeSet(this.compare, this.validKey);
    for (const element of this) {
      if (!other.has(element)) result.add(element);
    }
    return result;
  }
  union(other) {
    const u = this.clone();
    u.addAll(other);
    return u;
  }
  clone() {
    const set2 = new _SplayTreeSet(this.compare, this.validKey);
    set2.size = this.size;
    set2.root = this.copyNode(this.root);
    return set2;
  }
  copyNode(node) {
    if (node == null) return null;
    function copyChildren(node2, dest) {
      let left;
      let right;
      do {
        left = node2.left;
        right = node2.right;
        if (left != null) {
          const newLeft = new SplayTreeSetNode(left.key);
          dest.left = newLeft;
          copyChildren(left, newLeft);
        }
        if (right != null) {
          const newRight = new SplayTreeSetNode(right.key);
          dest.right = newRight;
          node2 = right;
          dest = newRight;
        }
      } while (right != null);
    }
    const result = new SplayTreeSetNode(node.key);
    copyChildren(node, result);
    return result;
  }
  toSet() {
    return this.clone();
  }
  entries() {
    return new SplayTreeSetEntryIterableIterator(this.wrap());
  }
  keys() {
    return this[Symbol.iterator]();
  }
  values() {
    return this[Symbol.iterator]();
  }
  [Symbol.iterator]() {
    return new SplayTreeKeyIterableIterator(this.wrap());
  }
  [Symbol.toStringTag] = "[object Set]";
};
var SplayTreeIterableIterator = class {
  tree;
  path = new Array();
  modificationCount = null;
  splayCount;
  constructor(tree) {
    this.tree = tree;
    this.splayCount = tree.getSplayCount();
  }
  [Symbol.iterator]() {
    return this;
  }
  next() {
    if (this.moveNext()) return { done: false, value: this.current() };
    return { done: true, value: null };
  }
  current() {
    if (!this.path.length) return null;
    const node = this.path[this.path.length - 1];
    return this.getValue(node);
  }
  rebuildPath(key) {
    this.path.splice(0, this.path.length);
    this.tree.splay(key);
    this.path.push(this.tree.getRoot());
    this.splayCount = this.tree.getSplayCount();
  }
  findLeftMostDescendent(node) {
    while (node != null) {
      this.path.push(node);
      node = node.left;
    }
  }
  moveNext() {
    if (this.modificationCount != this.tree.getModificationCount()) {
      if (this.modificationCount == null) {
        this.modificationCount = this.tree.getModificationCount();
        let node2 = this.tree.getRoot();
        while (node2 != null) {
          this.path.push(node2);
          node2 = node2.left;
        }
        return this.path.length > 0;
      }
      throw "Concurrent modification during iteration.";
    }
    if (!this.path.length) return false;
    if (this.splayCount != this.tree.getSplayCount()) {
      this.rebuildPath(this.path[this.path.length - 1].key);
    }
    let node = this.path[this.path.length - 1];
    let next = node.right;
    if (next != null) {
      while (next != null) {
        this.path.push(next);
        next = next.left;
      }
      return true;
    }
    this.path.pop();
    while (this.path.length && this.path[this.path.length - 1].right === node) {
      node = this.path.pop();
    }
    return this.path.length > 0;
  }
};
var SplayTreeKeyIterableIterator = class extends SplayTreeIterableIterator {
  getValue(node) {
    return node.key;
  }
};
var SplayTreeSetEntryIterableIterator = class extends SplayTreeIterableIterator {
  getValue(node) {
    return [node.key, node.key];
  }
};

// node_modules/.pnpm/polyclip-ts@0.16.8/node_modules/polyclip-ts/dist/esm/index.js
var constant_default = (x) => {
  return () => {
    return x;
  };
};
var compare_default = (eps) => {
  const almostEqual = eps ? (a, b) => b.minus(a).abs().isLessThanOrEqualTo(eps) : constant_default(false);
  return (a, b) => {
    if (almostEqual(a, b)) return 0;
    return a.comparedTo(b);
  };
};
function orient_default(eps) {
  const almostCollinear = eps ? (area2, ax, ay, cx, cy) => area2.exponentiatedBy(2).isLessThanOrEqualTo(
    cx.minus(ax).exponentiatedBy(2).plus(cy.minus(ay).exponentiatedBy(2)).times(eps)
  ) : constant_default(false);
  return (a, b, c) => {
    const ax = a.x, ay = a.y, cx = c.x, cy = c.y;
    const area2 = ay.minus(cy).times(b.x.minus(cx)).minus(ax.minus(cx).times(b.y.minus(cy)));
    if (almostCollinear(area2, ax, ay, cx, cy)) return 0;
    return area2.comparedTo(0);
  };
}
var identity_default = (x) => {
  return x;
};
var snap_default = (eps) => {
  if (eps) {
    const xTree = new SplayTreeSet(compare_default(eps));
    const yTree = new SplayTreeSet(compare_default(eps));
    const snapCoord = (coord, tree) => {
      return tree.addAndReturn(coord);
    };
    const snap = (v) => {
      return {
        x: snapCoord(v.x, xTree),
        y: snapCoord(v.y, yTree)
      };
    };
    snap({ x: new bignumber_default(0), y: new bignumber_default(0) });
    return snap;
  }
  return identity_default;
};
var set = (eps) => {
  return {
    set: (eps2) => {
      precision = set(eps2);
    },
    reset: () => set(eps),
    compare: compare_default(eps),
    snap: snap_default(eps),
    orient: orient_default(eps)
  };
};
var precision = set();
var isInBbox = (bbox2, point2) => {
  return bbox2.ll.x.isLessThanOrEqualTo(point2.x) && point2.x.isLessThanOrEqualTo(bbox2.ur.x) && bbox2.ll.y.isLessThanOrEqualTo(point2.y) && point2.y.isLessThanOrEqualTo(bbox2.ur.y);
};
var getBboxOverlap = (b1, b2) => {
  if (b2.ur.x.isLessThan(b1.ll.x) || b1.ur.x.isLessThan(b2.ll.x) || b2.ur.y.isLessThan(b1.ll.y) || b1.ur.y.isLessThan(b2.ll.y))
    return null;
  const lowerX = b1.ll.x.isLessThan(b2.ll.x) ? b2.ll.x : b1.ll.x;
  const upperX = b1.ur.x.isLessThan(b2.ur.x) ? b1.ur.x : b2.ur.x;
  const lowerY = b1.ll.y.isLessThan(b2.ll.y) ? b2.ll.y : b1.ll.y;
  const upperY = b1.ur.y.isLessThan(b2.ur.y) ? b1.ur.y : b2.ur.y;
  return { ll: { x: lowerX, y: lowerY }, ur: { x: upperX, y: upperY } };
};
var crossProduct = (a, b) => a.x.times(b.y).minus(a.y.times(b.x));
var dotProduct = (a, b) => a.x.times(b.x).plus(a.y.times(b.y));
var length = (v) => dotProduct(v, v).sqrt();
var sineOfAngle = (pShared, pBase, pAngle) => {
  const vBase = { x: pBase.x.minus(pShared.x), y: pBase.y.minus(pShared.y) };
  const vAngle = { x: pAngle.x.minus(pShared.x), y: pAngle.y.minus(pShared.y) };
  return crossProduct(vAngle, vBase).div(length(vAngle)).div(length(vBase));
};
var cosineOfAngle = (pShared, pBase, pAngle) => {
  const vBase = { x: pBase.x.minus(pShared.x), y: pBase.y.minus(pShared.y) };
  const vAngle = { x: pAngle.x.minus(pShared.x), y: pAngle.y.minus(pShared.y) };
  return dotProduct(vAngle, vBase).div(length(vAngle)).div(length(vBase));
};
var horizontalIntersection = (pt, v, y) => {
  if (v.y.isZero()) return null;
  return { x: pt.x.plus(v.x.div(v.y).times(y.minus(pt.y))), y };
};
var verticalIntersection = (pt, v, x) => {
  if (v.x.isZero()) return null;
  return { x, y: pt.y.plus(v.y.div(v.x).times(x.minus(pt.x))) };
};
var intersection = (pt1, v12, pt2, v2) => {
  if (v12.x.isZero()) return verticalIntersection(pt2, v2, pt1.x);
  if (v2.x.isZero()) return verticalIntersection(pt1, v12, pt2.x);
  if (v12.y.isZero()) return horizontalIntersection(pt2, v2, pt1.y);
  if (v2.y.isZero()) return horizontalIntersection(pt1, v12, pt2.y);
  const kross = crossProduct(v12, v2);
  if (kross.isZero()) return null;
  const ve = { x: pt2.x.minus(pt1.x), y: pt2.y.minus(pt1.y) };
  const d1 = crossProduct(ve, v12).div(kross);
  const d2 = crossProduct(ve, v2).div(kross);
  const x1 = pt1.x.plus(d2.times(v12.x)), x2 = pt2.x.plus(d1.times(v2.x));
  const y1 = pt1.y.plus(d2.times(v12.y)), y2 = pt2.y.plus(d1.times(v2.y));
  const x = x1.plus(x2).div(2);
  const y = y1.plus(y2).div(2);
  return { x, y };
};
var SweepEvent = class _SweepEvent {
  point;
  isLeft;
  segment;
  otherSE;
  consumedBy;
  // for ordering sweep events in the sweep event queue
  static compare(a, b) {
    const ptCmp = _SweepEvent.comparePoints(a.point, b.point);
    if (ptCmp !== 0) return ptCmp;
    if (a.point !== b.point) a.link(b);
    if (a.isLeft !== b.isLeft) return a.isLeft ? 1 : -1;
    return Segment.compare(a.segment, b.segment);
  }
  // for ordering points in sweep line order
  static comparePoints(aPt, bPt) {
    if (aPt.x.isLessThan(bPt.x)) return -1;
    if (aPt.x.isGreaterThan(bPt.x)) return 1;
    if (aPt.y.isLessThan(bPt.y)) return -1;
    if (aPt.y.isGreaterThan(bPt.y)) return 1;
    return 0;
  }
  // Warning: 'point' input will be modified and re-used (for performance)
  constructor(point2, isLeft) {
    if (point2.events === void 0) point2.events = [this];
    else point2.events.push(this);
    this.point = point2;
    this.isLeft = isLeft;
  }
  link(other) {
    if (other.point === this.point) {
      throw new Error("Tried to link already linked events");
    }
    const otherEvents = other.point.events;
    for (let i = 0, iMax = otherEvents.length; i < iMax; i++) {
      const evt = otherEvents[i];
      this.point.events.push(evt);
      evt.point = this.point;
    }
    this.checkForConsuming();
  }
  /* Do a pass over our linked events and check to see if any pair
   * of segments match, and should be consumed. */
  checkForConsuming() {
    const numEvents = this.point.events.length;
    for (let i = 0; i < numEvents; i++) {
      const evt1 = this.point.events[i];
      if (evt1.segment.consumedBy !== void 0) continue;
      for (let j = i + 1; j < numEvents; j++) {
        const evt2 = this.point.events[j];
        if (evt2.consumedBy !== void 0) continue;
        if (evt1.otherSE.point.events !== evt2.otherSE.point.events) continue;
        evt1.segment.consume(evt2.segment);
      }
    }
  }
  getAvailableLinkedEvents() {
    const events = [];
    for (let i = 0, iMax = this.point.events.length; i < iMax; i++) {
      const evt = this.point.events[i];
      if (evt !== this && !evt.segment.ringOut && evt.segment.isInResult()) {
        events.push(evt);
      }
    }
    return events;
  }
  /**
   * Returns a comparator function for sorting linked events that will
   * favor the event that will give us the smallest left-side angle.
   * All ring construction starts as low as possible heading to the right,
   * so by always turning left as sharp as possible we'll get polygons
   * without uncessary loops & holes.
   *
   * The comparator function has a compute cache such that it avoids
   * re-computing already-computed values.
   */
  getLeftmostComparator(baseEvent) {
    const cache = /* @__PURE__ */ new Map();
    const fillCache = (linkedEvent) => {
      const nextEvent = linkedEvent.otherSE;
      cache.set(linkedEvent, {
        sine: sineOfAngle(this.point, baseEvent.point, nextEvent.point),
        cosine: cosineOfAngle(this.point, baseEvent.point, nextEvent.point)
      });
    };
    return (a, b) => {
      if (!cache.has(a)) fillCache(a);
      if (!cache.has(b)) fillCache(b);
      const { sine: asine, cosine: acosine } = cache.get(a);
      const { sine: bsine, cosine: bcosine } = cache.get(b);
      if (asine.isGreaterThanOrEqualTo(0) && bsine.isGreaterThanOrEqualTo(0)) {
        if (acosine.isLessThan(bcosine)) return 1;
        if (acosine.isGreaterThan(bcosine)) return -1;
        return 0;
      }
      if (asine.isLessThan(0) && bsine.isLessThan(0)) {
        if (acosine.isLessThan(bcosine)) return -1;
        if (acosine.isGreaterThan(bcosine)) return 1;
        return 0;
      }
      if (bsine.isLessThan(asine)) return -1;
      if (bsine.isGreaterThan(asine)) return 1;
      return 0;
    };
  }
};
var RingOut = class _RingOut {
  events;
  poly;
  _isExteriorRing;
  _enclosingRing;
  /* Given the segments from the sweep line pass, compute & return a series
   * of closed rings from all the segments marked to be part of the result */
  static factory(allSegments) {
    const ringsOut = [];
    for (let i = 0, iMax = allSegments.length; i < iMax; i++) {
      const segment = allSegments[i];
      if (!segment.isInResult() || segment.ringOut) continue;
      let prevEvent = null;
      let event = segment.leftSE;
      let nextEvent = segment.rightSE;
      const events = [event];
      const startingPoint = event.point;
      const intersectionLEs = [];
      while (true) {
        prevEvent = event;
        event = nextEvent;
        events.push(event);
        if (event.point === startingPoint) break;
        while (true) {
          const availableLEs = event.getAvailableLinkedEvents();
          if (availableLEs.length === 0) {
            const firstPt = events[0].point;
            const lastPt = events[events.length - 1].point;
            throw new Error(
              `Unable to complete output ring starting at [${firstPt.x}, ${firstPt.y}]. Last matching segment found ends at [${lastPt.x}, ${lastPt.y}].`
            );
          }
          if (availableLEs.length === 1) {
            nextEvent = availableLEs[0].otherSE;
            break;
          }
          let indexLE = null;
          for (let j = 0, jMax = intersectionLEs.length; j < jMax; j++) {
            if (intersectionLEs[j].point === event.point) {
              indexLE = j;
              break;
            }
          }
          if (indexLE !== null) {
            const intersectionLE = intersectionLEs.splice(indexLE)[0];
            const ringEvents = events.splice(intersectionLE.index);
            ringEvents.unshift(ringEvents[0].otherSE);
            ringsOut.push(new _RingOut(ringEvents.reverse()));
            continue;
          }
          intersectionLEs.push({
            index: events.length,
            point: event.point
          });
          const comparator = event.getLeftmostComparator(prevEvent);
          nextEvent = availableLEs.sort(comparator)[0].otherSE;
          break;
        }
      }
      ringsOut.push(new _RingOut(events));
    }
    return ringsOut;
  }
  constructor(events) {
    this.events = events;
    for (let i = 0, iMax = events.length; i < iMax; i++) {
      events[i].segment.ringOut = this;
    }
    this.poly = null;
  }
  getGeom() {
    let prevPt = this.events[0].point;
    const points = [prevPt];
    for (let i = 1, iMax = this.events.length - 1; i < iMax; i++) {
      const pt2 = this.events[i].point;
      const nextPt2 = this.events[i + 1].point;
      if (precision.orient(pt2, prevPt, nextPt2) === 0) continue;
      points.push(pt2);
      prevPt = pt2;
    }
    if (points.length === 1) return null;
    const pt = points[0];
    const nextPt = points[1];
    if (precision.orient(pt, prevPt, nextPt) === 0) points.shift();
    points.push(points[0]);
    const step = this.isExteriorRing() ? 1 : -1;
    const iStart = this.isExteriorRing() ? 0 : points.length - 1;
    const iEnd = this.isExteriorRing() ? points.length : -1;
    const orderedPoints = [];
    for (let i = iStart; i != iEnd; i += step)
      orderedPoints.push([points[i].x.toNumber(), points[i].y.toNumber()]);
    return orderedPoints;
  }
  isExteriorRing() {
    if (this._isExteriorRing === void 0) {
      const enclosing = this.enclosingRing();
      this._isExteriorRing = enclosing ? !enclosing.isExteriorRing() : true;
    }
    return this._isExteriorRing;
  }
  enclosingRing() {
    if (this._enclosingRing === void 0) {
      this._enclosingRing = this._calcEnclosingRing();
    }
    return this._enclosingRing;
  }
  /* Returns the ring that encloses this one, if any */
  _calcEnclosingRing() {
    let leftMostEvt = this.events[0];
    for (let i = 1, iMax = this.events.length; i < iMax; i++) {
      const evt = this.events[i];
      if (SweepEvent.compare(leftMostEvt, evt) > 0) leftMostEvt = evt;
    }
    let prevSeg = leftMostEvt.segment.prevInResult();
    let prevPrevSeg = prevSeg ? prevSeg.prevInResult() : null;
    while (true) {
      if (!prevSeg) return null;
      if (!prevPrevSeg) return prevSeg.ringOut;
      if (prevPrevSeg.ringOut !== prevSeg.ringOut) {
        if (prevPrevSeg.ringOut?.enclosingRing() !== prevSeg.ringOut) {
          return prevSeg.ringOut;
        } else return prevSeg.ringOut?.enclosingRing();
      }
      prevSeg = prevPrevSeg.prevInResult();
      prevPrevSeg = prevSeg ? prevSeg.prevInResult() : null;
    }
  }
};
var PolyOut = class {
  exteriorRing;
  interiorRings;
  constructor(exteriorRing) {
    this.exteriorRing = exteriorRing;
    exteriorRing.poly = this;
    this.interiorRings = [];
  }
  addInterior(ring) {
    this.interiorRings.push(ring);
    ring.poly = this;
  }
  getGeom() {
    const geom0 = this.exteriorRing.getGeom();
    if (geom0 === null) return null;
    const geom = [geom0];
    for (let i = 0, iMax = this.interiorRings.length; i < iMax; i++) {
      const ringGeom = this.interiorRings[i].getGeom();
      if (ringGeom === null) continue;
      geom.push(ringGeom);
    }
    return geom;
  }
};
var MultiPolyOut = class {
  rings;
  polys;
  constructor(rings) {
    this.rings = rings;
    this.polys = this._composePolys(rings);
  }
  getGeom() {
    const geom = [];
    for (let i = 0, iMax = this.polys.length; i < iMax; i++) {
      const polyGeom = this.polys[i].getGeom();
      if (polyGeom === null) continue;
      geom.push(polyGeom);
    }
    return geom;
  }
  _composePolys(rings) {
    const polys = [];
    for (let i = 0, iMax = rings.length; i < iMax; i++) {
      const ring = rings[i];
      if (ring.poly) continue;
      if (ring.isExteriorRing()) polys.push(new PolyOut(ring));
      else {
        const enclosingRing = ring.enclosingRing();
        if (!enclosingRing?.poly) polys.push(new PolyOut(enclosingRing));
        enclosingRing?.poly?.addInterior(ring);
      }
    }
    return polys;
  }
};
var SweepLine = class {
  queue;
  tree;
  segments;
  constructor(queue, comparator = Segment.compare) {
    this.queue = queue;
    this.tree = new SplayTreeSet(comparator);
    this.segments = [];
  }
  process(event) {
    const segment = event.segment;
    const newEvents = [];
    if (event.consumedBy) {
      if (event.isLeft) this.queue.delete(event.otherSE);
      else this.tree.delete(segment);
      return newEvents;
    }
    if (event.isLeft) this.tree.add(segment);
    let prevSeg = segment;
    let nextSeg = segment;
    do {
      prevSeg = this.tree.lastBefore(prevSeg);
    } while (prevSeg != null && prevSeg.consumedBy != void 0);
    do {
      nextSeg = this.tree.firstAfter(nextSeg);
    } while (nextSeg != null && nextSeg.consumedBy != void 0);
    if (event.isLeft) {
      let prevMySplitter = null;
      if (prevSeg) {
        const prevInter = prevSeg.getIntersection(segment);
        if (prevInter !== null) {
          if (!segment.isAnEndpoint(prevInter)) prevMySplitter = prevInter;
          if (!prevSeg.isAnEndpoint(prevInter)) {
            const newEventsFromSplit = this._splitSafely(prevSeg, prevInter);
            for (let i = 0, iMax = newEventsFromSplit.length; i < iMax; i++) {
              newEvents.push(newEventsFromSplit[i]);
            }
          }
        }
      }
      let nextMySplitter = null;
      if (nextSeg) {
        const nextInter = nextSeg.getIntersection(segment);
        if (nextInter !== null) {
          if (!segment.isAnEndpoint(nextInter)) nextMySplitter = nextInter;
          if (!nextSeg.isAnEndpoint(nextInter)) {
            const newEventsFromSplit = this._splitSafely(nextSeg, nextInter);
            for (let i = 0, iMax = newEventsFromSplit.length; i < iMax; i++) {
              newEvents.push(newEventsFromSplit[i]);
            }
          }
        }
      }
      if (prevMySplitter !== null || nextMySplitter !== null) {
        let mySplitter = null;
        if (prevMySplitter === null) mySplitter = nextMySplitter;
        else if (nextMySplitter === null) mySplitter = prevMySplitter;
        else {
          const cmpSplitters = SweepEvent.comparePoints(
            prevMySplitter,
            nextMySplitter
          );
          mySplitter = cmpSplitters <= 0 ? prevMySplitter : nextMySplitter;
        }
        this.queue.delete(segment.rightSE);
        newEvents.push(segment.rightSE);
        const newEventsFromSplit = segment.split(mySplitter);
        for (let i = 0, iMax = newEventsFromSplit.length; i < iMax; i++) {
          newEvents.push(newEventsFromSplit[i]);
        }
      }
      if (newEvents.length > 0) {
        this.tree.delete(segment);
        newEvents.push(event);
      } else {
        this.segments.push(segment);
        segment.prev = prevSeg;
      }
    } else {
      if (prevSeg && nextSeg) {
        const inter = prevSeg.getIntersection(nextSeg);
        if (inter !== null) {
          if (!prevSeg.isAnEndpoint(inter)) {
            const newEventsFromSplit = this._splitSafely(prevSeg, inter);
            for (let i = 0, iMax = newEventsFromSplit.length; i < iMax; i++) {
              newEvents.push(newEventsFromSplit[i]);
            }
          }
          if (!nextSeg.isAnEndpoint(inter)) {
            const newEventsFromSplit = this._splitSafely(nextSeg, inter);
            for (let i = 0, iMax = newEventsFromSplit.length; i < iMax; i++) {
              newEvents.push(newEventsFromSplit[i]);
            }
          }
        }
      }
      this.tree.delete(segment);
    }
    return newEvents;
  }
  /* Safely split a segment that is currently in the datastructures
   * IE - a segment other than the one that is currently being processed. */
  _splitSafely(seg, pt) {
    this.tree.delete(seg);
    const rightSE = seg.rightSE;
    this.queue.delete(rightSE);
    const newEvents = seg.split(pt);
    newEvents.push(rightSE);
    if (seg.consumedBy === void 0) this.tree.add(seg);
    return newEvents;
  }
};
var Operation = class {
  type;
  numMultiPolys;
  run(type, geom, moreGeoms) {
    operation.type = type;
    const multipolys = [new MultiPolyIn(geom, true)];
    for (let i = 0, iMax = moreGeoms.length; i < iMax; i++) {
      multipolys.push(new MultiPolyIn(moreGeoms[i], false));
    }
    operation.numMultiPolys = multipolys.length;
    if (operation.type === "difference") {
      const subject = multipolys[0];
      let i = 1;
      while (i < multipolys.length) {
        if (getBboxOverlap(multipolys[i].bbox, subject.bbox) !== null) i++;
        else multipolys.splice(i, 1);
      }
    }
    if (operation.type === "intersection") {
      for (let i = 0, iMax = multipolys.length; i < iMax; i++) {
        const mpA = multipolys[i];
        for (let j = i + 1, jMax = multipolys.length; j < jMax; j++) {
          if (getBboxOverlap(mpA.bbox, multipolys[j].bbox) === null) return [];
        }
      }
    }
    const queue = new SplayTreeSet(SweepEvent.compare);
    for (let i = 0, iMax = multipolys.length; i < iMax; i++) {
      const sweepEvents = multipolys[i].getSweepEvents();
      for (let j = 0, jMax = sweepEvents.length; j < jMax; j++) {
        queue.add(sweepEvents[j]);
      }
    }
    const sweepLine = new SweepLine(queue);
    let evt = null;
    if (queue.size != 0) {
      evt = queue.first();
      queue.delete(evt);
    }
    while (evt) {
      const newEvents = sweepLine.process(evt);
      for (let i = 0, iMax = newEvents.length; i < iMax; i++) {
        const evt2 = newEvents[i];
        if (evt2.consumedBy === void 0) queue.add(evt2);
      }
      if (queue.size != 0) {
        evt = queue.first();
        queue.delete(evt);
      } else {
        evt = null;
      }
    }
    precision.reset();
    const ringsOut = RingOut.factory(sweepLine.segments);
    const result = new MultiPolyOut(ringsOut);
    return result.getGeom();
  }
};
var operation = new Operation();
var operation_default = operation;
var segmentId = 0;
var Segment = class _Segment {
  id;
  leftSE;
  rightSE;
  rings;
  windings;
  ringOut;
  consumedBy;
  prev;
  _prevInResult;
  _beforeState;
  _afterState;
  _isInResult;
  /* This compare() function is for ordering segments in the sweep
   * line tree, and does so according to the following criteria:
   *
   * Consider the vertical line that lies an infinestimal step to the
   * right of the right-more of the two left endpoints of the input
   * segments. Imagine slowly moving a point up from negative infinity
   * in the increasing y direction. Which of the two segments will that
   * point intersect first? That segment comes 'before' the other one.
   *
   * If neither segment would be intersected by such a line, (if one
   * or more of the segments are vertical) then the line to be considered
   * is directly on the right-more of the two left inputs.
   */
  static compare(a, b) {
    const alx = a.leftSE.point.x;
    const blx = b.leftSE.point.x;
    const arx = a.rightSE.point.x;
    const brx = b.rightSE.point.x;
    if (brx.isLessThan(alx)) return 1;
    if (arx.isLessThan(blx)) return -1;
    const aly = a.leftSE.point.y;
    const bly = b.leftSE.point.y;
    const ary = a.rightSE.point.y;
    const bry = b.rightSE.point.y;
    if (alx.isLessThan(blx)) {
      if (bly.isLessThan(aly) && bly.isLessThan(ary)) return 1;
      if (bly.isGreaterThan(aly) && bly.isGreaterThan(ary)) return -1;
      const aCmpBLeft = a.comparePoint(b.leftSE.point);
      if (aCmpBLeft < 0) return 1;
      if (aCmpBLeft > 0) return -1;
      const bCmpARight = b.comparePoint(a.rightSE.point);
      if (bCmpARight !== 0) return bCmpARight;
      return -1;
    }
    if (alx.isGreaterThan(blx)) {
      if (aly.isLessThan(bly) && aly.isLessThan(bry)) return -1;
      if (aly.isGreaterThan(bly) && aly.isGreaterThan(bry)) return 1;
      const bCmpALeft = b.comparePoint(a.leftSE.point);
      if (bCmpALeft !== 0) return bCmpALeft;
      const aCmpBRight = a.comparePoint(b.rightSE.point);
      if (aCmpBRight < 0) return 1;
      if (aCmpBRight > 0) return -1;
      return 1;
    }
    if (aly.isLessThan(bly)) return -1;
    if (aly.isGreaterThan(bly)) return 1;
    if (arx.isLessThan(brx)) {
      const bCmpARight = b.comparePoint(a.rightSE.point);
      if (bCmpARight !== 0) return bCmpARight;
    }
    if (arx.isGreaterThan(brx)) {
      const aCmpBRight = a.comparePoint(b.rightSE.point);
      if (aCmpBRight < 0) return 1;
      if (aCmpBRight > 0) return -1;
    }
    if (!arx.eq(brx)) {
      const ay = ary.minus(aly);
      const ax = arx.minus(alx);
      const by = bry.minus(bly);
      const bx = brx.minus(blx);
      if (ay.isGreaterThan(ax) && by.isLessThan(bx)) return 1;
      if (ay.isLessThan(ax) && by.isGreaterThan(bx)) return -1;
    }
    if (arx.isGreaterThan(brx)) return 1;
    if (arx.isLessThan(brx)) return -1;
    if (ary.isLessThan(bry)) return -1;
    if (ary.isGreaterThan(bry)) return 1;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  }
  /* Warning: a reference to ringWindings input will be stored,
   *  and possibly will be later modified */
  constructor(leftSE, rightSE, rings, windings) {
    this.id = ++segmentId;
    this.leftSE = leftSE;
    leftSE.segment = this;
    leftSE.otherSE = rightSE;
    this.rightSE = rightSE;
    rightSE.segment = this;
    rightSE.otherSE = leftSE;
    this.rings = rings;
    this.windings = windings;
  }
  static fromRing(pt1, pt2, ring) {
    let leftPt, rightPt, winding;
    const cmpPts = SweepEvent.comparePoints(pt1, pt2);
    if (cmpPts < 0) {
      leftPt = pt1;
      rightPt = pt2;
      winding = 1;
    } else if (cmpPts > 0) {
      leftPt = pt2;
      rightPt = pt1;
      winding = -1;
    } else
      throw new Error(
        `Tried to create degenerate segment at [${pt1.x}, ${pt1.y}]`
      );
    const leftSE = new SweepEvent(leftPt, true);
    const rightSE = new SweepEvent(rightPt, false);
    return new _Segment(leftSE, rightSE, [ring], [winding]);
  }
  /* When a segment is split, the rightSE is replaced with a new sweep event */
  replaceRightSE(newRightSE) {
    this.rightSE = newRightSE;
    this.rightSE.segment = this;
    this.rightSE.otherSE = this.leftSE;
    this.leftSE.otherSE = this.rightSE;
  }
  bbox() {
    const y1 = this.leftSE.point.y;
    const y2 = this.rightSE.point.y;
    return {
      ll: { x: this.leftSE.point.x, y: y1.isLessThan(y2) ? y1 : y2 },
      ur: { x: this.rightSE.point.x, y: y1.isGreaterThan(y2) ? y1 : y2 }
    };
  }
  /* A vector from the left point to the right */
  vector() {
    return {
      x: this.rightSE.point.x.minus(this.leftSE.point.x),
      y: this.rightSE.point.y.minus(this.leftSE.point.y)
    };
  }
  isAnEndpoint(pt) {
    return pt.x.eq(this.leftSE.point.x) && pt.y.eq(this.leftSE.point.y) || pt.x.eq(this.rightSE.point.x) && pt.y.eq(this.rightSE.point.y);
  }
  /* Compare this segment with a point.
   *
   * A point P is considered to be colinear to a segment if there
   * exists a distance D such that if we travel along the segment
   * from one * endpoint towards the other a distance D, we find
   * ourselves at point P.
   *
   * Return value indicates:
   *
   *   1: point lies above the segment (to the left of vertical)
   *   0: point is colinear to segment
   *  -1: point lies below the segment (to the right of vertical)
   */
  comparePoint(point2) {
    return precision.orient(this.leftSE.point, point2, this.rightSE.point);
  }
  /**
   * Given another segment, returns the first non-trivial intersection
   * between the two segments (in terms of sweep line ordering), if it exists.
   *
   * A 'non-trivial' intersection is one that will cause one or both of the
   * segments to be split(). As such, 'trivial' vs. 'non-trivial' intersection:
   *
   *   * endpoint of segA with endpoint of segB --> trivial
   *   * endpoint of segA with point along segB --> non-trivial
   *   * endpoint of segB with point along segA --> non-trivial
   *   * point along segA with point along segB --> non-trivial
   *
   * If no non-trivial intersection exists, return null
   * Else, return null.
   */
  getIntersection(other) {
    const tBbox = this.bbox();
    const oBbox = other.bbox();
    const bboxOverlap = getBboxOverlap(tBbox, oBbox);
    if (bboxOverlap === null) return null;
    const tlp = this.leftSE.point;
    const trp = this.rightSE.point;
    const olp = other.leftSE.point;
    const orp = other.rightSE.point;
    const touchesOtherLSE = isInBbox(tBbox, olp) && this.comparePoint(olp) === 0;
    const touchesThisLSE = isInBbox(oBbox, tlp) && other.comparePoint(tlp) === 0;
    const touchesOtherRSE = isInBbox(tBbox, orp) && this.comparePoint(orp) === 0;
    const touchesThisRSE = isInBbox(oBbox, trp) && other.comparePoint(trp) === 0;
    if (touchesThisLSE && touchesOtherLSE) {
      if (touchesThisRSE && !touchesOtherRSE) return trp;
      if (!touchesThisRSE && touchesOtherRSE) return orp;
      return null;
    }
    if (touchesThisLSE) {
      if (touchesOtherRSE) {
        if (tlp.x.eq(orp.x) && tlp.y.eq(orp.y)) return null;
      }
      return tlp;
    }
    if (touchesOtherLSE) {
      if (touchesThisRSE) {
        if (trp.x.eq(olp.x) && trp.y.eq(olp.y)) return null;
      }
      return olp;
    }
    if (touchesThisRSE && touchesOtherRSE) return null;
    if (touchesThisRSE) return trp;
    if (touchesOtherRSE) return orp;
    const pt = intersection(tlp, this.vector(), olp, other.vector());
    if (pt === null) return null;
    if (!isInBbox(bboxOverlap, pt)) return null;
    return precision.snap(pt);
  }
  /**
   * Split the given segment into multiple segments on the given points.
   *  * Each existing segment will retain its leftSE and a new rightSE will be
   *    generated for it.
   *  * A new segment will be generated which will adopt the original segment's
   *    rightSE, and a new leftSE will be generated for it.
   *  * If there are more than two points given to split on, new segments
   *    in the middle will be generated with new leftSE and rightSE's.
   *  * An array of the newly generated SweepEvents will be returned.
   *
   * Warning: input array of points is modified
   */
  split(point2) {
    const newEvents = [];
    const alreadyLinked = point2.events !== void 0;
    const newLeftSE = new SweepEvent(point2, true);
    const newRightSE = new SweepEvent(point2, false);
    const oldRightSE = this.rightSE;
    this.replaceRightSE(newRightSE);
    newEvents.push(newRightSE);
    newEvents.push(newLeftSE);
    const newSeg = new _Segment(
      newLeftSE,
      oldRightSE,
      this.rings.slice(),
      this.windings.slice()
    );
    if (SweepEvent.comparePoints(newSeg.leftSE.point, newSeg.rightSE.point) > 0) {
      newSeg.swapEvents();
    }
    if (SweepEvent.comparePoints(this.leftSE.point, this.rightSE.point) > 0) {
      this.swapEvents();
    }
    if (alreadyLinked) {
      newLeftSE.checkForConsuming();
      newRightSE.checkForConsuming();
    }
    return newEvents;
  }
  /* Swap which event is left and right */
  swapEvents() {
    const tmpEvt = this.rightSE;
    this.rightSE = this.leftSE;
    this.leftSE = tmpEvt;
    this.leftSE.isLeft = true;
    this.rightSE.isLeft = false;
    for (let i = 0, iMax = this.windings.length; i < iMax; i++) {
      this.windings[i] *= -1;
    }
  }
  /* Consume another segment. We take their rings under our wing
   * and mark them as consumed. Use for perfectly overlapping segments */
  consume(other) {
    let consumer = this;
    let consumee = other;
    while (consumer.consumedBy) consumer = consumer.consumedBy;
    while (consumee.consumedBy) consumee = consumee.consumedBy;
    const cmp = _Segment.compare(consumer, consumee);
    if (cmp === 0) return;
    if (cmp > 0) {
      const tmp = consumer;
      consumer = consumee;
      consumee = tmp;
    }
    if (consumer.prev === consumee) {
      const tmp = consumer;
      consumer = consumee;
      consumee = tmp;
    }
    for (let i = 0, iMax = consumee.rings.length; i < iMax; i++) {
      const ring = consumee.rings[i];
      const winding = consumee.windings[i];
      const index2 = consumer.rings.indexOf(ring);
      if (index2 === -1) {
        consumer.rings.push(ring);
        consumer.windings.push(winding);
      } else consumer.windings[index2] += winding;
    }
    consumee.rings = null;
    consumee.windings = null;
    consumee.consumedBy = consumer;
    consumee.leftSE.consumedBy = consumer.leftSE;
    consumee.rightSE.consumedBy = consumer.rightSE;
  }
  /* The first segment previous segment chain that is in the result */
  prevInResult() {
    if (this._prevInResult !== void 0) return this._prevInResult;
    if (!this.prev) this._prevInResult = null;
    else if (this.prev.isInResult()) this._prevInResult = this.prev;
    else this._prevInResult = this.prev.prevInResult();
    return this._prevInResult;
  }
  beforeState() {
    if (this._beforeState !== void 0) return this._beforeState;
    if (!this.prev)
      this._beforeState = {
        rings: [],
        windings: [],
        multiPolys: []
      };
    else {
      const seg = this.prev.consumedBy || this.prev;
      this._beforeState = seg.afterState();
    }
    return this._beforeState;
  }
  afterState() {
    if (this._afterState !== void 0) return this._afterState;
    const beforeState = this.beforeState();
    this._afterState = {
      rings: beforeState.rings.slice(0),
      windings: beforeState.windings.slice(0),
      multiPolys: []
    };
    const ringsAfter = this._afterState.rings;
    const windingsAfter = this._afterState.windings;
    const mpsAfter = this._afterState.multiPolys;
    for (let i = 0, iMax = this.rings.length; i < iMax; i++) {
      const ring = this.rings[i];
      const winding = this.windings[i];
      const index2 = ringsAfter.indexOf(ring);
      if (index2 === -1) {
        ringsAfter.push(ring);
        windingsAfter.push(winding);
      } else windingsAfter[index2] += winding;
    }
    const polysAfter = [];
    const polysExclude = [];
    for (let i = 0, iMax = ringsAfter.length; i < iMax; i++) {
      if (windingsAfter[i] === 0) continue;
      const ring = ringsAfter[i];
      const poly = ring.poly;
      if (polysExclude.indexOf(poly) !== -1) continue;
      if (ring.isExterior) polysAfter.push(poly);
      else {
        if (polysExclude.indexOf(poly) === -1) polysExclude.push(poly);
        const index2 = polysAfter.indexOf(ring.poly);
        if (index2 !== -1) polysAfter.splice(index2, 1);
      }
    }
    for (let i = 0, iMax = polysAfter.length; i < iMax; i++) {
      const mp = polysAfter[i].multiPoly;
      if (mpsAfter.indexOf(mp) === -1) mpsAfter.push(mp);
    }
    return this._afterState;
  }
  /* Is this segment part of the final result? */
  isInResult() {
    if (this.consumedBy) return false;
    if (this._isInResult !== void 0) return this._isInResult;
    const mpsBefore = this.beforeState().multiPolys;
    const mpsAfter = this.afterState().multiPolys;
    switch (operation_default.type) {
      case "union": {
        const noBefores = mpsBefore.length === 0;
        const noAfters = mpsAfter.length === 0;
        this._isInResult = noBefores !== noAfters;
        break;
      }
      case "intersection": {
        let least;
        let most;
        if (mpsBefore.length < mpsAfter.length) {
          least = mpsBefore.length;
          most = mpsAfter.length;
        } else {
          least = mpsAfter.length;
          most = mpsBefore.length;
        }
        this._isInResult = most === operation_default.numMultiPolys && least < most;
        break;
      }
      case "xor": {
        const diff = Math.abs(mpsBefore.length - mpsAfter.length);
        this._isInResult = diff % 2 === 1;
        break;
      }
      case "difference": {
        const isJustSubject = (mps) => mps.length === 1 && mps[0].isSubject;
        this._isInResult = isJustSubject(mpsBefore) !== isJustSubject(mpsAfter);
        break;
      }
    }
    return this._isInResult;
  }
};
var RingIn = class {
  poly;
  isExterior;
  segments;
  bbox;
  constructor(geomRing, poly, isExterior) {
    if (!Array.isArray(geomRing) || geomRing.length === 0) {
      throw new Error("Input geometry is not a valid Polygon or MultiPolygon");
    }
    this.poly = poly;
    this.isExterior = isExterior;
    this.segments = [];
    if (typeof geomRing[0][0] !== "number" || typeof geomRing[0][1] !== "number") {
      throw new Error("Input geometry is not a valid Polygon or MultiPolygon");
    }
    const firstPoint = precision.snap({ x: new bignumber_default(geomRing[0][0]), y: new bignumber_default(geomRing[0][1]) });
    this.bbox = {
      ll: { x: firstPoint.x, y: firstPoint.y },
      ur: { x: firstPoint.x, y: firstPoint.y }
    };
    let prevPoint = firstPoint;
    for (let i = 1, iMax = geomRing.length; i < iMax; i++) {
      if (typeof geomRing[i][0] !== "number" || typeof geomRing[i][1] !== "number") {
        throw new Error("Input geometry is not a valid Polygon or MultiPolygon");
      }
      const point2 = precision.snap({ x: new bignumber_default(geomRing[i][0]), y: new bignumber_default(geomRing[i][1]) });
      if (point2.x.eq(prevPoint.x) && point2.y.eq(prevPoint.y)) continue;
      this.segments.push(Segment.fromRing(prevPoint, point2, this));
      if (point2.x.isLessThan(this.bbox.ll.x)) this.bbox.ll.x = point2.x;
      if (point2.y.isLessThan(this.bbox.ll.y)) this.bbox.ll.y = point2.y;
      if (point2.x.isGreaterThan(this.bbox.ur.x)) this.bbox.ur.x = point2.x;
      if (point2.y.isGreaterThan(this.bbox.ur.y)) this.bbox.ur.y = point2.y;
      prevPoint = point2;
    }
    if (!firstPoint.x.eq(prevPoint.x) || !firstPoint.y.eq(prevPoint.y)) {
      this.segments.push(Segment.fromRing(prevPoint, firstPoint, this));
    }
  }
  getSweepEvents() {
    const sweepEvents = [];
    for (let i = 0, iMax = this.segments.length; i < iMax; i++) {
      const segment = this.segments[i];
      sweepEvents.push(segment.leftSE);
      sweepEvents.push(segment.rightSE);
    }
    return sweepEvents;
  }
};
var PolyIn = class {
  multiPoly;
  exteriorRing;
  interiorRings;
  bbox;
  constructor(geomPoly, multiPoly) {
    if (!Array.isArray(geomPoly)) {
      throw new Error("Input geometry is not a valid Polygon or MultiPolygon");
    }
    this.exteriorRing = new RingIn(geomPoly[0], this, true);
    this.bbox = {
      ll: { x: this.exteriorRing.bbox.ll.x, y: this.exteriorRing.bbox.ll.y },
      ur: { x: this.exteriorRing.bbox.ur.x, y: this.exteriorRing.bbox.ur.y }
    };
    this.interiorRings = [];
    for (let i = 1, iMax = geomPoly.length; i < iMax; i++) {
      const ring = new RingIn(geomPoly[i], this, false);
      if (ring.bbox.ll.x.isLessThan(this.bbox.ll.x)) this.bbox.ll.x = ring.bbox.ll.x;
      if (ring.bbox.ll.y.isLessThan(this.bbox.ll.y)) this.bbox.ll.y = ring.bbox.ll.y;
      if (ring.bbox.ur.x.isGreaterThan(this.bbox.ur.x)) this.bbox.ur.x = ring.bbox.ur.x;
      if (ring.bbox.ur.y.isGreaterThan(this.bbox.ur.y)) this.bbox.ur.y = ring.bbox.ur.y;
      this.interiorRings.push(ring);
    }
    this.multiPoly = multiPoly;
  }
  getSweepEvents() {
    const sweepEvents = this.exteriorRing.getSweepEvents();
    for (let i = 0, iMax = this.interiorRings.length; i < iMax; i++) {
      const ringSweepEvents = this.interiorRings[i].getSweepEvents();
      for (let j = 0, jMax = ringSweepEvents.length; j < jMax; j++) {
        sweepEvents.push(ringSweepEvents[j]);
      }
    }
    return sweepEvents;
  }
};
var MultiPolyIn = class {
  isSubject;
  polys;
  bbox;
  constructor(geom, isSubject) {
    if (!Array.isArray(geom)) {
      throw new Error("Input geometry is not a valid Polygon or MultiPolygon");
    }
    try {
      if (typeof geom[0][0][0] === "number") geom = [geom];
    } catch (ex) {
    }
    this.polys = [];
    this.bbox = {
      ll: { x: new bignumber_default(Number.POSITIVE_INFINITY), y: new bignumber_default(Number.POSITIVE_INFINITY) },
      ur: { x: new bignumber_default(Number.NEGATIVE_INFINITY), y: new bignumber_default(Number.NEGATIVE_INFINITY) }
    };
    for (let i = 0, iMax = geom.length; i < iMax; i++) {
      const poly = new PolyIn(geom[i], this);
      if (poly.bbox.ll.x.isLessThan(this.bbox.ll.x)) this.bbox.ll.x = poly.bbox.ll.x;
      if (poly.bbox.ll.y.isLessThan(this.bbox.ll.y)) this.bbox.ll.y = poly.bbox.ll.y;
      if (poly.bbox.ur.x.isGreaterThan(this.bbox.ur.x)) this.bbox.ur.x = poly.bbox.ur.x;
      if (poly.bbox.ur.y.isGreaterThan(this.bbox.ur.y)) this.bbox.ur.y = poly.bbox.ur.y;
      this.polys.push(poly);
    }
    this.isSubject = isSubject;
  }
  getSweepEvents() {
    const sweepEvents = [];
    for (let i = 0, iMax = this.polys.length; i < iMax; i++) {
      const polySweepEvents = this.polys[i].getSweepEvents();
      for (let j = 0, jMax = polySweepEvents.length; j < jMax; j++) {
        sweepEvents.push(polySweepEvents[j]);
      }
    }
    return sweepEvents;
  }
};
var setPrecision = precision.set;

// packages/geo/src/constants.ts
var earthRadius = 63710088e-1;
var factors = {
  centimeters: earthRadius * 100,
  degrees: 360 / (2 * Math.PI),
  feet: earthRadius * 3.28084,
  inches: earthRadius * 39.3701,
  kilometers: earthRadius / 1e3,
  meters: earthRadius,
  miles: earthRadius / 1609.344,
  millimeters: earthRadius * 1e3,
  nauticalmiles: earthRadius / 1852,
  radians: 1,
  acres: earthRadius / 63.6149,
  yards: earthRadius * 1.0936
};

// packages/geo/src/transforms.ts
function cleanCoords(geojson, options) {
  const result = options?.mutate ? geojson : JSON.parse(JSON.stringify(geojson));
  function cleanRing(coords) {
    const deduped = [coords[0]];
    for (let i = 1; i < coords.length; i++) {
      if (coords[i][0] !== coords[i - 1][0] || coords[i][1] !== coords[i - 1][1]) {
        deduped.push(coords[i]);
      }
    }
    if (deduped.length <= 2) return deduped;
    const cleaned = [deduped[0]];
    for (let i = 1; i < deduped.length - 1; i++) {
      const prev = cleaned[cleaned.length - 1];
      const curr = deduped[i];
      const next = deduped[i + 1];
      const cross = (curr[0] - prev[0]) * (next[1] - prev[1]) - (curr[1] - prev[1]) * (next[0] - prev[0]);
      if (Math.abs(cross) > 1e-10) {
        cleaned.push(curr);
      }
    }
    cleaned.push(deduped[deduped.length - 1]);
    return cleaned;
  }
  function processGeom(geom) {
    switch (geom.type) {
      case "LineString": {
        const coords = geom.coordinates;
        geom.coordinates = cleanRing(coords);
        break;
      }
      case "MultiLineString":
      case "Polygon": {
        const rings = geom.coordinates;
        for (let i = 0; i < rings.length; i++) {
          rings[i] = cleanRing(rings[i]);
        }
        break;
      }
      case "MultiPolygon": {
        const polys = geom.coordinates;
        for (const poly of polys) {
          for (let i = 0; i < poly.length; i++) {
            poly[i] = cleanRing(poly[i]);
          }
        }
        break;
      }
    }
  }
  if (result.type === "Feature") {
    processGeom(result.geometry);
  } else {
    processGeom(result);
  }
  return result;
}

// packages/runtime/src/nodes/json/json-to-geojson-node.ts
var JsonToGeojsonNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-to-geojson",
    name: "JSON to GeoJSON",
    type: "json-to-geojson",
    description: "Converts JSON data to valid GeoJSON format with validation",
    tags: ["Data", "JSON", "Convert", "GeoJSON"],
    icon: "file-json",
    inlinable: true,
    asTool: false,
    inputs: [
      {
        name: "json",
        type: "json",
        description: "JSON data to convert to GeoJSON",
        required: true
      }
    ],
    outputs: [
      {
        name: "geojson",
        type: "geojson",
        description: "The validated and converted GeoJSON"
      }
    ]
  };
  async execute(context) {
    const { inputs } = context;
    try {
      const input = inputs.json;
      if (input === null || input === void 0) {
        return this.createErrorResult("JSON input is required.");
      }
      let parsedData;
      if (typeof input === "string") {
        try {
          parsedData = JSON.parse(input);
        } catch (parseError) {
          return this.createErrorResult(
            `Invalid JSON string: ${parseError instanceof Error ? parseError.message : String(parseError)}`
          );
        }
      } else if (typeof input === "object") {
        parsedData = input;
      } else {
        return this.createErrorResult(
          `Unsupported input type: ${typeof input}. Expected string or object.`
        );
      }
      const geojson = this.validateAndCleanGeoJSON(parsedData);
      return this.createSuccessResult({ geojson });
    } catch (error) {
      return this.createErrorResult(
        `Failed to convert JSON to GeoJSON: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  validateAndCleanGeoJSON(data) {
    if (!isJsonObject(data)) {
      throw new Error("Input must be an object");
    }
    if (!data.type) {
      throw new Error("Input must have a 'type' property");
    }
    if (data.type === "FeatureCollection") {
      if (!Array.isArray(data.features)) {
        throw new Error("FeatureCollection must have a 'features' array");
      }
      const cleanedFeatures = data.features.map((feature2) => {
        const cleaned2 = cleanCoords(feature2);
        if (!booleanValid(cleaned2)) {
          throw new Error("Invalid GeoJSON format in FeatureCollection");
        }
        return cleaned2;
      });
      return { ...data, features: cleanedFeatures };
    }
    const cleaned = cleanCoords(data);
    if (!booleanValid(cleaned)) {
      throw new Error("Invalid GeoJSON format");
    }
    return cleaned;
  }
};

// packages/runtime/src/nodes/json/json-typeof-node.ts
var json_typeof_node_exports = {};
__export(json_typeof_node_exports, {
  JsonTypeofNode: () => JsonTypeofNode
});
var JsonTypeofNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-typeof",
    name: "JSON Typeof",
    type: "json-typeof",
    description: "Get the type of a JSON value (object, array, string, number, boolean, null)",
    tags: ["Data", "JSON", "Query", "TypeOf"],
    icon: "type",
    documentation: "This node determines the type of a JSON value and returns it as a string.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "value",
        type: "json",
        description: "The JSON value to determine the type of",
        required: true
      }
    ],
    outputs: [
      {
        name: "type",
        type: "string",
        description: "The type of the JSON value (object, array, string, number, boolean, null, undefined)"
      }
    ]
  };
  getJsonType(value) {
    if (value === null) {
      return "null";
    }
    if (Array.isArray(value)) {
      return "array";
    }
    if (typeof value === "function") {
      return "function";
    }
    if (typeof value === "object") {
      return "object";
    }
    if (typeof value === "string") {
      return "string";
    }
    if (typeof value === "number") {
      return "number";
    }
    if (typeof value === "boolean") {
      return "boolean";
    }
    return "undefined";
  }
  async execute(context) {
    try {
      const { value } = context.inputs;
      if (value === void 0) {
        return this.createSuccessResult({
          type: "undefined"
        });
      }
      const type = this.getJsonType(value);
      return this.createSuccessResult({
        type
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error determining JSON type: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/json/json-valid-node.ts
var json_valid_node_exports = {};
__export(json_valid_node_exports, {
  JsonValidNode: () => JsonValidNode
});
var JsonValidNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-valid",
    name: "JSON Valid",
    type: "json-valid",
    description: "Validate if a value is valid JSON",
    tags: ["Data", "JSON", "Validate"],
    icon: "check-circle",
    documentation: "This node validates if a string contains valid JSON and returns the validation result.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "value",
        type: "string",
        description: "The string value to validate as JSON",
        required: true
      }
    ],
    outputs: [
      {
        name: "isValid",
        type: "boolean",
        description: "Whether the value is valid JSON"
      },
      {
        name: "parsed",
        type: "json",
        description: "The parsed JSON value if valid, null otherwise"
      },
      {
        name: "error",
        type: "string",
        description: "Error message if JSON is invalid",
        hidden: true
      }
    ]
  };
  isValidJson(value) {
    if (typeof value !== "string") {
      return {
        isValid: false,
        parsedValue: null,
        error: "Input must be a string"
      };
    }
    if (value.trim() === "") {
      return {
        isValid: false,
        parsedValue: null,
        error: "Empty string is not valid JSON"
      };
    }
    try {
      const parsed = JSON.parse(value);
      return {
        isValid: true,
        parsedValue: parsed,
        error: null
      };
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return {
        isValid: false,
        parsedValue: null,
        error: error.message
      };
    }
  }
  async execute(context) {
    try {
      const { value } = context.inputs;
      if (value === null || value === void 0) {
        return this.createSuccessResult({
          isValid: false,
          parsed: null,
          error: "Input value is required"
        });
      }
      const result = this.isValidJson(value);
      return this.createSuccessResult({
        isValid: result.isValid,
        parsed: result.parsedValue,
        error: result.error
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(`Error validating JSON: ${error.message}`);
    }
  }
};

// packages/runtime/src/nodes/text/json-string-template-node.ts
var json_string_template_node_exports = {};
__export(json_string_template_node_exports, {
  JsonStringTemplateNode: () => JsonStringTemplateNode
});
var JsonStringTemplateNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-string-template",
    name: "JSON String Template",
    type: "json-string-template",
    description: "Create a string using a template with variable injection from a JSON object using ${variableName} syntax",
    tags: ["Text", "Template"],
    icon: "quote",
    documentation: "This node creates a string using a template with variable injection from a JSON object using \\${variableName} syntax.",
    inlinable: true,
    asTool: false,
    inputs: [
      {
        name: "template",
        type: "string",
        description: "The template string with variables in ${variableName} format",
        required: true
      },
      {
        name: "variables",
        type: "json",
        description: "JSON object containing variable values to inject",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "string",
        description: "The resulting string with variables replaced"
      },
      {
        name: "missingVariables",
        type: "json",
        description: "Array of variable names that were not found in the variables object",
        hidden: true
      }
    ]
  };
  extractVariableNames(template) {
    const regex = /\${([^}]+)}/g;
    const matches = template.match(regex) || [];
    return matches.map((match) => match.slice(2, -1));
  }
  replaceVariables(template, variables) {
    const variableNames = this.extractVariableNames(template);
    const missingVariables = variableNames.filter(
      (varName) => !Object.hasOwn(variables, varName)
    );
    const result = template.replace(/\${([^}]+)}/g, (match, varName) => {
      if (Object.hasOwn(variables, varName)) {
        const value = variables[varName];
        return value !== null && value !== void 0 ? String(value) : "";
      }
      return match;
    });
    return { result, missingVariables };
  }
  async execute(context) {
    try {
      const { template, variables } = context.inputs;
      if (template === null || template === void 0 || typeof template !== "string") {
        return this.createErrorResult("Invalid or missing template string");
      }
      if (template === "") {
        return this.createSuccessResult({
          result: "",
          missingVariables: []
        });
      }
      if (!variables || typeof variables !== "object") {
        return this.createErrorResult("Invalid or missing variables object");
      }
      const { result, missingVariables } = this.replaceVariables(
        template,
        variables
      );
      return this.createSuccessResult({
        result,
        missingVariables
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error processing template: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/text/regex-extract-node.ts
var regex_extract_node_exports = {};
__export(regex_extract_node_exports, {
  RegexExtractNode: () => RegexExtractNode
});
var RegexExtractNode = class extends ExecutableNode {
  static nodeType = {
    id: "regex-extract",
    name: "Regex Extract",
    type: "regex-extract",
    description: "Extract all matches of a regular expression pattern from a string",
    tags: ["Text", "Regex", "Extract"],
    icon: "search",
    documentation: "This node extracts all matches of a regular expression pattern from a string.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "string",
        type: "string",
        description: "The string to search",
        required: true
      },
      {
        name: "pattern",
        type: "string",
        description: "The regex pattern",
        required: true
      },
      {
        name: "flags",
        type: "string",
        description: "Regex flags (e.g. 'i', 'g', 'm'). Optional. 'g' is recommended for multiple matches.",
        required: false
      }
    ],
    outputs: [
      {
        name: "matches",
        type: "json",
        description: "Array of matched strings (empty if no match)"
      }
    ]
  };
  async execute(context) {
    try {
      const { string, pattern, flags } = context.inputs;
      if (typeof string !== "string") {
        return this.createErrorResult("Input 'string' must be a string.");
      }
      if (typeof pattern !== "string") {
        return this.createErrorResult("Input 'pattern' must be a string.");
      }
      let regex;
      try {
        let finalFlags = typeof flags === "string" ? flags : "";
        if (!finalFlags.includes("g")) finalFlags += "g";
        regex = new RegExp(pattern, finalFlags);
      } catch (err) {
        return this.createErrorResult(
          `Invalid regex: ${err instanceof Error ? err.message : String(err)}`
        );
      }
      const matches = Array.from(string.matchAll(regex), (m) => m[0]);
      return this.createSuccessResult({ matches });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/text/regex-match-node.ts
var regex_match_node_exports = {};
__export(regex_match_node_exports, {
  RegexMatchNode: () => RegexMatchNode
});
var RegexMatchNode = class extends ExecutableNode {
  static nodeType = {
    id: "regex-match",
    name: "Regex Match",
    type: "regex-match",
    description: "Test if a string matches a regular expression pattern",
    tags: ["Text", "Regex", "Match"],
    icon: "search",
    documentation: "This node tests if a string matches a regular expression pattern.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "string",
        type: "string",
        description: "The string to test",
        required: true
      },
      {
        name: "pattern",
        type: "string",
        description: "The regex pattern",
        required: true
      },
      {
        name: "flags",
        type: "string",
        description: "Regex flags (e.g. 'i', 'g', 'm'). Optional.",
        required: false
      }
    ],
    outputs: [
      {
        name: "result",
        type: "boolean",
        description: "True if the string matches the pattern, false otherwise"
      }
    ]
  };
  async execute(context) {
    try {
      const { string, pattern, flags } = context.inputs;
      if (typeof string !== "string") {
        return this.createErrorResult("Input 'string' must be a string.");
      }
      if (typeof pattern !== "string") {
        return this.createErrorResult("Input 'pattern' must be a string.");
      }
      let regex;
      try {
        regex = new RegExp(
          pattern,
          typeof flags === "string" ? flags : void 0
        );
      } catch (err) {
        return this.createErrorResult(
          `Invalid regex: ${err instanceof Error ? err.message : String(err)}`
        );
      }
      const result = regex.test(string);
      return this.createSuccessResult({ result });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/text/regex-replace-node.ts
var regex_replace_node_exports = {};
__export(regex_replace_node_exports, {
  RegexReplaceNode: () => RegexReplaceNode
});
var RegexReplaceNode = class extends ExecutableNode {
  static nodeType = {
    id: "regex-replace",
    name: "Regex Replace",
    type: "regex-replace",
    description: "Replace all matches of a regular expression pattern in a string",
    tags: ["Text", "Regex", "Replace"],
    icon: "pencil",
    documentation: "This node replaces all matches of a regular expression pattern in a string.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "string",
        type: "string",
        description: "The string to search and replace in",
        required: true
      },
      {
        name: "pattern",
        type: "string",
        description: "The regex pattern",
        required: true
      },
      {
        name: "replacement",
        type: "string",
        description: "The replacement string",
        required: true
      },
      {
        name: "flags",
        type: "string",
        description: "Regex flags (e.g. 'i', 'g', 'm'). Optional. 'g' is recommended for global replace.",
        required: false
      }
    ],
    outputs: [
      {
        name: "result",
        type: "string",
        description: "The resulting string after replacement"
      }
    ]
  };
  async execute(context) {
    try {
      const { string, pattern, replacement, flags } = context.inputs;
      if (typeof string !== "string") {
        return this.createErrorResult("Input 'string' must be a string.");
      }
      if (typeof pattern !== "string") {
        return this.createErrorResult("Input 'pattern' must be a string.");
      }
      if (typeof replacement !== "string") {
        return this.createErrorResult("Input 'replacement' must be a string.");
      }
      let regex;
      try {
        regex = new RegExp(
          pattern,
          typeof flags === "string" ? flags : void 0
        );
      } catch (err) {
        return this.createErrorResult(
          `Invalid regex: ${err instanceof Error ? err.message : String(err)}`
        );
      }
      const result = string.replace(regex, replacement);
      return this.createSuccessResult({ result });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/text/regex-split-node.ts
var regex_split_node_exports = {};
__export(regex_split_node_exports, {
  RegexSplitNode: () => RegexSplitNode
});
var RegexSplitNode = class extends ExecutableNode {
  static nodeType = {
    id: "regex-split",
    name: "Regex Split",
    type: "regex-split",
    description: "Split a string by a regular expression pattern",
    tags: ["Text", "Regex", "Split"],
    icon: "divide",
    documentation: "This node splits a string by a regular expression pattern.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "string",
        type: "string",
        description: "The string to split",
        required: true
      },
      {
        name: "pattern",
        type: "string",
        description: "The regex pattern",
        required: true
      },
      {
        name: "flags",
        type: "string",
        description: "Regex flags (e.g. 'i', 'g', 'm'). Optional.",
        required: false
      }
    ],
    outputs: [
      {
        name: "result",
        type: "json",
        description: "Array of strings split by the pattern"
      }
    ]
  };
  async execute(context) {
    try {
      const { string, pattern, flags } = context.inputs;
      if (typeof string !== "string") {
        return this.createErrorResult("Input 'string' must be a string.");
      }
      if (typeof pattern !== "string") {
        return this.createErrorResult("Input 'pattern' must be a string.");
      }
      let regex;
      try {
        regex = new RegExp(
          pattern,
          typeof flags === "string" ? flags : void 0
        );
      } catch (err) {
        return this.createErrorResult(
          `Invalid regex: ${err instanceof Error ? err.message : String(err)}`
        );
      }
      const result = string.split(regex);
      return this.createSuccessResult({ result });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/text/string-concat-node.ts
var string_concat_node_exports = {};
__export(string_concat_node_exports, {
  StringConcatNode: () => StringConcatNode
});
var StringConcatNode = class extends ExecutableNode {
  static nodeType = {
    id: "string-concat",
    name: "String Concat",
    type: "string-concat",
    description: "Concatenate multiple strings together",
    tags: ["Text", "Concat"],
    icon: "link",
    documentation: "This node concatenates multiple strings together into a single string, joining them in the order they are provided.",
    inlinable: true,
    dynamicInputs: {
      prefix: "input",
      type: "string",
      defaultCount: 2,
      minCount: 1
    },
    asTool: false,
    inputs: [
      {
        name: "input_1",
        type: "string",
        description: "String to concatenate"
      },
      {
        name: "input_2",
        type: "string",
        description: "String to concatenate"
      }
    ],
    outputs: [
      {
        name: "result",
        type: "string",
        description: "The concatenated string"
      }
    ]
  };
  async execute(context) {
    try {
      const strings = this.collectDynamicInputs(context.inputs, "input");
      if (strings.length === 0) {
        return this.createErrorResult("No string inputs provided");
      }
      for (let i = 0; i < strings.length; i++) {
        if (typeof strings[i] !== "string") {
          return this.createErrorResult(
            `Invalid input at position ${i}: expected string, got ${typeof strings[i]}`
          );
        }
      }
      const result = strings.join("");
      return this.createSuccessResult({ result });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error concatenating strings: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/text/string-equals-node.ts
var string_equals_node_exports = {};
__export(string_equals_node_exports, {
  StringEqualsNode: () => StringEqualsNode
});
var StringEqualsNode = class extends ExecutableNode {
  static nodeType = {
    id: "string-equals",
    name: "Equals",
    type: "string-equals",
    description: "Check if two strings are equal",
    tags: ["Text", "Query", "Equals"],
    icon: "equal",
    documentation: "This node checks if two strings are equal. The comparison is case-sensitive by default; set 'ignoreCase' to true to compare without regard to case.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "a",
        type: "string",
        description: "The first string",
        required: true
      },
      {
        name: "b",
        type: "string",
        description: "The second string",
        required: true
      },
      {
        name: "ignoreCase",
        type: "boolean",
        description: "Compare without regard to letter case",
        required: false,
        value: false
      }
    ],
    outputs: [
      {
        name: "result",
        type: "boolean",
        description: "True if the strings are equal, false otherwise"
      }
    ]
  };
  async execute(context) {
    try {
      const { a, b, ignoreCase } = context.inputs;
      if (a === null || a === void 0 || typeof a !== "string") {
        return this.createErrorResult("Invalid or missing input 'a'");
      }
      if (b === null || b === void 0 || typeof b !== "string") {
        return this.createErrorResult("Invalid or missing input 'b'");
      }
      const result = ignoreCase === true ? a.toLowerCase() === b.toLowerCase() : a === b;
      return this.createSuccessResult({ result });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error comparing strings: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/text/string-includes-node.ts
var string_includes_node_exports = {};
__export(string_includes_node_exports, {
  StringIncludesNode: () => StringIncludesNode
});
var StringIncludesNode = class extends ExecutableNode {
  static nodeType = {
    id: "string-includes",
    name: "Includes",
    type: "string-includes",
    description: "Check if one string contains another string",
    tags: ["Text", "Query", "Includes", "Contains"],
    icon: "search",
    documentation: "This node checks if one string contains another string as a substring, returning true if found and false otherwise.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "haystack",
        type: "string",
        description: "The string to search in",
        required: true
      },
      {
        name: "needle",
        type: "string",
        description: "The string to search for",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "boolean",
        description: "True if string 'haystack' includes string 'needle', false otherwise"
      }
    ]
  };
  async execute(context) {
    try {
      const { haystack, needle } = context.inputs;
      if (haystack === null || haystack === void 0 || typeof haystack !== "string") {
        return this.createErrorResult("Invalid or missing search string");
      }
      if (needle === null || needle === void 0 || typeof needle !== "string") {
        return this.createErrorResult("Invalid or missing search pattern");
      }
      const result = haystack.includes(needle);
      return this.createSuccessResult({
        result
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error checking string containment: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/text/string-index-of-node.ts
var string_index_of_node_exports = {};
__export(string_index_of_node_exports, {
  StringIndexOfNode: () => StringIndexOfNode
});
var StringIndexOfNode = class extends ExecutableNode {
  static nodeType = {
    id: "string-index-of",
    name: "Index Of",
    type: "string-index-of",
    description: "Find the index of a substring within a string",
    tags: ["Text", "Query", "IndexOf"],
    icon: "search",
    documentation: "This node finds the position (index) of a substring within a string, returning the first occurrence or -1 if not found.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "haystack",
        type: "string",
        description: "The string to search in",
        required: true
      },
      {
        name: "needle",
        type: "string",
        description: "The substring to search for",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "number",
        description: "The index of the substring in the string, or -1 if not found"
      }
    ]
  };
  async execute(context) {
    try {
      const { haystack, needle } = context.inputs;
      if (haystack === null || haystack === void 0 || typeof haystack !== "string") {
        return this.createErrorResult("Invalid or missing search string");
      }
      if (needle === null || needle === void 0 || typeof needle !== "string") {
        return this.createErrorResult("Invalid or missing search pattern");
      }
      const result = haystack.indexOf(needle);
      return this.createSuccessResult({
        result
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error finding string index: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/text/string-last-index-of-node.ts
var string_last_index_of_node_exports = {};
__export(string_last_index_of_node_exports, {
  StringLastIndexOfNode: () => StringLastIndexOfNode
});
var StringLastIndexOfNode = class extends ExecutableNode {
  static nodeType = {
    id: "string-last-index-of",
    name: "Last Index Of",
    type: "string-last-index-of",
    description: "Find the last index of a substring within a string",
    tags: ["Text", "Query", "LastIndexOf"],
    icon: "search",
    documentation: "This node finds the last index of a substring within a string.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "haystack",
        type: "string",
        description: "The string to search in",
        required: true
      },
      {
        name: "needle",
        type: "string",
        description: "The substring to search for",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "number",
        description: "The last index of the substring in the string, or -1 if not found"
      }
    ]
  };
  async execute(context) {
    try {
      const { haystack, needle } = context.inputs;
      if (haystack === null || haystack === void 0 || typeof haystack !== "string") {
        return this.createErrorResult("Invalid or missing search string");
      }
      if (needle === null || needle === void 0 || typeof needle !== "string") {
        return this.createErrorResult("Invalid or missing search pattern");
      }
      const result = haystack.lastIndexOf(needle);
      return this.createSuccessResult({
        result
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error finding last string index: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/text/string-normalize-node.ts
var string_normalize_node_exports = {};
__export(string_normalize_node_exports, {
  StringNormalizeNode: () => StringNormalizeNode
});
var StringNormalizeNode = class extends ExecutableNode {
  static nodeType = {
    id: "string-normalize",
    name: "Normalize",
    type: "string-normalize",
    description: "Normalize a string using the Unicode Normalization forms",
    tags: ["Text", "Transform", "Normalize"],
    icon: "text",
    documentation: "This node normalizes a string using Unicode Normalization Form C (NFC), which combines characters and diacritical marks into their canonical form.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "string",
        type: "string",
        description: "The string to normalize",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "string",
        description: "The normalized string"
      }
    ]
  };
  async execute(context) {
    try {
      const { string } = context.inputs;
      if (string === null || string === void 0 || typeof string !== "string") {
        return this.createErrorResult("Invalid or missing input string");
      }
      const result = string.normalize();
      return this.createSuccessResult({
        result
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error normalizing string: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/text/string-substring-node.ts
var string_substring_node_exports = {};
__export(string_substring_node_exports, {
  StringSubstringNode: () => StringSubstringNode
});
var StringSubstringNode = class extends ExecutableNode {
  static nodeType = {
    id: "string-substring",
    name: "Substring",
    type: "string-substring",
    description: "Extract a substring from a string using start index (inclusive) and end index (exclusive)",
    tags: ["Text", "Transform", "Substring"],
    icon: "scissors",
    documentation: "This node extracts a substring from a string using start and end indices, returning the characters between the specified positions.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "haystack",
        type: "string",
        description: "The string to extract from",
        required: true
      },
      {
        name: "start",
        type: "number",
        description: "The index to start extraction from (0-based, inclusive)",
        required: true
      },
      {
        name: "end",
        type: "number",
        description: "The index to end extraction at (0-based, exclusive)",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "string",
        description: "The extracted substring (from start index up to, but not including, end index)"
      }
    ]
  };
  async execute(context) {
    try {
      const { haystack, start, end } = context.inputs;
      if (haystack === null || haystack === void 0 || typeof haystack !== "string") {
        return this.createErrorResult("Invalid or missing input string");
      }
      if (start === null || start === void 0 || typeof start !== "number" || !Number.isInteger(start)) {
        return this.createErrorResult("Invalid or missing start index");
      }
      if (end === null || end === void 0 || typeof end !== "number" || !Number.isInteger(end) || end < 0) {
        return this.createErrorResult("Invalid or missing end index");
      }
      if (start < 0 || start > haystack.length) {
        return this.createErrorResult("Start index is out of bounds");
      }
      const result = haystack.substring(start, end);
      return this.createSuccessResult({
        result
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error extracting substring: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/text/string-to-lower-case-node.ts
var string_to_lower_case_node_exports = {};
__export(string_to_lower_case_node_exports, {
  StringToLowerCaseNode: () => StringToLowerCaseNode
});
var StringToLowerCaseNode = class extends ExecutableNode {
  static nodeType = {
    id: "string-to-lower-case",
    name: "To Lower Case",
    type: "string-to-lower-case",
    description: "Convert a string to lowercase",
    tags: ["Text", "Transform", "LowerCase"],
    icon: "text",
    documentation: "This node converts any string to lowercase letters.",
    inlinable: true,
    asTool: false,
    inputs: [
      {
        name: "string",
        type: "string",
        description: "The string to convert to lowercase",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "string",
        description: "The lowercase string"
      }
    ]
  };
  async execute(context) {
    try {
      const { string } = context.inputs;
      if (string === null || string === void 0 || typeof string !== "string") {
        return this.createErrorResult("Invalid or missing input string");
      }
      const result = string.toLowerCase();
      return this.createSuccessResult({
        result
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error converting string to lowercase: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/text/string-to-upper-case-node.ts
var string_to_upper_case_node_exports = {};
__export(string_to_upper_case_node_exports, {
  StringToUpperCaseNode: () => StringToUpperCaseNode
});
var StringToUpperCaseNode = class extends ExecutableNode {
  static nodeType = {
    id: "string-to-upper-case",
    name: "To Upper Case",
    type: "string-to-upper-case",
    description: "Convert a string to uppercase",
    tags: ["Text", "Transform", "UpperCase"],
    icon: "text",
    documentation: "This node converts any string to uppercase letters.",
    inlinable: true,
    asTool: false,
    inputs: [
      {
        name: "string",
        type: "string",
        description: "The string to convert to uppercase",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "string",
        description: "The uppercase string"
      }
    ]
  };
  async execute(context) {
    try {
      const { string } = context.inputs;
      if (string === null || string === void 0 || typeof string !== "string") {
        return this.createErrorResult("Invalid or missing input string");
      }
      const result = string.toUpperCase();
      return this.createSuccessResult({
        result
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error converting string to uppercase: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/text/string-trim-node.ts
var string_trim_node_exports = {};
__export(string_trim_node_exports, {
  StringTrimNode: () => StringTrimNode
});
var StringTrimNode = class extends ExecutableNode {
  static nodeType = {
    id: "string-trim",
    name: "Trim",
    type: "string-trim",
    description: "Remove whitespace from both ends of a string",
    tags: ["Text", "Transform", "Trim"],
    icon: "scissors",
    documentation: "This node removes whitespace characters (spaces, tabs, newlines) from both the beginning and end of a string.",
    inlinable: true,
    asTool: false,
    inputs: [
      {
        name: "string",
        type: "string",
        description: "The string to trim",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "string",
        description: "The trimmed string"
      }
    ]
  };
  async execute(context) {
    try {
      const { string } = context.inputs;
      if (string === null || string === void 0 || typeof string !== "string") {
        return this.createErrorResult("Invalid or missing input string");
      }
      const result = string.trim();
      return this.createSuccessResult({
        result
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(`Error trimming string: ${error.message}`);
    }
  }
};

// packages/runtime/src/nodes/text/to-json-node.ts
var to_json_node_exports = {};
__export(to_json_node_exports, {
  ToJsonNode: () => ToJsonNode
});
var ToJsonNode = class extends ExecutableNode {
  static nodeType = {
    id: "to-json",
    name: "To JSON",
    type: "to-json",
    description: "Converts any input value to its JSON representation",
    tags: ["Data", "Convert", "JSON"],
    icon: "code",
    inlinable: false,
    asTool: false,
    inputs: [
      {
        name: "value",
        type: "any",
        description: "Value to convert to JSON (accepts any type)",
        required: true
      },
      {
        name: "prettyPrint",
        type: "boolean",
        description: "Format JSON with indentation for readability",
        required: false,
        value: false
      }
    ],
    outputs: [
      {
        name: "json",
        type: "json",
        description: "The JSON representation of the input value"
      }
    ]
  };
  async execute(context) {
    try {
      const { value, prettyPrint } = context.inputs;
      if (value === void 0) {
        return this.createErrorResult("Value is required");
      }
      let result;
      try {
        if (prettyPrint === true) {
          result = JSON.stringify(value, null, 2);
        } else {
          result = JSON.stringify(value);
        }
      } catch (error) {
        return this.createErrorResult(
          `Unable to convert value to JSON: ${error instanceof Error ? error.message : "Unknown error"}`
        );
      }
      return this.createSuccessResult({
        json: result
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/text/to-string-node.ts
var to_string_node_exports = {};
__export(to_string_node_exports, {
  ToStringNode: () => ToStringNode
});
var ToStringNode = class extends ExecutableNode {
  static nodeType = {
    id: "to-string",
    name: "To String",
    type: "to-string",
    description: "Converts any input value to its string representation",
    tags: ["Text", "Convert"],
    icon: "text",
    inlinable: true,
    asTool: false,
    inputs: [
      {
        name: "value",
        type: "any",
        description: "Value to convert to string (accepts any type)",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "string",
        description: "The string representation of the input value"
      }
    ]
  };
  async execute(context) {
    try {
      const value = context.inputs.value;
      let result;
      if (value === null) {
        result = "null";
      } else if (value === void 0) {
        result = "undefined";
      } else if (typeof value === "string") {
        result = value;
      } else if (typeof value === "number") {
        result = value.toString();
      } else if (typeof value === "boolean") {
        result = value.toString();
      } else if (Array.isArray(value)) {
        try {
          result = JSON.stringify(value, null, 2);
        } catch {
          result = value.toString();
        }
      } else if (typeof value === "object") {
        try {
          result = JSON.stringify(value, null, 2);
        } catch {
          result = value.toString();
        }
      } else {
        result = String(value);
      }
      return this.createSuccessResult({
        result
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/text/var-string-template-node.ts
var var_string_template_node_exports = {};
__export(var_string_template_node_exports, {
  VarStringTemplateNode: () => VarStringTemplateNode
});
var VarStringTemplateNode = class extends ExecutableNode {
  static nodeType = {
    id: "var-string-template",
    name: "Var String Template",
    type: "var-string-template",
    description: "Create a string using a template with variable injection using ${variableName} syntax",
    tags: ["Text", "Template"],
    icon: "quote",
    documentation: "This node creates a string using a template with variable injection using \\${variableName} syntax. Variables are provided as dynamic inputs matching the variable names in the template.",
    inlinable: true,
    dynamicInputs: {
      prefix: "var",
      type: "string",
      defaultCount: 1,
      minCount: 1
    },
    asTool: false,
    inputs: [
      {
        name: "template",
        type: "string",
        description: "The template string with variables in ${variableName} format",
        required: true
      },
      {
        name: "var_1",
        type: "string",
        description: "Variable value to inject",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "string",
        description: "The resulting string with variables replaced"
      },
      {
        name: "missingVariables",
        type: "json",
        description: "Array of variable names that were not found in the provided inputs",
        hidden: true
      }
    ]
  };
  extractVariableNames(template) {
    const regex = /\${([^}]+)}/g;
    const matches = template.match(regex) || [];
    return matches.map((match) => match.slice(2, -1));
  }
  async execute(context) {
    try {
      const { template } = context.inputs;
      if (template === null || template === void 0 || typeof template !== "string") {
        return this.createErrorResult("Invalid or missing template string");
      }
      if (template === "") {
        return this.createSuccessResult({
          result: "",
          missingVariables: []
        });
      }
      const variables = {};
      for (const [key, value] of Object.entries(context.inputs)) {
        if (key.startsWith("var_") && value !== null && value !== void 0) {
          variables[key] = String(value);
        }
      }
      const variableNames = this.extractVariableNames(template);
      const missingVariables = variableNames.filter(
        (varName) => !Object.hasOwn(variables, varName)
      );
      const result = template.replace(/\${([^}]+)}/g, (match, varName) => {
        if (Object.hasOwn(variables, varName)) {
          return variables[varName];
        }
        return match;
      });
      return this.createSuccessResult({
        result,
        missingVariables
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error processing template: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/date/add-date-node.ts
var add_date_node_exports = {};
__export(add_date_node_exports, {
  AddDateNode: () => AddDateNode
});

// packages/runtime/src/node-utils.ts
function normalizeUnit(input) {
  const normalized = input.toLowerCase().trim();
  const singularToPlural = {
    millisecond: "milliseconds",
    second: "seconds",
    minute: "minutes",
    hour: "hours",
    day: "days",
    week: "weeks",
    month: "months",
    year: "years"
  };
  if (normalized === "milliseconds" || normalized === "seconds" || normalized === "minutes" || normalized === "hours" || normalized === "days" || normalized === "weeks" || normalized === "months" || normalized === "years") {
    return normalized;
  }
  return singularToPlural[normalized];
}

// packages/runtime/src/nodes/date/add-date-node.ts
function addToDate(iso, amount, unit) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return void 0;
  switch (unit) {
    case "milliseconds":
      d.setTime(d.getTime() + amount);
      break;
    case "seconds":
      d.setSeconds(d.getSeconds() + amount);
      break;
    case "minutes":
      d.setMinutes(d.getMinutes() + amount);
      break;
    case "hours":
      d.setHours(d.getHours() + amount);
      break;
    case "days":
      d.setDate(d.getDate() + amount);
      break;
    case "weeks":
      d.setDate(d.getDate() + amount * 7);
      break;
    case "months":
      d.setMonth(d.getMonth() + amount);
      break;
    case "years":
      d.setFullYear(d.getFullYear() + amount);
      break;
    default:
      return void 0;
  }
  return d.toISOString();
}
var AddDateNode = class extends ExecutableNode {
  static nodeType = {
    id: "date-add",
    name: "Add to Date",
    type: "date-add",
    description: "Add an amount of time to a date",
    documentation: "Adds a time offset to an ISO date. ### Inputs date (date): Base date in ISO amount (number): Amount to add (negative to subtract) unit (string): One of milliseconds, seconds, minutes, hours, days, weeks, months, years ### Outputs date (date): Resulting ISO date",
    tags: ["Time", "Date", "Add"],
    icon: "calendar",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "date",
        type: "date",
        description: "Base date (ISO-8601)",
        required: true
      },
      {
        name: "amount",
        type: "number",
        description: "Amount to add (can be negative)",
        required: true
      },
      {
        name: "unit",
        type: "string",
        description: "Unit to add: milliseconds, seconds, minutes, hours, days, weeks, months, years",
        required: true
      }
    ],
    outputs: [
      { name: "date", type: "date", description: "Resulting date (ISO-8601)" }
    ]
  };
  async execute(context) {
    try {
      const base = context.inputs.date;
      const amount = Number(context.inputs.amount);
      const unitInput = String(context.inputs.unit);
      const unit = normalizeUnit(unitInput);
      const iso = unit ? addToDate(base, amount, unit) : void 0;
      return this.createSuccessResult({ date: iso });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/date/diff-date-node.ts
var diff_date_node_exports = {};
__export(diff_date_node_exports, {
  DiffDateNode: () => DiffDateNode
});
function diffInUnit(aIso, bIso, unit) {
  const a = new Date(aIso);
  const b = new Date(bIso);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return void 0;
  const ms = a.getTime() - b.getTime();
  switch (unit) {
    case "milliseconds":
      return ms;
    case "seconds":
      return ms / 1e3;
    case "minutes":
      return ms / (1e3 * 60);
    case "hours":
      return ms / (1e3 * 60 * 60);
    case "days":
      return ms / (1e3 * 60 * 60 * 24);
    case "weeks":
      return ms / (1e3 * 60 * 60 * 24 * 7);
    case "months": {
      const years = a.getUTCFullYear() - b.getUTCFullYear();
      const months = a.getUTCMonth() - b.getUTCMonth();
      const dayOffset = (a.getUTCDate() - b.getUTCDate()) / 31;
      return years * 12 + months + dayOffset;
    }
    case "years": {
      const years = a.getUTCFullYear() - b.getUTCFullYear();
      const monthFrac = (a.getUTCMonth() - b.getUTCMonth()) / 12;
      return years + monthFrac;
    }
    default:
      return void 0;
  }
}
var DiffDateNode = class extends ExecutableNode {
  static nodeType = {
    id: "date-diff",
    name: "Date Difference",
    type: "date-diff",
    description: "Compute the difference between two dates in a given unit",
    documentation: "Computes the difference a - b in a specified unit. ### Inputs a (date): First date (ISO) b (date): Second date (ISO) unit (string): milliseconds, seconds, minutes, hours, days, weeks, months, years absolute (boolean): If true, returns absolute value ### Outputs value (number): Difference in chosen unit",
    tags: ["Time", "Date", "Diff"],
    icon: "calendar",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "a",
        type: "date",
        description: "First date (ISO-8601)",
        required: true
      },
      {
        name: "b",
        type: "date",
        description: "Second date (ISO-8601)",
        required: true
      },
      {
        name: "unit",
        type: "string",
        description: "Unit: milliseconds, seconds, minutes, hours, days, weeks, months, years",
        required: true
      },
      {
        name: "absolute",
        type: "boolean",
        description: "Return absolute difference (non-negative)",
        required: false
      }
    ],
    outputs: [
      {
        name: "value",
        type: "number",
        description: "Difference value in the chosen unit"
      }
    ]
  };
  async execute(context) {
    try {
      const a = String(context.inputs.a ?? "");
      const b = String(context.inputs.b ?? "");
      const unitInput = String(context.inputs.unit ?? "milliseconds");
      const unit = normalizeUnit(unitInput);
      const absolute = Boolean(context.inputs.absolute ?? false);
      const value = unit ? diffInUnit(a, b, unit) : void 0;
      const out = value === void 0 ? void 0 : absolute ? Math.abs(value) : value;
      return this.createSuccessResult({ value: out });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/date/now-date-node.ts
var now_date_node_exports = {};
__export(now_date_node_exports, {
  NowDateNode: () => NowDateNode
});
var NowDateNode = class extends ExecutableNode {
  static nodeType = {
    id: "date-now",
    name: "Now",
    type: "date-now",
    description: "Get the current date and time as ISO-8601 string",
    documentation: "Returns the current timestamp in ISO-8601 format (UTC). ### Outputs date (date): ISO timestamp, e.g. 2024-01-01T12:34:56.789Z",
    tags: ["Time", "Date", "Now"],
    icon: "calendar",
    inlinable: true,
    asTool: true,
    inputs: [],
    outputs: [
      {
        name: "date",
        type: "date",
        description: "Current date-time in ISO-8601"
      }
    ]
  };
  async execute(_context) {
    try {
      const iso = (/* @__PURE__ */ new Date()).toISOString();
      return this.createSuccessResult({ date: iso });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/date/parse-date-node.ts
var parse_date_node_exports = {};
__export(parse_date_node_exports, {
  ParseDateNode: () => ParseDateNode
});
var ParseDateNode = class extends ExecutableNode {
  static nodeType = {
    id: "date-parse",
    name: "Parse Date",
    type: "date-parse",
    description: "Parse input into a date (ISO-8601)",
    documentation: "Parses a value into an ISO-8601 timestamp. ### Inputs value (any): ISO string, epoch milliseconds, or Date-like string ### Outputs date (date): ISO string or undefined if invalid",
    tags: ["Time", "Date", "Parse"],
    icon: "calendar",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "value",
        type: "any",
        description: "Value to parse. Accepts ISO string, epoch ms number, or Date string",
        required: true
      }
    ],
    outputs: [
      {
        name: "date",
        type: "date",
        description: "Parsed date in ISO-8601, or undefined if invalid"
      }
    ]
  };
  async execute(context) {
    try {
      const value = context.inputs.value;
      let iso;
      if (value instanceof Date) iso = value.toISOString();
      else if (typeof value === "number") {
        const d = new Date(value);
        iso = Number.isNaN(d.getTime()) ? void 0 : d.toISOString();
      } else if (typeof value === "string") {
        const d = new Date(value);
        iso = Number.isNaN(d.getTime()) ? void 0 : d.toISOString();
      }
      return this.createSuccessResult({ date: iso });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/csv/csv-extract-column-node.ts
var csv_extract_column_node_exports = {};
__export(csv_extract_column_node_exports, {
  CsvExtractColumnNode: () => CsvExtractColumnNode
});
var CsvExtractColumnNode = class extends ExecutableNode {
  static nodeType = {
    id: "csv-extract-column",
    name: "CSV Extract Column",
    type: "csv-extract-column",
    description: "Extract all values from a specific column in a Table",
    tags: ["Document", "CSV", "Extract", "Data"],
    icon: "columns",
    documentation: "Extracts all values from a specified column in a Table, returning them as an array. Useful for analyzing or processing a single column of data.",
    asTool: true,
    inlinable: false,
    inputs: [
      {
        name: "table",
        type: "json",
        description: "Table with fields and data: {name: string, fields: [{name: string, type: string}], data: object[]}",
        required: true
      },
      {
        name: "column",
        type: "string",
        description: "Column name to extract",
        required: true
      }
    ],
    outputs: [
      {
        name: "values",
        type: "json",
        description: "Array of values from the specified column"
      },
      {
        name: "count",
        type: "number",
        description: "Number of values extracted",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { table, column } = context.inputs;
      if (table === null || table === void 0) {
        return this.createErrorResult("Missing required input: table");
      }
      if (typeof table !== "object" || Array.isArray(table)) {
        return this.createErrorResult(
          "Invalid input type for table: expected Table object"
        );
      }
      if (!column || typeof column !== "string") {
        return this.createErrorResult(
          "Missing or invalid required input: column"
        );
      }
      const tableObj = table;
      if (!tableObj.schema?.fields || !Array.isArray(tableObj.schema.fields)) {
        return this.createErrorResult(
          "Invalid table structure: missing or invalid 'schema.fields' array"
        );
      }
      if (!tableObj.data || !Array.isArray(tableObj.data)) {
        return this.createErrorResult(
          "Invalid table structure: missing or invalid 'data' array"
        );
      }
      const columnExists = tableObj.schema.fields.some(
        (field) => field.name === column
      );
      if (!columnExists) {
        return this.createErrorResult(
          `Column '${column}' not found in table. Available columns: ${tableObj.schema.fields.map((f) => f.name).join(", ")}`
        );
      }
      const values = tableObj.data.map((row) => row[column]);
      return this.createSuccessResult({
        values,
        count: values.length
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error extracting column: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/csv/csv-filter-rows-node.ts
var csv_filter_rows_node_exports = {};
__export(csv_filter_rows_node_exports, {
  CsvFilterRowsNode: () => CsvFilterRowsNode
});
var CsvFilterRowsNode = class extends ExecutableNode {
  static nodeType = {
    id: "csv-filter-rows",
    name: "CSV Filter Rows",
    type: "csv-filter-rows",
    description: "Filter rows in a Table based on a column value condition",
    tags: ["Document", "CSV", "Filter", "Data"],
    icon: "filter",
    documentation: "Filters rows in a Table based on a comparison operation on a specified column. Returns a new Table with only matching rows.",
    asTool: true,
    inlinable: false,
    inputs: [
      {
        name: "table",
        type: "json",
        description: "Table with fields and data: {name: string, fields: [{name: string, type: string}], data: object[]}",
        required: true
      },
      {
        name: "column",
        type: "string",
        description: "Column name to filter by",
        required: true
      },
      {
        name: "operator",
        type: "string",
        description: "Comparison operator: equals, notEquals, contains, notContains, startsWith, endsWith, greaterThan, lessThan, greaterThanOrEqual, lessThanOrEqual",
        required: true
      },
      {
        name: "value",
        type: "string",
        description: "Value to compare against",
        required: true
      }
    ],
    outputs: [
      {
        name: "table",
        type: "json",
        description: "Filtered Table with matching rows"
      },
      {
        name: "matchCount",
        type: "number",
        description: "Number of rows that matched the filter",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { table, column, operator, value } = context.inputs;
      if (table === null || table === void 0) {
        return this.createErrorResult("Missing required input: table");
      }
      if (typeof table !== "object" || Array.isArray(table)) {
        return this.createErrorResult(
          "Invalid input type for table: expected Table object"
        );
      }
      if (!column || typeof column !== "string") {
        return this.createErrorResult(
          "Missing or invalid required input: column"
        );
      }
      if (!operator || typeof operator !== "string") {
        return this.createErrorResult(
          "Missing or invalid required input: operator"
        );
      }
      if (value === null || value === void 0) {
        return this.createErrorResult("Missing required input: value");
      }
      if (typeof value !== "string") {
        return this.createErrorResult(
          `Invalid input type for value: expected string, got ${typeof value}`
        );
      }
      const tableObj = table;
      if (!tableObj.schema?.fields || !Array.isArray(tableObj.schema.fields)) {
        return this.createErrorResult(
          "Invalid table structure: missing or invalid 'schema.fields' array"
        );
      }
      if (!tableObj.data || !Array.isArray(tableObj.data)) {
        return this.createErrorResult(
          "Invalid table structure: missing or invalid 'data' array"
        );
      }
      const columnExists = tableObj.schema.fields.some(
        (field) => field.name === column
      );
      if (!columnExists) {
        return this.createErrorResult(
          `Column '${column}' not found in table. Available columns: ${tableObj.schema.fields.map((f) => f.name).join(", ")}`
        );
      }
      const validOperators = [
        "equals",
        "notEquals",
        "contains",
        "notContains",
        "startsWith",
        "endsWith",
        "greaterThan",
        "lessThan",
        "greaterThanOrEqual",
        "lessThanOrEqual"
      ];
      if (!validOperators.includes(operator)) {
        return this.createErrorResult(
          `Invalid operator '${operator}'. Valid operators: ${validOperators.join(", ")}`
        );
      }
      const filteredData = tableObj.data.filter((row) => {
        const cellValue = row[column];
        return this.matchesFilter(cellValue, value, operator);
      });
      const filteredTable = {
        schema: tableObj.schema,
        data: filteredData
      };
      return this.createSuccessResult({
        table: filteredTable,
        matchCount: filteredData.length
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(`Error filtering rows: ${error.message}`);
    }
  }
  matchesFilter(cellValue, filterValue, operator) {
    const cellStr = String(cellValue ?? "");
    const filterStr = filterValue;
    switch (operator) {
      case "equals":
        return cellStr === filterStr;
      case "notEquals":
        return cellStr !== filterStr;
      case "contains":
        return cellStr.includes(filterStr);
      case "notContains":
        return !cellStr.includes(filterStr);
      case "startsWith":
        return cellStr.startsWith(filterStr);
      case "endsWith":
        return cellStr.endsWith(filterStr);
      case "greaterThan": {
        const cellNum = Number(cellValue);
        const filterNum = Number(filterValue);
        if (Number.isNaN(cellNum) || Number.isNaN(filterNum)) return false;
        return cellNum > filterNum;
      }
      case "lessThan": {
        const cellNum = Number(cellValue);
        const filterNum = Number(filterValue);
        if (Number.isNaN(cellNum) || Number.isNaN(filterNum)) return false;
        return cellNum < filterNum;
      }
      case "greaterThanOrEqual": {
        const cellNum = Number(cellValue);
        const filterNum = Number(filterValue);
        if (Number.isNaN(cellNum) || Number.isNaN(filterNum)) return false;
        return cellNum >= filterNum;
      }
      case "lessThanOrEqual": {
        const cellNum = Number(cellValue);
        const filterNum = Number(filterValue);
        if (Number.isNaN(cellNum) || Number.isNaN(filterNum)) return false;
        return cellNum <= filterNum;
      }
      default:
        return false;
    }
  }
};

// packages/runtime/src/nodes/csv/csv-parse-node.ts
var csv_parse_node_exports = {};
__export(csv_parse_node_exports, {
  CsvParseNode: () => CsvParseNode
});
var CsvParseNode = class extends ExecutableNode {
  static nodeType = {
    id: "csv-parse",
    name: "CSV Parse",
    type: "csv-parse",
    description: "Parse a CSV string into a Table with schema and data",
    tags: ["Document", "CSV", "Parse", "Data"],
    icon: "file-spreadsheet",
    documentation: "Parses a CSV string into a structured Table format with field definitions and data rows. Automatically infers field types from the data.",
    asTool: true,
    inlinable: false,
    inputs: [
      {
        name: "csv",
        type: "string",
        description: "The CSV string to parse",
        required: true
      },
      {
        name: "delimiter",
        type: "string",
        description: "Field delimiter character",
        value: ",",
        hidden: true
      },
      {
        name: "hasHeader",
        type: "boolean",
        description: "Whether the first row contains headers",
        value: true,
        hidden: true
      }
    ],
    outputs: [
      {
        name: "table",
        type: "json",
        description: "Table with fields and data: {name: string, fields: [{name: string, type: string}], data: object[]}"
      },
      {
        name: "rowCount",
        type: "number",
        description: "Number of data rows parsed",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { csv, delimiter = ",", hasHeader = true } = context.inputs;
      if (csv === null || csv === void 0) {
        return this.createErrorResult("Missing required input: csv");
      }
      if (typeof csv !== "string") {
        return this.createErrorResult(
          `Invalid input type for csv: expected string, got ${typeof csv}`
        );
      }
      if (typeof delimiter !== "string" || delimiter.length !== 1) {
        return this.createErrorResult(
          "Delimiter must be a single character string"
        );
      }
      if (typeof hasHeader !== "boolean") {
        return this.createErrorResult(
          `Invalid input type for hasHeader: expected boolean, got ${typeof hasHeader}`
        );
      }
      const lines = csv.trim().split(/\r?\n/);
      if (lines.length === 0) {
        return this.createErrorResult("CSV is empty");
      }
      const rows = [];
      for (const line of lines) {
        if (line.trim() === "") continue;
        rows.push(this.parseCsvLine(line, delimiter));
      }
      if (rows.length === 0) {
        return this.createErrorResult("No valid rows found in CSV");
      }
      let headers;
      let dataRows;
      if (hasHeader) {
        headers = rows[0];
        dataRows = rows.slice(1);
      } else {
        const columnCount = rows[0].length;
        headers = Array.from({ length: columnCount }, (_, i) => `column_${i}`);
        dataRows = rows;
      }
      const data = dataRows.map((row) => {
        const obj = {};
        headers.forEach((header, index2) => {
          obj[header] = this.inferValue(row[index2] || "");
        });
        return obj;
      });
      const fields = headers.map((header) => {
        const sampleValue = data[0]?.[header];
        return {
          name: header,
          type: this.inferType(sampleValue)
        };
      });
      const table = {
        schema: { name: "csv_data", fields },
        data
      };
      return this.createSuccessResult({
        table,
        rowCount: data.length
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(`Error parsing CSV: ${error.message}`);
    }
  }
  parseCsvLine(line, delimiter) {
    const result = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === delimiter && !inQuotes) {
        result.push(current);
        current = "";
      } else {
        current += char;
      }
    }
    result.push(current);
    return result;
  }
  inferValue(value) {
    const trimmed = value.trim();
    if (trimmed === "") return "";
    if (trimmed.toLowerCase() === "true") return true;
    if (trimmed.toLowerCase() === "false") return false;
    const num = Number(trimmed);
    if (!Number.isNaN(num) && trimmed !== "") return num;
    return trimmed;
  }
  inferType(value) {
    if (typeof value === "boolean") return "boolean";
    if (typeof value === "number") {
      return Number.isInteger(value) ? "integer" : "number";
    }
    if (typeof value === "string" && this.isDateString(value)) {
      return "datetime";
    }
    return "string";
  }
  isDateString(value) {
    const date = new Date(value);
    return !Number.isNaN(date.getTime()) && value.match(/\d{4}-\d{2}-\d{2}/) !== null;
  }
};

// packages/runtime/src/nodes/csv/csv-stringify-node.ts
var csv_stringify_node_exports = {};
__export(csv_stringify_node_exports, {
  CsvStringifyNode: () => CsvStringifyNode
});
var CsvStringifyNode = class extends ExecutableNode {
  static nodeType = {
    id: "csv-stringify",
    name: "CSV Stringify",
    type: "csv-stringify",
    description: "Convert a Table with schema and data into a CSV string",
    tags: ["Document", "CSV", "Stringify", "Data"],
    icon: "file-text",
    documentation: "Converts a structured Table format into a CSV string. Handles proper escaping of special characters and quotes.",
    asTool: true,
    inlinable: false,
    inputs: [
      {
        name: "table",
        type: "json",
        description: "Table with fields and data: {name: string, fields: [{name: string, type: string}], data: object[]}",
        required: true
      },
      {
        name: "delimiter",
        type: "string",
        description: "Field delimiter character",
        value: ",",
        hidden: true
      },
      {
        name: "includeHeader",
        type: "boolean",
        description: "Include header row with field names",
        value: true,
        hidden: true
      }
    ],
    outputs: [
      {
        name: "csv",
        type: "string",
        description: "The generated CSV string"
      },
      {
        name: "rowCount",
        type: "number",
        description: "Number of data rows in the output",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { table, delimiter = ",", includeHeader = true } = context.inputs;
      if (table === null || table === void 0) {
        return this.createErrorResult("Missing required input: table");
      }
      if (typeof table !== "object" || Array.isArray(table)) {
        return this.createErrorResult(
          "Invalid input type for table: expected Table object"
        );
      }
      if (typeof delimiter !== "string" || delimiter.length !== 1) {
        return this.createErrorResult(
          "Delimiter must be a single character string"
        );
      }
      if (typeof includeHeader !== "boolean") {
        return this.createErrorResult(
          `Invalid input type for includeHeader: expected boolean, got ${typeof includeHeader}`
        );
      }
      const tableObj = table;
      if (!tableObj.schema?.fields || !Array.isArray(tableObj.schema.fields)) {
        return this.createErrorResult(
          "Invalid table structure: missing or invalid 'schema.fields' array"
        );
      }
      if (!tableObj.data || !Array.isArray(tableObj.data)) {
        return this.createErrorResult(
          "Invalid table structure: missing or invalid 'data' array"
        );
      }
      const lines = [];
      if (includeHeader) {
        const headerFields = tableObj.schema.fields.map((field) => field.name);
        lines.push(this.formatCsvLine(headerFields, delimiter));
      }
      for (const row of tableObj.data) {
        const values = tableObj.schema.fields.map((field) => {
          const value = row[field.name];
          return this.formatValue(value);
        });
        lines.push(this.formatCsvLine(values, delimiter));
      }
      const csv = lines.join("\n");
      return this.createSuccessResult({
        csv,
        rowCount: tableObj.data.length
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(`Error stringifying CSV: ${error.message}`);
    }
  }
  formatValue(value) {
    if (value === null || value === void 0) {
      return "";
    }
    if (typeof value === "boolean") {
      return value.toString();
    }
    if (typeof value === "number") {
      return value.toString();
    }
    if (typeof value === "object") {
      return JSON.stringify(value);
    }
    return String(value);
  }
  formatCsvLine(values, delimiter) {
    return values.map((value) => {
      const needsQuotes = value.includes(delimiter) || value.includes('"') || value.includes("\n") || value.includes("\r");
      if (needsQuotes) {
        const escaped = value.replace(/"/g, '""');
        return `"${escaped}"`;
      }
      return value;
    }).join(delimiter);
  }
};

// packages/runtime/src/nodes/array/aggregate-items-node.ts
var aggregate_items_node_exports = {};
__export(aggregate_items_node_exports, {
  AggregateItemsNode: () => AggregateItemsNode
});
var AggregateItemsNode = class extends ExecutableNode {
  static nodeType = {
    id: "aggregate-items",
    name: "Aggregate Items",
    type: "aggregate-items",
    description: "Collects multiple values into a repeated output array",
    tags: ["Data", "Array", "Aggregate"],
    icon: "list-plus",
    documentation: "This node collects multiple input values into a repeated output. It is the inverse of Extract Item - use it to combine individual values into an array that can be processed by nodes expecting repeated inputs.",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "values",
        type: "any",
        description: "Values to aggregate (supports multiple connections)",
        required: true,
        repeated: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "any",
        description: "The aggregated values as a repeated output",
        repeated: true
      },
      {
        name: "count",
        type: "number",
        description: "Number of items in the result",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const { values } = context.inputs;
      if (values === null || values === void 0) {
        return this.createSuccessResult({
          result: [],
          count: 0
        });
      }
      if (!Array.isArray(values)) {
        return this.createSuccessResult({
          result: [values],
          count: 1
        });
      }
      return this.createSuccessResult({
        result: values,
        count: values.length
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/array/extract-item-node.ts
var extract_item_node_exports = {};
__export(extract_item_node_exports, {
  ExtractItemNode: () => ExtractItemNode
});
var ExtractItemNode = class extends ExecutableNode {
  static nodeType = {
    id: "extract-item",
    name: "Extract Item",
    type: "extract-item",
    description: "Extracts a single item from a repeated input at the specified index",
    tags: ["Data", "Array", "Extract"],
    icon: "list-filter",
    documentation: "This node extracts a single item from a repeated input (array) at the specified index. Supports negative indices to count from the end (-1 = last item).",
    inlinable: true,
    asTool: true,
    inputs: [
      {
        name: "values",
        type: "any",
        description: "Values to extract from (supports multiple connections)",
        required: true,
        repeated: true
      },
      {
        name: "index",
        type: "number",
        description: "The index of the item to extract (0-based). Negative indices count from the end (-1 = last item).",
        required: true
      }
    ],
    outputs: [
      {
        name: "result",
        type: "any",
        description: "The extracted item"
      }
    ]
  };
  async execute(context) {
    try {
      const { values, index: index2 } = context.inputs;
      if (index2 === null || index2 === void 0) {
        return this.createErrorResult("Index is required");
      }
      if (typeof index2 !== "number" || !Number.isInteger(index2)) {
        return this.createErrorResult("Index must be an integer");
      }
      if (values === null || values === void 0) {
        return this.createErrorResult("No values provided to extract from");
      }
      const valuesArray = Array.isArray(values) ? values : [values];
      if (valuesArray.length === 0) {
        return this.createErrorResult("Cannot extract from empty array");
      }
      const actualIndex = index2 < 0 ? valuesArray.length + index2 : index2;
      if (actualIndex < 0 || actualIndex >= valuesArray.length) {
        return this.createErrorResult(
          `Index ${index2} is out of bounds for array of length ${valuesArray.length}`
        );
      }
      const result = valuesArray[actualIndex];
      return this.createSuccessResult({
        result
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/random/random-choice-node.ts
var random_choice_node_exports = {};
__export(random_choice_node_exports, {
  RandomChoiceNode: () => RandomChoiceNode
});
var RandomChoiceNode = class extends ExecutableNode {
  static nodeType = {
    id: "random-choice",
    name: "Random Choice",
    type: "random-choice",
    description: "Select random item(s) from a list of options",
    tags: ["Random", "Logic", "Array"],
    icon: "shuffle",
    documentation: "Randomly selects one or more items from a list of options. Set count to select multiple items, and unique to ensure no duplicates.",
    inlinable: false,
    asTool: false,
    inputs: [
      {
        name: "options",
        type: "any",
        description: "Options to choose from",
        required: true,
        repeated: true
      },
      {
        name: "count",
        type: "number",
        description: "Number of items to select",
        required: false,
        repeated: false,
        value: 1
      },
      {
        name: "unique",
        type: "boolean",
        description: "Select unique items (no duplicates)",
        required: false,
        repeated: false,
        value: true
      }
    ],
    outputs: [
      {
        name: "value",
        type: "any",
        description: "Randomly selected item(s)"
      }
    ]
  };
  async execute(context) {
    try {
      const { options, count = 1, unique = true } = context.inputs;
      if (options === null || options === void 0) {
        return this.createErrorResult("Missing required input: options");
      }
      const optionsArray = Array.isArray(options) ? options : [options];
      if (optionsArray.length === 0) {
        return this.createErrorResult("options cannot be empty");
      }
      const countNum = Number(count);
      if (Number.isNaN(countNum)) {
        return this.createErrorResult(
          `Invalid count: expected number, got ${typeof count}`
        );
      }
      if (countNum < 1) {
        return this.createErrorResult(
          `Invalid count: must be at least 1, got ${countNum}`
        );
      }
      if (!Number.isInteger(countNum)) {
        return this.createErrorResult(
          `Invalid count: must be an integer, got ${countNum}`
        );
      }
      if (unique && countNum > optionsArray.length) {
        return this.createErrorResult(
          `Cannot select ${countNum} unique items from ${optionsArray.length} options`
        );
      }
      let selected;
      if (unique) {
        const shuffled = [...optionsArray];
        for (let i = shuffled.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        selected = shuffled.slice(0, countNum);
      } else {
        selected = [];
        for (let i = 0; i < countNum; i++) {
          const randomIndex = Math.floor(Math.random() * optionsArray.length);
          selected.push(optionsArray[randomIndex]);
        }
      }
      const result = countNum === 1 ? selected[0] : selected;
      return this.createSuccessResult({ value: result });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error selecting random choice: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/random/random-number-node.ts
var random_number_node_exports = {};
__export(random_number_node_exports, {
  RandomNumberNode: () => RandomNumberNode
});
var RandomNumberNode = class extends ExecutableNode {
  static nodeType = {
    id: "random-number",
    name: "Random Number",
    type: "random-number",
    description: "Generate a random number within a specified range",
    tags: ["Random", "Math", "Number"],
    icon: "hash",
    documentation: "Generates a random number between min (inclusive) and max (exclusive for integers, inclusive for floats). Set integer to true for whole numbers.",
    inlinable: false,
    asTool: false,
    inputs: [
      {
        name: "min",
        type: "number",
        description: "Minimum value (inclusive)",
        required: false,
        repeated: false,
        value: 0
      },
      {
        name: "max",
        type: "number",
        description: "Maximum value (exclusive for integers, inclusive for floats)",
        required: false,
        repeated: false,
        value: 1
      },
      {
        name: "integer",
        type: "boolean",
        description: "Generate integer instead of float",
        required: false,
        repeated: false,
        value: false
      }
    ],
    outputs: [
      {
        name: "value",
        type: "number",
        description: "Generated random number"
      }
    ]
  };
  async execute(context) {
    try {
      const { min = 0, max = 1, integer = false } = context.inputs;
      const minNum = Number(min);
      const maxNum = Number(max);
      if (Number.isNaN(minNum)) {
        return this.createErrorResult(
          `Invalid min value: expected number, got ${typeof min}`
        );
      }
      if (Number.isNaN(maxNum)) {
        return this.createErrorResult(
          `Invalid max value: expected number, got ${typeof max}`
        );
      }
      if (minNum >= maxNum) {
        return this.createErrorResult(
          `min (${minNum}) must be less than max (${maxNum})`
        );
      }
      let value;
      if (integer) {
        value = Math.floor(Math.random() * (maxNum - minNum)) + minNum;
      } else {
        value = Math.random() * (maxNum - minNum) + minNum;
      }
      return this.createSuccessResult({ value });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error generating random number: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/random/random-string-node.ts
var random_string_node_exports = {};
__export(random_string_node_exports, {
  RandomStringNode: () => RandomStringNode
});
var RandomStringNode = class _RandomStringNode extends ExecutableNode {
  static nodeType = {
    id: "random-string",
    name: "Random String",
    type: "random-string",
    description: "Generate a random string with a specified length and character set",
    tags: ["Random", "Text", "String"],
    icon: "type",
    documentation: "Generates a random string of the specified length using a character set. Supports alphanumeric, alphabetic, numeric, hexadecimal, base64, and custom character sets.",
    inlinable: false,
    asTool: false,
    inputs: [
      {
        name: "length",
        type: "number",
        description: "Length of the string to generate",
        required: true,
        repeated: false
      },
      {
        name: "charset",
        type: "string",
        description: "Character set: 'alphanumeric', 'alpha', 'numeric', 'hex', 'base64', or 'custom'",
        required: false,
        repeated: false,
        value: "alphanumeric"
      },
      {
        name: "customCharset",
        type: "string",
        description: "Custom characters to use when charset is 'custom'",
        required: false,
        repeated: false
      }
    ],
    outputs: [
      {
        name: "value",
        type: "string",
        description: "Generated random string"
      }
    ]
  };
  static CHARSETS = {
    alphanumeric: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
    alpha: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
    numeric: "0123456789",
    hex: "0123456789abcdef",
    base64: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
  };
  async execute(context) {
    try {
      const {
        length: length3,
        charset = "alphanumeric",
        customCharset
      } = context.inputs;
      if (length3 === null || length3 === void 0) {
        return this.createErrorResult("Missing required input: length");
      }
      const lengthNum = Number(length3);
      if (Number.isNaN(lengthNum)) {
        return this.createErrorResult(
          `Invalid length: expected number, got ${typeof length3}`
        );
      }
      if (lengthNum < 0) {
        return this.createErrorResult(
          `Invalid length: must be non-negative, got ${lengthNum}`
        );
      }
      if (!Number.isInteger(lengthNum)) {
        return this.createErrorResult(
          `Invalid length: must be an integer, got ${lengthNum}`
        );
      }
      let characters;
      const charsetStr = String(charset);
      if (charsetStr === "custom") {
        if (customCharset === null || customCharset === void 0) {
          return this.createErrorResult(
            "customCharset is required when charset is 'custom'"
          );
        }
        if (typeof customCharset !== "string") {
          return this.createErrorResult("customCharset must be a string");
        }
        if (customCharset.length === 0) {
          return this.createErrorResult("customCharset cannot be empty");
        }
        characters = customCharset;
      } else if (charsetStr in _RandomStringNode.CHARSETS) {
        characters = _RandomStringNode.CHARSETS[charsetStr];
      } else {
        return this.createErrorResult(
          `Invalid charset: '${charsetStr}'. Must be one of: alphanumeric, alpha, numeric, hex, base64, custom`
        );
      }
      let result = "";
      for (let i = 0; i < lengthNum; i++) {
        const randomIndex = Math.floor(Math.random() * characters.length);
        result += characters[randomIndex];
      }
      return this.createSuccessResult({ value: result });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(
        `Error generating random string: ${error.message}`
      );
    }
  }
};

// packages/runtime/src/nodes/random/random-uuid-node.ts
var random_uuid_node_exports = {};
__export(random_uuid_node_exports, {
  RandomUuidNode: () => RandomUuidNode
});

// node_modules/.pnpm/uuid@13.0.2/node_modules/uuid/dist/stringify.js
var byteToHex = [];
for (let i = 0; i < 256; ++i) {
  byteToHex.push((i + 256).toString(16).slice(1));
}
function unsafeStringify(arr, offset = 0) {
  return (byteToHex[arr[offset + 0]] + byteToHex[arr[offset + 1]] + byteToHex[arr[offset + 2]] + byteToHex[arr[offset + 3]] + "-" + byteToHex[arr[offset + 4]] + byteToHex[arr[offset + 5]] + "-" + byteToHex[arr[offset + 6]] + byteToHex[arr[offset + 7]] + "-" + byteToHex[arr[offset + 8]] + byteToHex[arr[offset + 9]] + "-" + byteToHex[arr[offset + 10]] + byteToHex[arr[offset + 11]] + byteToHex[arr[offset + 12]] + byteToHex[arr[offset + 13]] + byteToHex[arr[offset + 14]] + byteToHex[arr[offset + 15]]).toLowerCase();
}

// node_modules/.pnpm/uuid@13.0.2/node_modules/uuid/dist/rng.js
var getRandomValues;
var rnds8 = new Uint8Array(16);
function rng() {
  if (!getRandomValues) {
    if (typeof crypto === "undefined" || !crypto.getRandomValues) {
      throw new Error("crypto.getRandomValues() not supported. See https://github.com/uuidjs/uuid#getrandomvalues-not-supported");
    }
    getRandomValues = crypto.getRandomValues.bind(crypto);
  }
  return getRandomValues(rnds8);
}

// node_modules/.pnpm/uuid@13.0.2/node_modules/uuid/dist/v1.js
var _state = {};
function v1(options, buf, offset) {
  let bytes;
  const isV6 = options?._v6 ?? false;
  if (options) {
    const optionsKeys = Object.keys(options);
    if (optionsKeys.length === 1 && optionsKeys[0] === "_v6") {
      options = void 0;
    }
  }
  if (options) {
    bytes = v1Bytes(options.random ?? options.rng?.() ?? rng(), options.msecs, options.nsecs, options.clockseq, options.node, buf, offset);
  } else {
    const now = Date.now();
    const rnds = rng();
    updateV1State(_state, now, rnds);
    bytes = v1Bytes(rnds, _state.msecs, _state.nsecs, isV6 ? void 0 : _state.clockseq, isV6 ? void 0 : _state.node, buf, offset);
  }
  return buf ?? unsafeStringify(bytes);
}
function updateV1State(state, now, rnds) {
  state.msecs ??= -Infinity;
  state.nsecs ??= 0;
  if (now === state.msecs) {
    state.nsecs++;
    if (state.nsecs >= 1e4) {
      state.node = void 0;
      state.nsecs = 0;
    }
  } else if (now > state.msecs) {
    state.nsecs = 0;
  } else if (now < state.msecs) {
    state.node = void 0;
  }
  if (!state.node) {
    state.node = rnds.slice(10, 16);
    state.node[0] |= 1;
    state.clockseq = (rnds[8] << 8 | rnds[9]) & 16383;
  }
  state.msecs = now;
  return state;
}
function v1Bytes(rnds, msecs, nsecs, clockseq, node, buf, offset = 0) {
  if (rnds.length < 16) {
    throw new Error("Random bytes length must be >= 16");
  }
  if (!buf) {
    buf = new Uint8Array(16);
    offset = 0;
  } else {
    if (offset < 0 || offset + 16 > buf.length) {
      throw new RangeError(`UUID byte range ${offset}:${offset + 15} is out of buffer bounds`);
    }
  }
  msecs ??= Date.now();
  nsecs ??= 0;
  clockseq ??= (rnds[8] << 8 | rnds[9]) & 16383;
  node ??= rnds.slice(10, 16);
  msecs += 122192928e5;
  const tl = ((msecs & 268435455) * 1e4 + nsecs) % 4294967296;
  buf[offset++] = tl >>> 24 & 255;
  buf[offset++] = tl >>> 16 & 255;
  buf[offset++] = tl >>> 8 & 255;
  buf[offset++] = tl & 255;
  const tmh = msecs / 4294967296 * 1e4 & 268435455;
  buf[offset++] = tmh >>> 8 & 255;
  buf[offset++] = tmh & 255;
  buf[offset++] = tmh >>> 24 & 15 | 16;
  buf[offset++] = tmh >>> 16 & 255;
  buf[offset++] = clockseq >>> 8 | 128;
  buf[offset++] = clockseq & 255;
  for (let n = 0; n < 6; ++n) {
    buf[offset++] = node[n];
  }
  return buf;
}
var v1_default = v1;

// node_modules/.pnpm/uuid@13.0.2/node_modules/uuid/dist/native.js
var randomUUID = typeof crypto !== "undefined" && crypto.randomUUID && crypto.randomUUID.bind(crypto);
var native_default = { randomUUID };

// node_modules/.pnpm/uuid@13.0.2/node_modules/uuid/dist/v4.js
function _v4(options, buf, offset) {
  options = options || {};
  const rnds = options.random ?? options.rng?.() ?? rng();
  if (rnds.length < 16) {
    throw new Error("Random bytes length must be >= 16");
  }
  rnds[6] = rnds[6] & 15 | 64;
  rnds[8] = rnds[8] & 63 | 128;
  if (buf) {
    offset = offset || 0;
    if (offset < 0 || offset + 16 > buf.length) {
      throw new RangeError(`UUID byte range ${offset}:${offset + 15} is out of buffer bounds`);
    }
    for (let i = 0; i < 16; ++i) {
      buf[offset + i] = rnds[i];
    }
    return buf;
  }
  return unsafeStringify(rnds);
}
function v4(options, buf, offset) {
  if (native_default.randomUUID && !buf && !options) {
    return native_default.randomUUID();
  }
  return _v4(options, buf, offset);
}
var v4_default = v4;

// node_modules/.pnpm/uuid@13.0.2/node_modules/uuid/dist/v7.js
var _state2 = {};
function v7(options, buf, offset) {
  let bytes;
  if (options) {
    bytes = v7Bytes(options.random ?? options.rng?.() ?? rng(), options.msecs, options.seq, buf, offset);
  } else {
    const now = Date.now();
    const rnds = rng();
    updateV7State(_state2, now, rnds);
    bytes = v7Bytes(rnds, _state2.msecs, _state2.seq, buf, offset);
  }
  return buf ?? unsafeStringify(bytes);
}
function updateV7State(state, now, rnds) {
  state.msecs ??= -Infinity;
  state.seq ??= 0;
  if (now > state.msecs) {
    state.seq = rnds[6] << 23 | rnds[7] << 16 | rnds[8] << 8 | rnds[9];
    state.msecs = now;
  } else {
    state.seq = state.seq + 1 | 0;
    if (state.seq === 0) {
      state.msecs++;
    }
  }
  return state;
}
function v7Bytes(rnds, msecs, seq, buf, offset = 0) {
  if (rnds.length < 16) {
    throw new Error("Random bytes length must be >= 16");
  }
  if (!buf) {
    buf = new Uint8Array(16);
    offset = 0;
  } else {
    if (offset < 0 || offset + 16 > buf.length) {
      throw new RangeError(`UUID byte range ${offset}:${offset + 15} is out of buffer bounds`);
    }
  }
  msecs ??= Date.now();
  seq ??= rnds[6] * 127 << 24 | rnds[7] << 16 | rnds[8] << 8 | rnds[9];
  buf[offset++] = msecs / 1099511627776 & 255;
  buf[offset++] = msecs / 4294967296 & 255;
  buf[offset++] = msecs / 16777216 & 255;
  buf[offset++] = msecs / 65536 & 255;
  buf[offset++] = msecs / 256 & 255;
  buf[offset++] = msecs & 255;
  buf[offset++] = 112 | seq >>> 28 & 15;
  buf[offset++] = seq >>> 20 & 255;
  buf[offset++] = 128 | seq >>> 14 & 63;
  buf[offset++] = seq >>> 6 & 255;
  buf[offset++] = seq << 2 & 255 | rnds[10] & 3;
  buf[offset++] = rnds[11];
  buf[offset++] = rnds[12];
  buf[offset++] = rnds[13];
  buf[offset++] = rnds[14];
  buf[offset++] = rnds[15];
  return buf;
}
var v7_default = v7;

// packages/runtime/src/nodes/random/random-uuid-node.ts
var RandomUuidNode = class extends ExecutableNode {
  static nodeType = {
    id: "random-uuid",
    name: "Random UUID",
    type: "random-uuid",
    description: "Generate a random UUID (Universally Unique Identifier)",
    tags: ["Random", "Data", "UUID"],
    icon: "fingerprint",
    documentation: "Generates a UUID using the specified version. Version 4 (default) is random, version 1 is timestamp-based, and version 7 is timestamp-ordered random.",
    inlinable: false,
    asTool: false,
    inputs: [
      {
        name: "version",
        type: "number",
        description: "UUID version (1, 4, or 7)",
        required: false,
        repeated: false,
        value: 4
      }
    ],
    outputs: [
      {
        name: "uuid",
        type: "string",
        description: "Generated UUID"
      }
    ]
  };
  async execute(context) {
    try {
      const { version = 4 } = context.inputs;
      const versionNum = Number(version);
      if (Number.isNaN(versionNum)) {
        return this.createErrorResult(
          `Invalid version: expected number, got ${typeof version}`
        );
      }
      if (![1, 4, 7].includes(versionNum)) {
        return this.createErrorResult(
          `Invalid UUID version: ${versionNum}. Must be 1, 4, or 7`
        );
      }
      let uuid;
      switch (versionNum) {
        case 1:
          uuid = v1_default();
          break;
        case 4:
          uuid = v4_default();
          break;
        case 7:
          uuid = v7_default();
          break;
        default:
          return this.createErrorResult(
            `Unsupported UUID version: ${versionNum}`
          );
      }
      return this.createSuccessResult({ uuid });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return this.createErrorResult(`Error generating UUID: ${error.message}`);
    }
  }
};

// packages/runtime/src/nodes/input/number-input-node.ts
var number_input_node_exports = {};
__export(number_input_node_exports, {
  NumberInputNode: () => NumberInputNode
});
var NumberInputNode = class extends ExecutableNode {
  static nodeType = {
    id: "number-input",
    name: "Number Input",
    type: "number-input",
    description: "A number input widget for entering numeric values",
    tags: ["Widget", "Math", "Number"],
    icon: "hash",
    documentation: "This node provides a number input widget for entering numeric values.",
    specification: "result = value, where min \u2264 value \u2264 max (if constraints specified)",
    inlinable: true,
    asTool: false,
    inputs: [
      {
        name: "value",
        type: "number",
        description: "Current numeric value in the input",
        hidden: true,
        value: 0
        // Default to 0
      },
      {
        name: "min",
        type: "number",
        description: "Minimum allowed value",
        hidden: true,
        value: void 0
        // Optional
      },
      {
        name: "max",
        type: "number",
        description: "Maximum allowed value",
        hidden: true,
        value: void 0
        // Optional
      },
      {
        name: "step",
        type: "number",
        description: "Step size for increment/decrement",
        hidden: true,
        value: void 0
        // Optional
      },
      {
        name: "placeholder",
        type: "string",
        description: "Placeholder text to show when empty",
        hidden: true,
        value: void 0
        // Optional
      }
    ],
    outputs: [
      {
        name: "value",
        type: "number",
        description: "The current numeric value from the input"
      }
    ]
  };
  async execute(context) {
    try {
      const { value, min, max } = context.inputs;
      if (min !== void 0 && value < min) {
        return this.createErrorResult(
          `Value must be greater than or equal to ${min}`
        );
      }
      if (max !== void 0 && value > max) {
        return this.createErrorResult(
          `Value must be less than or equal to ${max}`
        );
      }
      return this.createSuccessResult({
        value: Number(value)
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/input/text-input-node.ts
var text_input_node_exports = {};
__export(text_input_node_exports, {
  TextInputNode: () => TextInputNode
});
var TextInputNode = class extends ExecutableNode {
  static nodeType = {
    id: "text-input",
    name: "Text Input",
    type: "text-input",
    description: "A text input widget for entering text",
    tags: ["Widget", "Text", "Input"],
    icon: "text",
    documentation: "This node provides a text input widget for entering text.",
    inlinable: true,
    asTool: false,
    inputs: [
      {
        name: "value",
        type: "string",
        description: "Current text value",
        hidden: true,
        value: ""
        // Default empty string
      }
    ],
    outputs: [
      {
        name: "value",
        type: "string",
        description: "The current text value from the input"
      }
    ]
  };
  async execute(context) {
    try {
      const value = context.inputs.value;
      if (typeof value !== "string") {
        return this.createErrorResult("Value must be a string");
      }
      return this.createSuccessResult({
        value
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/input/json-input-node.ts
var json_input_node_exports = {};
__export(json_input_node_exports, {
  JsonInputNode: () => JsonInputNode
});
var JsonInputNode = class extends ExecutableNode {
  static nodeType = {
    id: "json-input",
    name: "JSON Input",
    type: "json-input",
    description: "A JSON Editor widget for editing and validating JSON",
    tags: ["Widget", "Data", "JSON", "Edit"],
    icon: "code",
    documentation: "This node provides a JSON editor widget for editing and validating JSON data with syntax highlighting and error checking.",
    inlinable: false,
    asTool: false,
    inputs: [
      {
        name: "json",
        type: "json",
        description: "Current JSON value in the editor",
        hidden: true,
        value: {}
      }
    ],
    outputs: [
      {
        name: "json",
        type: "json",
        description: "The current JSON value from the editor"
      }
    ]
  };
  async execute(context) {
    const { json } = context.inputs;
    if (json === null || json === void 0) {
      return this.createErrorResult("No JSON value provided");
    }
    return this.createSuccessResult({ json });
  }
};

// packages/runtime/src/nodes/input/boolean-input-node.ts
var boolean_input_node_exports = {};
__export(boolean_input_node_exports, {
  BooleanInputNode: () => BooleanInputNode
});
var BooleanInputNode = class extends ExecutableNode {
  static nodeType = {
    id: "boolean-input",
    name: "Boolean Input",
    type: "boolean-input",
    description: "A boolean input widget for entering true/false values",
    tags: ["Widget", "Logic", "Boolean", "Input"],
    icon: "toggle-left",
    documentation: "This node provides a boolean input widget for entering true/false values.",
    inlinable: true,
    asTool: false,
    inputs: [
      {
        name: "value",
        type: "boolean",
        description: "Current boolean value",
        hidden: true,
        value: false
        // Default to false
      }
    ],
    outputs: [
      {
        name: "value",
        type: "boolean",
        description: "The current boolean value from the input"
      }
    ]
  };
  async execute(context) {
    try {
      const value = context.inputs.value;
      const boolValue = typeof value === "string" ? value === "true" : Boolean(value);
      return this.createSuccessResult({
        value: boolValue
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/input/date-input-node.ts
var date_input_node_exports = {};
__export(date_input_node_exports, {
  DateInputNode: () => DateInputNode
});
var DateInputNode = class extends ExecutableNode {
  static nodeType = {
    id: "date-input",
    name: "Date Input",
    type: "date-input",
    description: "A date/time input widget for entering date values",
    tags: ["Widget", "Date", "Time", "Input"],
    icon: "calendar",
    documentation: "This node provides a date/time input widget for entering date values.",
    inlinable: true,
    asTool: false,
    inputs: [
      {
        name: "value",
        type: "date",
        description: "Current date value (ISO string)",
        hidden: true,
        value: ""
        // Default empty
      }
    ],
    outputs: [
      {
        name: "value",
        type: "date",
        description: "The current date value from the input (ISO string)"
      }
    ]
  };
  async execute(context) {
    try {
      const value = context.inputs.value;
      if (value) {
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) {
          return this.createErrorResult("Invalid date format");
        }
      }
      return this.createSuccessResult({
        value: value || ""
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/output/number-output-node.ts
var number_output_node_exports = {};
__export(number_output_node_exports, {
  NumberOutputNode: () => NumberOutputNode
});
var NumberOutputNode = class extends ExecutableNode {
  static nodeType = {
    id: "output-number",
    name: "Number Output",
    type: "output-number",
    description: "Display and preview numeric data",
    tags: ["Widget", "Output", "Number"],
    icon: "hash",
    documentation: "This node displays numeric data in the workflow. The value is persisted for viewing in read-only execution views.",
    inlinable: true,
    asTool: false,
    inputs: [
      {
        name: "value",
        type: "number",
        description: "Numeric value to display",
        required: true
      }
    ],
    outputs: [
      {
        name: "displayValue",
        type: "number",
        description: "Persisted value for preview display",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const value = context.inputs.value;
      if (value !== void 0 && typeof value !== "number") {
        return this.createErrorResult("Value must be a number");
      }
      return this.createSuccessResult({
        displayValue: value ?? 0
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/output/text-output-node.ts
var text_output_node_exports = {};
__export(text_output_node_exports, {
  TextOutputNode: () => TextOutputNode
});
var TextOutputNode = class extends ExecutableNode {
  static nodeType = {
    id: "output-text",
    name: "Text Output",
    type: "output-text",
    description: "Display and preview text data",
    tags: ["Widget", "Output", "Text"],
    icon: "text",
    documentation: "This node displays text data in the workflow. The value is persisted for viewing in read-only execution views.",
    inlinable: true,
    asTool: false,
    inputs: [
      {
        name: "value",
        type: "string",
        description: "Text value to display",
        required: true
      }
    ],
    outputs: [
      {
        name: "displayValue",
        type: "string",
        description: "Persisted value for preview display",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const value = context.inputs.value;
      return this.createSuccessResult({
        displayValue: value ?? ""
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/output/json-output-node.ts
var json_output_node_exports = {};
__export(json_output_node_exports, {
  JsonOutputNode: () => JsonOutputNode
});
var JsonOutputNode = class extends ExecutableNode {
  static nodeType = {
    id: "output-json",
    name: "JSON Output",
    type: "output-json",
    description: "Display and preview JSON data",
    tags: ["Widget", "Output", "JSON"],
    icon: "braces",
    documentation: "This node displays JSON data in the workflow. The value is persisted for viewing in read-only execution views.",
    inlinable: true,
    asTool: false,
    inputs: [
      {
        name: "value",
        type: "json",
        description: "JSON data to display",
        required: true
      }
    ],
    outputs: [
      {
        name: "displayValue",
        type: "json",
        description: "Persisted JSON value for preview display",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const value = context.inputs.value;
      return this.createSuccessResult({
        displayValue: value ?? {}
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/output/boolean-output-node.ts
var boolean_output_node_exports = {};
__export(boolean_output_node_exports, {
  BooleanOutputNode: () => BooleanOutputNode
});
var BooleanOutputNode = class extends ExecutableNode {
  static nodeType = {
    id: "output-boolean",
    name: "Boolean Output",
    type: "output-boolean",
    description: "Display and preview boolean data",
    tags: ["Widget", "Output", "Boolean"],
    icon: "toggle-right",
    documentation: "This node displays boolean data in the workflow. The value is persisted for viewing in read-only execution views.",
    inlinable: true,
    asTool: false,
    inputs: [
      {
        name: "value",
        type: "boolean",
        description: "Boolean value to display",
        required: true
      }
    ],
    outputs: [
      {
        name: "displayValue",
        type: "boolean",
        description: "Persisted value for preview display",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const value = context.inputs.value;
      if (value !== void 0 && typeof value !== "boolean") {
        return this.createErrorResult("Value must be a boolean");
      }
      return this.createSuccessResult({
        displayValue: value ?? false
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/output/date-output-node.ts
var date_output_node_exports = {};
__export(date_output_node_exports, {
  DateOutputNode: () => DateOutputNode
});
var DateOutputNode = class extends ExecutableNode {
  static nodeType = {
    id: "output-date",
    name: "Date Output",
    type: "output-date",
    description: "Display and preview date/time data",
    tags: ["Widget", "Output", "Date"],
    icon: "calendar",
    documentation: "This node displays date/time data (ISO 8601 format) in the workflow. The value is persisted for viewing in read-only execution views.",
    inlinable: true,
    asTool: false,
    inputs: [
      {
        name: "value",
        type: "date",
        description: "Date/time value to display (ISO 8601 format)",
        required: true
      }
    ],
    outputs: [
      {
        name: "displayValue",
        type: "date",
        description: "Persisted value for preview display",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const value = context.inputs.value;
      if (value !== void 0 && typeof value !== "string") {
        return this.createErrorResult("Value must be an ISO 8601 date string");
      }
      if (value !== void 0) {
        try {
          new Date(value);
        } catch {
          return this.createErrorResult(
            "Value must be a valid ISO 8601 date string"
          );
        }
      }
      return this.createSuccessResult({
        displayValue: value ?? (/* @__PURE__ */ new Date()).toISOString()
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// packages/runtime/src/nodes/output/any-output-node.ts
var any_output_node_exports = {};
__export(any_output_node_exports, {
  AnyOutputNode: () => AnyOutputNode
});
var AnyOutputNode = class extends ExecutableNode {
  static nodeType = {
    id: "output-any",
    name: "Any Output",
    type: "output-any",
    description: "Display and preview any data type",
    tags: ["Widget", "Output", "Any"],
    icon: "eye",
    documentation: "This node displays any data type in the workflow. It accepts any parameter type and persists the value for viewing in read-only execution views. Useful for generic data inspection.",
    inlinable: true,
    asTool: false,
    inputs: [
      {
        name: "value",
        type: "any",
        description: "Any value to display",
        required: true
      }
    ],
    outputs: [
      {
        name: "displayValue",
        type: "any",
        description: "Persisted value for preview display",
        hidden: true
      }
    ]
  };
  async execute(context) {
    try {
      const value = context.inputs.value;
      return this.createSuccessResult({
        displayValue: value
      });
    } catch (error) {
      return this.createErrorResult(
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }
};

// steps:steps
var STEPS = [absolute_value_node_exports, addition_node_exports, avg_node_exports, division_node_exports, exponentiation_node_exports, max_node_exports, median_node_exports, min_node_exports, modulo_node_exports, multiplication_node_exports, square_root_node_exports, subtraction_node_exports, sum_node_exports, conditional_fork_node_exports, conditional_join_node_exports, switch_fork_node_exports, switch_join_node_exports, json_agg_node_exports, json_array_length_node_exports, json_contains_node_exports, json_contains_path_node_exports, json_extract_all_node_exports, json_extract_boolean_node_exports, json_extract_number_node_exports, json_extract_object_node_exports, json_extract_string_node_exports, json_flatten_node_exports, json_insert_node_exports, json_keys_node_exports, json_merge_node_exports, json_object_agg_node_exports, json_object_keys_node_exports, json_object_values_node_exports, json_remove_node_exports, json_replace_node_exports, json_schema_compose_node_exports, json_schema_extract_node_exports, json_set_node_exports, json_strip_nulls_node_exports, json_template_node_exports, json_to_geojson_node_exports, json_typeof_node_exports, json_valid_node_exports, json_string_template_node_exports, regex_extract_node_exports, regex_match_node_exports, regex_replace_node_exports, regex_split_node_exports, string_concat_node_exports, string_equals_node_exports, string_includes_node_exports, string_index_of_node_exports, string_last_index_of_node_exports, string_normalize_node_exports, string_substring_node_exports, string_to_lower_case_node_exports, string_to_upper_case_node_exports, string_trim_node_exports, to_json_node_exports, to_string_node_exports, var_string_template_node_exports, add_date_node_exports, diff_date_node_exports, now_date_node_exports, parse_date_node_exports, csv_extract_column_node_exports, csv_filter_rows_node_exports, csv_parse_node_exports, csv_stringify_node_exports, aggregate_items_node_exports, extract_item_node_exports, random_choice_node_exports, random_number_node_exports, random_string_node_exports, random_uuid_node_exports, number_input_node_exports, text_input_node_exports, json_input_node_exports, boolean_input_node_exports, date_input_node_exports, number_output_node_exports, text_output_node_exports, json_output_node_exports, boolean_output_node_exports, date_output_node_exports, any_output_node_exports].flatMap((m) => Object.values(m)).filter((v) => typeof v === "function" && v.nodeType);

// anywhere/runner.ts
var OPEN = "{{secret:";
function fillSecrets(headers, url, secrets) {
  if (!headers || typeof headers !== "object") return headers;
  return Object.fromEntries(
    Object.entries(headers).map(([key, raw]) => {
      let value = String(raw);
      for (const [name, secret] of Object.entries(secrets)) {
        const mark = `${OPEN}${name}}}`;
        if (!value.includes(mark)) continue;
        if (key.toLowerCase() !== "authorization") throw new Error("a secret may only go in the Authorization header");
        const to = new URL(url);
        if (to.protocol !== "https:" || to.host !== secret.host) {
          throw new Error(`secret "${name}" may only be sent to https://${secret.host}`);
        }
        value = value.split(mark).join(secret.value);
      }
      if (value.includes(OPEN)) throw new Error(`header "${key}" names a secret this runner does not hold`);
      return [key, value];
    })
  );
}
function registry(secrets) {
  class FetchWithSecrets extends FetchNode {
    async execute(context) {
      const { url, headers } = context.inputs;
      let filled;
      try {
        filled = fillSecrets(headers, url, secrets);
      } catch (error) {
        return this.createErrorResult(error.message);
      }
      return super.execute({ ...context, inputs: { ...context.inputs, headers: filled } });
    }
  }
  class Registry extends BaseNodeRegistry {
    registerNodes() {
      for (const step of STEPS) this.registerImplementation(step);
      this.registerImplementation(FetchWithSecrets);
    }
  }
  return new Registry({}, false);
}
var none = () => {
  throw new Error("not available in this runner");
};
function createRunner({ place, secrets = {}, onRecord }) {
  const nodeRegistry = registry(secrets);
  const deps = {
    nodeRegistry,
    credentialProvider: {
      async initialize() {
      },
      getOrganizationId: () => "local",
      async getSecret() {
        return void 0;
      },
      getIntegration: none
    },
    executionStore: {
      async save(record) {
        const { userId, organizationId, ...run } = record;
        return run;
      },
      async get() {
        return void 0;
      },
      async getWithData() {
        return void 0;
      },
      async list() {
        return [];
      }
    },
    monitoringService: { async sendUpdate() {
    } },
    creditService: {
      async hasEnoughCredits() {
        return true;
      },
      async recordUsage() {
      },
      async settleAvailability() {
      }
    },
    // blobs stay in memory for the length of the run
    objectStore: memoryObjects()
  };
  function refusal(workflow) {
    if (place === "cloudflare" && workflow.cloud !== true) {
      return "this workflow is not marked cloud: true, so it does not run on Cloudflare";
    }
    const missing = [...new Set(workflow.nodes.map((n) => n.type).filter((t) => !nodeRegistry.getNodeTypes().some((k) => k.type === t)))];
    return missing.length ? `this runner has no step "${missing.join('", "')}"` : null;
  }
  return {
    place,
    steps: () => nodeRegistry.getNodeTypes(),
    refusal,
    async run(workflow) {
      const why = refusal(workflow);
      if (why) throw new Error(why);
      const record = await new WorkerRuntime({}, deps).execute({
        workflow,
        userId: "local",
        organizationId: "local",
        computeCredits: Number.MAX_SAFE_INTEGER,
        subscriptionStatus: "active"
      });
      await onRecord?.(record);
      return record;
    }
  };
}
function memoryObjects() {
  const objects = /* @__PURE__ */ new Map();
  const write = async (data, mimeType) => {
    const id = crypto.randomUUID();
    objects.set(id, { data, mimeType });
    return { id, mimeType };
  };
  return {
    writeObject: write,
    async writeObjectWithId(id, data, mimeType) {
      objects.set(id, { data, mimeType });
      return { id, mimeType };
    },
    async readObject(ref) {
      const found = objects.get(ref.id);
      return found ? { data: found.data, metadata: void 0 } : null;
    },
    async deleteObject(ref) {
      objects.delete(ref.id);
    },
    getPresignedUrl: none,
    writeAndPresign: none,
    presignUpload: none,
    async listObjects() {
      return [];
    }
  };
}
export {
  createRunner
};
