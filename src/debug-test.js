/**
 * Minimal debug test — run pi-agent-core directly, no HTTP server.
 */
import { Agent } from "@mariozechner/pi-agent-core";
import { getModel, streamSimple, getEnvApiKey } from "@mariozechner/pi-ai";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

const SOUL = readFileSync(join(ROOT, "SOUL.md"), "utf-8");
const RULES = readFileSync(join(ROOT, "RULES.md"), "utf-8");
const SYSTEM_PROMPT = SOUL + "\n\n" + RULES;

const model = getModel("google", "gemini-2.5-flash");
const apiKey = getEnvApiKey("google") || process.env.GEMINI_API_KEY;

console.log("Model:", model.id, "Provider:", model.provider);
console.log("API Key present:", !!apiKey);
console.log("System prompt length:", SYSTEM_PROMPT.length, "chars");
console.log("");

const agent = new Agent({
  initialState: {
    systemPrompt: SYSTEM_PROMPT,
    model: model,
    thinkingLevel: "off",
  },
  getApiKey: function(provider) { 
    console.log("getApiKey called for provider:", provider);
    return apiKey; 
  },
  streamFn: streamSimple,
});

// Subscribe to ALL events for debugging
agent.subscribe(function(event) {
  console.log("EVENT:", event.type);
  if (event.type === "message_end" && event.message) {
    console.log("  message role:", event.message.role);
    console.log("  message content:", JSON.stringify(event.message.content).slice(0, 500));
    if (event.message.usage) {
      console.log("  usage:", JSON.stringify(event.message.usage));
    }
    if (event.message.stopReason) {
      console.log("  stopReason:", event.message.stopReason);
    }
    if (event.message.errorMessage) {
      console.log("  errorMessage:", event.message.errorMessage);
    }
  }
});

console.log("Sending prompt...\n");

try {
  await agent.prompt("Review this Python code for security issues:\n\ndef login(user, pw):\n    query = f\"SELECT * FROM users WHERE name='{user}' AND pass='{pw}'\"\n    db.execute(query)\n    return db.fetchone()");
  await agent.waitForIdle();
} catch(e) {
  console.error("AGENT ERROR:", e);
}

console.log("\n=== Agent state after run ===");
console.log("Messages count:", agent.state.messages.length);
for (var i = 0; i < agent.state.messages.length; i++) {
  var m = agent.state.messages[i];
  console.log("  [" + i + "] role=" + m.role);
  if (m.content) {
    for (var j = 0; j < m.content.length; j++) {
      var c = m.content[j];
      if (c.type === "text") {
        console.log("      text:", c.text.slice(0, 300));
      } else {
        console.log("      type:", c.type);
      }
    }
  }
}
