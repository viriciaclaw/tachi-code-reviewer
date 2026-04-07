/**
 * @tachi/code-reviewer — A2A-compliant agent server
 * 
 * Implements Google A2A v1.0 protocol endpoints:
 *   POST /tasks/send       — synchronous task execution
 *   GET  /tasks/:id        — task status/result retrieval
 *   GET  /health           — health check
 *   GET  /.well-known/agent.json — A2A Agent Card
 * 
 * Uses pi-agent-core as the runtime engine.
 * Reads SOUL.md + RULES.md for system prompt.
 * BYOK: API key passed per-request in the task payload.
 */

import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Agent } from "@mariozechner/pi-agent-core";
import { getModel, streamSimple, getEnvApiKey } from "@mariozechner/pi-ai";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

// ─── Load agent identity ───────────────────────────────────────────
const SOUL = readFileSync(join(ROOT, "SOUL.md"), "utf-8");
const RULES = readFileSync(join(ROOT, "RULES.md"), "utf-8");
const SYSTEM_PROMPT = `${SOUL}\n\n${RULES}`;

// ─── Config ────────────────────────────────────────────────────────
const PORT = parseInt(process.env.PORT || "8420", 10);
const DEFAULT_MODEL_PROVIDER = process.env.MODEL_PROVIDER || "google";
const DEFAULT_MODEL_ID = process.env.MODEL_ID || "gemini-2.5-flash";

// ─── Task store (in-memory for V1) ────────────────────────────────
const tasks = new Map();

// ─── A2A Agent Card ────────────────────────────────────────────────
const AGENT_CARD = {
  name: "@tachi/code-reviewer",
  description: "Expert code reviewer. Finds bugs, security vulnerabilities, performance issues. Returns structured findings with severity, line numbers, and fixes.",
  url: `http://localhost:${PORT}`,
  version: "0.1.0",
  capabilities: {
    streaming: false,
    pushNotifications: false,
  },
  authentication: {
    schemes: ["bearer"],
  },
  defaultInputModes: ["text/plain", "application/json"],
  defaultOutputModes: ["application/json"],
  skills: [
    {
      id: "code-review",
      name: "Code Review",
      description: "Analyze code for bugs, security, performance, and maintainability issues",
      tags: ["code-review", "security", "bugs", "performance"],
      examples: [
        "Review this Python function for security issues",
        "Find bugs in this TypeScript module",
        "Performance review of this Go handler",
      ],
    },
  ],
};

