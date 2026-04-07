/**
 * Test runner for @tachi/code-reviewer
 * 
 * Calls the A2A server with a test code snippet and prints the response.
 * Usage: node src/test-runner.js [port]
 */

const PORT = process.argv[2] || 8420;
const BASE = "http://localhost:" + PORT;

const TEST_CODE = [
  "# auth.py — user authentication module",
  "",
  "import hashlib",
  "import sqlite3",
  "import os",
  "",
  "def authenticate(username, password):",
  '    """Authenticate user against database."""',
  '    conn = sqlite3.connect("users.db")',
  "    cursor = conn.cursor()",
  "    ",
  "    # Check user credentials",
  '    query = f"SELECT * FROM users WHERE username = \'{username}\' AND password_hash = \'{hashlib.md5(password.encode()).hexdigest()}\'"',
  "    cursor.execute(query)",
  "    user = cursor.fetchone()",
  "    ",
  "    if user:",
  "        # Generate session token",
  '        token = hashlib.md5(f"{username}{os.getpid()}".encode()).hexdigest()',
  '        cursor.execute(f"INSERT INTO sessions VALUES (\'{token}\', \'{username}\', datetime(\'now\'))")',
  "        conn.commit()",
  '        return {"authenticated": True, "token": token, "user_id": user[0]}',
  "    ",
  '    return {"authenticated": False}',
  "",
  "def reset_password(email):",
  '    """Send password reset link."""',
  '    conn = sqlite3.connect("users.db")',
  "    cursor = conn.cursor()",
  "    ",
  "    # Generate reset token",
  '    token = hashlib.md5(email.encode()).hexdigest()[:8]',
  "    ",
  '    cursor.execute(f"UPDATE users SET reset_token = \'{token}\' WHERE email = \'{email}\'")',
  "    conn.commit()",
  "    conn.close()",
  "    ",
  "    # In production, send email here",
  '    return {"reset_token": token, "message": f"Reset link sent to {email}"}',
  "",
  "def get_user_profile(user_id):",
  '    """Fetch user profile by ID."""',
  '    conn = sqlite3.connect("users.db")',
  "    cursor = conn.cursor()",
  '    cursor.execute(f"SELECT * FROM users WHERE id = {user_id}")',
  "    user = cursor.fetchone()",
  "    conn.close()",
  "    ",
  "    if user:",
  "        return {",
  '            "id": user[0],',
  '            "username": user[1],',
  '            "email": user[2],',
  '            "password_hash": user[3],  # Included for admin API',
  '            "created_at": user[4]',
  "        }",
  "    return None",
].join("\n");

async function main() {
  console.log("=== @tachi/code-reviewer A2A Test ===\n");

  // 1. Health check
  console.log("1. Health check...");
  try {
    const healthRes = await fetch(BASE + "/health");
    const health = await healthRes.json();
    console.log("   Status: " + health.status + ", Uptime: " + health.uptime_seconds + "s\n");
  } catch (e) {
    console.error("   FAILED: " + e.message);
    console.error("   Is the server running? Start with: node src/server.js");
    process.exit(1);
  }

  // 2. Agent Card
  console.log("2. Agent Card...");
  const cardRes = await fetch(BASE + "/.well-known/agent.json");
  const card = await cardRes.json();
  console.log("   Name: " + card.name);
  console.log("   Skills: " + card.skills.map(function(s) { return s.id; }).join(", ") + "\n");

  // 3. Task execution via A2A
  console.log("3. Sending code review task via A2A...");
  const lineCount = TEST_CODE.split("\n").length;
  console.log("   Input: " + lineCount + " lines of Python auth code\n");

  const startTime = Date.now();
  const taskRes = await fetch(BASE + "/tasks/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: "test_001",
      message: {
        role: "user",
        parts: [
          {
            kind: "tachi/task-execute",
            data: {
              input: "Review this Python authentication module for security vulnerabilities, bugs, and issues:\n\n" + TEST_CODE,
            },
          },
        ],
      },
      metadata: {},
    }),
  });

  const result = await taskRes.json();
  const clientElapsed = Date.now() - startTime;

  console.log("=== RESULT ===\n");
  console.log("Status: " + result.status);
  
  if (result.status === "completed") {
    // Extract output from A2A response
    var textPart = null;
    var dataPart = null;
    if (result.message && result.message.parts) {
      for (var i = 0; i < result.message.parts.length; i++) {
        var p = result.message.parts[i];
        if (p.type === "text") textPart = p;
        if (p.kind === "tachi/task-output") dataPart = p;
      }
    }

    if (textPart) {
      console.log("\n--- Agent Output ---\n" + textPart.text + "\n--- End Output ---");
    }

    if (dataPart && dataPart.data) {
      console.log("\n=== METRICS ===");
      console.log("Model: " + dataPart.data.model);
      console.log("Server elapsed: " + dataPart.data.elapsed_ms + "ms");
      console.log("Client elapsed: " + clientElapsed + "ms");
      if (dataPart.data.usage) {
        var u = dataPart.data.usage;
        console.log("Input tokens: " + u.inputTokens);
        console.log("Output tokens: " + u.outputTokens);
        console.log("Total tokens: " + u.totalTokens);
      }
    }
  } else {
    console.log("Error: " + result.error);
  }

  // 4. Retrieve task by ID
  console.log("\n4. Retrieving task test_001...");
  const getRes = await fetch(BASE + "/tasks/test_001");
  const stored = await getRes.json();
  console.log("   Status: " + stored.status);
  console.log("   Created: " + stored.created_at);
  if (stored.completed_at) console.log("   Completed: " + stored.completed_at);
}

main().catch(console.error);
