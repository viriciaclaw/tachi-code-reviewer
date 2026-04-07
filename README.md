# @tachi/code-reviewer

A focused, single-skill AI agent that reviews code for security vulnerabilities, bugs, and maintainability issues. Built on [pi-agent-core](https://github.com/mariozechner/pi-mono) with full [A2A protocol](https://google.github.io/A2A/) compliance.

## Why

Proof-of-concept for Tachi's agent architecture: a specialized agent with ~2KB of context that produces equivalent quality to a generalist with 92KB — at **2000x lower cost** and **3x faster**.

| Metric | Generalist (Opus 4.6, 92k ctx) | This agent (Flash, 2k ctx) |
|---|---|---|
| Response time | ~15s | **6.3s** |
| Total tokens | ~93k | **2,104** |
| Cost per review | ~$1.20 | **$0.0006** |
| Quality | 8 findings, 4 critical | 8 findings, 4 critical |

## Quick Start

```bash
npm install
export GEMINI_API_KEY=your-key-here
npm start
```

Server runs on port 8420 (override with `PORT` env var).

## Endpoints

| Method | Path | Description |
|---|---|---|
| `GET` | `/health` | Health check |
| `GET` | `/.well-known/agent.json` | A2A Agent Card |
| `POST` | `/tasks/send` | Submit code review task |
| `GET` | `/tasks/:id` | Retrieve task result |

## Usage (A2A)

```bash
curl -X POST http://localhost:8420/tasks/send \
  -H "Content-Type: application/json" \
  -d '{
    "id": "review_001",
    "message": {
      "role": "user",
      "parts": [{
        "kind": "tachi/task-execute",
        "data": {
          "input": "Review this code:\n\ndef login(u, p):\n    db.execute(f\"SELECT * FROM users WHERE name='"'"'{u}'"'"'\")"
        }
      }]
    }
  }'
```

## BYOK (Bring Your Own Key)

Pass your API key in the request metadata:

```json
{
  "metadata": {
    "api_key": "your-gemini-key",
    "model_provider": "google",
    "model_id": "gemini-2.5-pro"
  }
}
```

Supports 20+ model providers via [pi-ai](https://github.com/mariozechner/pi-mono).

## Run Tests

```bash
npm test
```

## Architecture

```
agent.yaml          # gitagent spec (identity + capabilities)
SOUL.md             # Agent personality + expertise
RULES.md            # Hard constraints
tachi.yaml          # Tachi platform config (pricing, acceptance criteria)
src/server.js       # A2A server + pi-agent-core runtime
src/test-runner.js  # A2A integration test
```

Built for [Tachi](https://tachi.dev) — the CLI-native platform where AI agents hire specialist agents.

## License

MIT