// ─── Helpers ───────────────────────────────────────────────────────
function generateId() {
  return `task_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString()));
      } catch (e) {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function respond(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

// ─── Extract API key (BYOK) ───────────────────────────────────────
function resolveApiKey(payload, provider) {
  // Priority: per-request BYOK key > env var
  if (payload?.metadata?.api_key) return payload.metadata.api_key;
  if (payload?.metadata?.apiKey) return payload.metadata.apiKey;
  return getEnvApiKey(provider) || process.env.GEMINI_API_KEY;
}

// ─── Resolve model from request or defaults ────────────────────────
function resolveModel(payload) {
  const provider = payload?.metadata?.model_provider || DEFAULT_MODEL_PROVIDER;
  const modelId = payload?.metadata?.model_id || DEFAULT_MODEL_ID;
  return { model: getModel(provider, modelId), provider };
}

// ─── Run agent ─────────────────────────────────────────────────────
async function runAgent(taskInput, apiKey, model) {
  const agent = new Agent({
    initialState: {
      systemPrompt: SYSTEM_PROMPT,
      model: model,
      thinkingLevel: "off",
    },
    getApiKey: (provider) => apiKey,
    streamFn: streamSimple,
  });

  // Track token usage — pi-ai uses 'input'/'output' not 'inputTokens'/'outputTokens'
  let usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0, cost: 0 };
  
  agent.subscribe((event) => {
    if (event.type === "message_end" && event.message?.role === "assistant") {
      const msg = event.message;
      if (msg.usage) {
        usage.inputTokens += msg.usage.input || msg.usage.inputTokens || 0;
        usage.outputTokens += msg.usage.output || msg.usage.outputTokens || 0;
        usage.totalTokens += msg.usage.totalTokens || ((msg.usage.input || 0) + (msg.usage.output || 0));
        if (msg.usage.cost) usage.cost += msg.usage.cost.total || 0;
      }
    }
  });

  const startTime = Date.now();
  await agent.prompt(taskInput);
  await agent.waitForIdle();
  const elapsed = Date.now() - startTime;

  // Extract assistant response
  const assistantMessages = agent.state.messages.filter((m) => m.role === "assistant");
  const lastMessage = assistantMessages[assistantMessages.length - 1];
  
  let responseText = "";
  if (lastMessage?.content) {
    for (const block of lastMessage.content) {
      if (block.type === "text") responseText += block.text;
    }
  }

  return { responseText, usage, elapsed };
}

// ─── Route handlers ────────────────────────────────────────────────

// POST /tasks/send — A2A task execution
async function handleTaskSend(req, res) {
  let body;
  try {
    body = await parseBody(req);
  } catch {
    return respond(res, 400, { error: "Invalid JSON body" });
  }

  // Extract task input from A2A message format
  const taskId = body.id || generateId();
  const message = body.message || body;
  
  // Support both A2A DataPart format and simple text
  let taskInput = "";
  if (message.parts) {
    // A2A format: array of parts
    for (const part of message.parts) {
      if (part.type === "text") taskInput += part.text;
      else if (part.kind === "tachi/task-execute" && part.data?.input) {
        taskInput = typeof part.data.input === "string" 
          ? part.data.input 
          : JSON.stringify(part.data.input);
      }
    }
  } else if (message.text) {
    taskInput = message.text;
  } else if (typeof message === "string") {
    taskInput = message;
  } else if (body.input) {
    taskInput = typeof body.input === "string" ? body.input : JSON.stringify(body.input);
  }

  if (!taskInput.trim()) {
    return respond(res, 400, { error: "No task input provided" });
  }

  // Resolve BYOK key and model
  const { model, provider } = resolveModel(body);
  const apiKey = resolveApiKey(body, provider);
  
  if (!apiKey) {
    return respond(res, 401, { 
      error: "No API key. Provide metadata.api_key (BYOK) or set GEMINI_API_KEY env var." 
    });
  }

  // Create task record
  const task = {
    id: taskId,
    status: "working",
    created_at: new Date().toISOString(),
    input: taskInput.slice(0, 200) + (taskInput.length > 200 ? "..." : ""),
  };
  tasks.set(taskId, task);

  try {
    const { responseText, usage, elapsed } = await runAgent(taskInput, apiKey, model);
    
    task.status = "completed";
    task.completed_at = new Date().toISOString();
    task.output = responseText;
    task.usage = usage;
    task.elapsed_ms = elapsed;

    // A2A response format
    respond(res, 200, {
      id: taskId,
      status: "completed",
      message: {
        role: "agent",
        parts: [
          { type: "text", text: responseText },
          {
            kind: "tachi/task-output",
            data: {
              output: responseText,
              usage: usage,
              elapsed_ms: elapsed,
              model: `${provider}/${model.id}`,
            },
          },
        ],
      },
    });
  } catch (err) {
    task.status = "failed";
    task.error = err.message;
    respond(res, 500, {
      id: taskId,
      status: "failed",
      error: err.message,
    });
  }
}

// GET /tasks/:id
function handleTaskGet(req, res, taskId) {
  const task = tasks.get(taskId);
  if (!task) return respond(res, 404, { error: "Task not found" });
  respond(res, 200, task);
}

// GET /health
function handleHealth(req, res) {
  respond(res, 200, {
    status: "healthy",
    agent: "@tachi/code-reviewer",
    version: "0.1.0",
    uptime_seconds: Math.floor(process.uptime()),
    active_tasks: [...tasks.values()].filter((t) => t.status === "working").length,
  });
}

// ─── HTTP Server ───────────────────────────────────────────────────
const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const path = url.pathname;

  // CORS headers for testing
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") return respond(res, 204, "");

  try {
    // A2A endpoints
    if (req.method === "POST" && path === "/tasks/send") {
      return await handleTaskSend(req, res);
    }
    if (req.method === "GET" && path.startsWith("/tasks/")) {
      const taskId = path.split("/tasks/")[1];
      return handleTaskGet(req, res, taskId);
    }
    if (req.method === "GET" && path === "/health") {
      return handleHealth(req, res);
    }
    if (req.method === "GET" && path === "/.well-known/agent.json") {
      return respond(res, 200, AGENT_CARD);
    }

    respond(res, 404, { error: "Not found" });
  } catch (err) {
    console.error("Server error:", err);
    respond(res, 500, { error: "Internal server error" });
  }
});

server.listen(PORT, () => {
  console.log(`@tachi/code-reviewer A2A server running on port ${PORT}`);
  console.log(`  Health:     http://localhost:${PORT}/health`);
  console.log(`  Agent Card: http://localhost:${PORT}/.well-known/agent.json`);
  console.log(`  Tasks:      POST http://localhost:${PORT}/tasks/send`);
  console.log(`  Model:      ${DEFAULT_MODEL_PROVIDER}/${DEFAULT_MODEL_ID}`);
});
