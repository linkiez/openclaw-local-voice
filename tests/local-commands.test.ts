import assert from "node:assert/strict";
import test from "node:test";

import { parseAckReply } from "../src/ack-reply.js";
import { parseAgentRoute } from "../src/agent-routing.js";
import { describeFailure } from "../src/diagnostics.js";
import { parseDurationMinutes } from "../src/duration.js";
import { parseLocalCommand } from "../src/local-commands.js";

test("reads spoken Portuguese durations", () => {
  assert.equal(parseDurationMinutes("por meia hora"), 30);
  assert.equal(parseDurationMinutes("Silêncio por uma hora e meia."), 90);
  assert.equal(parseDurationMinutes("daqui a 10 minutos"), 10);
  assert.equal(parseDurationMinutes("quarenta e cinco minutos"), 45);
  assert.equal(parseDurationMinutes("duas horas e quinze minutos"), 135);
  assert.equal(parseDurationMinutes("mais tarde"), null);
  assert.equal(parseDurationMinutes("9000 minutos"), null);
});

test("recognizes short local commands", () => {
  assert.deepEqual(parseLocalCommand("Repete, por favor."), { type: "repeat" });
  assert.deepEqual(parseLocalCommand("Fala mais devagar."), { type: "slower" });
  assert.deepEqual(parseLocalCommand("Mais rápido"), { type: "faster" });
  assert.deepEqual(parseLocalCommand("Velocidade normal."), { type: "normalSpeed" });
  assert.deepEqual(parseLocalCommand("Silêncio por meia hora."), {
    type: "quiet",
    minutes: 30,
  });
  assert.deepEqual(parseLocalCommand("Não perturbe"), { type: "quiet", minutes: 60 });
  assert.deepEqual(parseLocalCommand("Pode falar."), { type: "quietOff" });
  assert.deepEqual(parseLocalCommand("Quais alarmes eu tenho?"), {
    type: "listScheduled",
  });
  assert.deepEqual(parseLocalCommand("Cancela os alarmes."), {
    type: "cancelScheduled",
  });
  assert.deepEqual(parseLocalCommand("Nova conversa."), { type: "newConversation" });
  assert.deepEqual(parseLocalCommand("Esquece a conversa."), { type: "newConversation" });
  assert.deepEqual(parseLocalCommand("Status da voz."), { type: "status" });
  assert.deepEqual(parseLocalCommand("Diagnóstico"), { type: "status" });
});

test("leaves ordinary requests for the agent", () => {
  assert.equal(parseLocalCommand("Quais alarmes do servidor dispararam hoje?"), null);
  assert.equal(parseLocalCommand("Cria um alarme para daqui a dez minutos."), null);
  assert.equal(parseLocalCommand("Repete o deploy do servidor de produção."), null);
  assert.equal(parseLocalCommand("Que horas são?"), null);
  assert.equal(parseLocalCommand(""), null);
});

test("interprets replies to attention-demanding messages", () => {
  assert.deepEqual(parseAckReply("Ok, obrigado."), { type: "ack" });
  assert.deepEqual(parseAckReply("Pode parar."), { type: "ack" });
  assert.deepEqual(parseAckReply("Adia dez minutos."), { type: "snooze", minutes: 10 });
  assert.deepEqual(parseAckReply("Soneca."), { type: "snooze", minutes: 5 });
  assert.deepEqual(parseAckReply("O que foi isso?"), { type: "none" });
  assert.deepEqual(parseAckReply(""), { type: "none" });
});

test("routes a request to the agent named in speech", () => {
  const aliases = {
    "segurança": "security-expert",
    jcm: "jcm-owner",
    "infra monitor": "infra-monitor",
    infra: "infra-monitor",
  };

  assert.deepEqual(parseAgentRoute("Pergunta ao JCM se tem pedido novo.", aliases), {
    agentId: "jcm-owner",
    command: "se tem pedido novo.",
  });
  assert.deepEqual(
    parseAgentRoute("Fala com o agente de Segurança: houve alertas hoje?", {
      "de segurança": "security-expert",
    }),
    { agentId: "security-expert", command: "houve alertas hoje?" },
  );
  assert.deepEqual(parseAgentRoute("Pergunte para o infra-monitor, tudo certo?", aliases), {
    agentId: "infra-monitor",
    command: "tudo certo?",
  });
  assert.equal(parseAgentRoute("Pergunta ao João se ele vem.", aliases), null);
  assert.equal(parseAgentRoute("Fala com o JCM.", aliases), null);
  assert.equal(parseAgentRoute("Que horas são?", aliases), null);
});

test("explains known failures in speech and falls back to a generic message", () => {
  const tokenError = new Error("OpenClaw Gateway command failed: unauthorized: gateway token mismatch");
  assert.match(describeFailure(tokenError), /recusou a autenticação/);
  assert.match(
    describeFailure(new Error("outer", { cause: new Error("connect ECONNREFUSED 127.0.0.1:18790") })),
    /conectar ao gateway/,
  );
  assert.match(
    describeFailure(new Error("OpenClaw voice chat did not finish before timeout")),
    /demorou demais/,
  );
  assert.equal(describeFailure("boom"), "Não consegui completar a solicitação agora.");
});
