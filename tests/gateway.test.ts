import assert from "node:assert/strict";
import test from "node:test";

import {
  createGatewayCall,
  extractChatMessageText,
  gatewayFailureMessage,
  isGatewayReachable,
  resetOpenClawSession,
  type GatewayCall,
  askOpenClaw,
} from "../src/gateway.js";

test("calls the OpenClaw CLI without a shell and parses the JSON response", async () => {
  let invocation: { executable: string; args: string[]; timeoutMs: number } | undefined;
  const call = createGatewayCall(
    "/opt/openclaw",
    async (executable, args, timeoutMs) => {
      invocation = { executable, args, timeoutMs };
      return '{"messages":[]}';
    },
  );

  assert.deepEqual(await call("chat.history", { sessionKey: "voice-session" }), {
    messages: [],
  });
  assert.equal(invocation?.executable, "/opt/openclaw");
  assert.deepEqual(invocation?.args.slice(0, 3), [
    "gateway",
    "call",
    "chat.history",
  ]);
  assert.deepEqual(
    JSON.parse(invocation?.args[invocation.args.indexOf("--params") + 1] ?? ""),
    { sessionKey: "voice-session" },
  );
  assert.equal(invocation?.timeoutMs, 20_000);
});

test("sends a voice turn into the persistent session and returns its final reply", async () => {
  const callOrder: Array<{ method: string; params: Record<string, unknown> }> = [];
  const replies: unknown[] = [
    {
      messages: [],
      sessionInfo: { hasActiveRun: false, activeRunIds: [] },
    },
    { runId: "run-1", status: "started" },
    {
      messages: [],
      sessionInfo: { hasActiveRun: true, activeRunIds: ["run-1"] },
    },
    {
      messages: [
        {
          role: "assistant",
          content: [{ type: "text", text: "Resposta da conversa." }],
          timestamp: 2,
        },
      ],
      sessionInfo: { hasActiveRun: false, activeRunIds: [] },
    },
  ];
  const waitIntervals: number[] = [];
  const gatewayCall: GatewayCall = async (method, params) => {
    callOrder.push({ method, params });
    return replies.shift() as Record<string, unknown>;
  };

  const response = await askOpenClaw(
    "Que horas são?",
    gatewayCall,
    "agent:voice:explicit:openclaw-local-voice",
    "voice",
    async (milliseconds) => {
      waitIntervals.push(milliseconds);
    },
  );

  assert.equal(response, "Resposta da conversa.");
  assert.deepEqual(waitIntervals, [100]);
  assert.equal(callOrder[1]?.method, "chat.send");
  assert.equal(callOrder[1]?.params.agentId, "voice");
  assert.equal(
    callOrder[1]?.params.sessionKey,
    "agent:voice:explicit:openclaw-local-voice",
  );
  assert.match(String(callOrder[1]?.params.message), /Que horas são\?/);
  assert.match(String(callOrder[1]?.params.message), /speak_to_local_voice/);
});

test("routes default local voice turns through the infra-monitor session", async () => {
  const callOrder: Array<{ method: string; params: Record<string, unknown> }> = [];
  let historyCount = 0;
  const gatewayCall: GatewayCall = async (method, params) => {
    callOrder.push({ method, params });
    if (method === "chat.send") {
      return { runId: "infra-run", status: "started" };
    }
    historyCount += 1;
    return historyCount === 1
      ? {
          messages: [],
          sessionInfo: { hasActiveRun: false, activeRunIds: [] },
        }
      : {
          messages: [
            {
              role: "assistant",
              content: "Resposta do monitor.",
              timestamp: 1,
            },
          ],
          sessionInfo: { hasActiveRun: false, activeRunIds: [] },
        };
  };

  await askOpenClaw(
    "Status da infraestrutura",
    gatewayCall,
    undefined,
    undefined,
    async () => undefined,
  );

  assert.ok(
    callOrder.every(
      ({ params }) =>
        params.agentId === "infra-monitor" &&
        params.sessionKey === "agent:infra-monitor:explicit:openclaw-local-voice",
    ),
  );
});

test("extracts text from string and structured Gateway message content", () => {
  assert.equal(extractChatMessageText({ content: "Resposta" }), "Resposta");
  assert.equal(
    extractChatMessageText({
      content: [
        { type: "text", text: "Resposta " },
        { type: "image", data: "ignored" },
        { type: "text", text: "final" },
      ],
    }),
    "Resposta final",
  );
});

test("restores an archived voice session before sending the turn", async () => {
  const callOrder: Array<{ method: string; params: Record<string, unknown> }> = [];
  let historyCount = 0;
  const gatewayCall: GatewayCall = async (method, params) => {
    callOrder.push({ method, params });
    if (method === "sessions.patch") {
      return { ok: true };
    }
    if (method === "chat.send") {
      return { runId: "run-1", status: "started" };
    }
    historyCount += 1;
    return historyCount === 1
      ? {
          messages: [],
          sessionInfo: {
            hasActiveRun: false,
            activeRunIds: [],
            archived: true,
            sessionId: "session-1",
          },
        }
      : {
          messages: [{ role: "assistant", content: "De volta.", timestamp: 1 }],
          sessionInfo: { hasActiveRun: false, activeRunIds: [], archived: false },
        };
  };

  const response = await askOpenClaw(
    "Olá",
    gatewayCall,
    "voice-session",
    "voice",
    async () => undefined,
  );

  assert.equal(response, "De volta.");
  assert.deepEqual(
    callOrder.map(({ method }) => method),
    ["chat.history", "sessions.patch", "chat.send", "chat.history"],
  );
  assert.deepEqual(callOrder[1]?.params, {
    key: "voice-session",
    agentId: "voice",
    archived: false,
    expectedSessionId: "session-1",
  });
});

test("fails clearly when an archived session cannot be identified", async () => {
  const methods: string[] = [];
  const gatewayCall: GatewayCall = async (method) => {
    methods.push(method);
    return {
      messages: [],
      sessionInfo: { hasActiveRun: false, activeRunIds: [], archived: true },
    };
  };

  await assert.rejects(
    askOpenClaw("Olá", gatewayCall, "voice-session", "voice", async () => undefined),
    /archived.*session ID/,
  );
  assert.deepEqual(methods, ["chat.history"]);
});

test("reports the Gateway failure reason without echoing the request", () => {
  const stderr =
    "gateway connect failed: GatewayClientRequestError: unauthorized\n" +
    "Gateway call failed: GatewayTransportError: gateway closed (1008): unauthorized: gateway token mismatch\n" +
    "Gateway target: ws://127.0.0.1:18790\n";

  assert.equal(
    gatewayFailureMessage(stderr),
    "OpenClaw Gateway command failed: GatewayTransportError: gateway closed (1008): unauthorized: gateway token mismatch",
  );
  assert.equal(gatewayFailureMessage(""), "OpenClaw Gateway command failed");
  assert.equal(
    gatewayFailureMessage(`Gateway call failed: ${"x".repeat(500)}`).length,
    "OpenClaw Gateway command failed: ".length + 200,
  );
});

test("resets the voice session and reports Gateway reachability", async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const ok: GatewayCall = async (method, params) => {
    calls.push([method, params]);
    return { ok: true };
  };

  await resetOpenClawSession(ok, "voice-session", "voice");
  assert.deepEqual(calls[0], ["sessions.reset", { key: "voice-session", agentId: "voice" }]);
  assert.equal(await isGatewayReachable(ok, "voice-session", "voice"), true);

  await assert.rejects(
    resetOpenClawSession(async () => ({ ok: false }), "voice-session", "voice"),
    /did not reset/,
  );
  assert.equal(
    await isGatewayReachable(async () => {
      throw new Error("offline");
    }),
    false,
  );
});
