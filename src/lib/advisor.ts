// ask_advisor's engine: one question to the Foundry research agent (explore-advisor, defined in
// scripts/agent.mjs), over the project's Responses API, as the Function's managed identity.
//
// The agent is Foundry's: its instructions, versions, evaluations and traces live there. It reads
// the same MCP tools through its own project connection (read-only tools, no approvals needed),
// and answers with citations. The harness that asked (Copilot, Claude, VS Code) only sees the answer
// and which tools the agent used.

import { DefaultAzureCredential } from '@azure/identity';
import { InputError } from './usgs';

const SCOPE = 'https://ai.azure.com/.default';
const TIMEOUT_MS = 100_000; // under the 120 s a client usually allows a tool call
let credential: DefaultAzureCredential | null = null;

export interface AdvisorAnswer {
  agent: string;
  version: string | null;
  answer: string;
  status: string;
  tools_used: Array<{ name: string; arguments: string; error: string | null }>;
  ms: number;
  tokens: number | null;
}

interface ResponsesOutput {
  status?: string;
  output_text?: string;
  agent_reference?: { name?: string; version?: string };
  usage?: { total_tokens?: number };
  output?: Array<{ type: string; name?: string; arguments?: string; error?: unknown; content?: Array<{ text?: string }> }>;
}

/** The pieces of a Responses API result that ask_advisor returns. Pure: tested on recorded output. */
export function readAnswer(r: ResponsesOutput, agent: string, ms: number): AdvisorAnswer {
  const text = r.output_text
    ?? (r.output ?? []).filter((i) => i.type === 'message').flatMap((i) => i.content ?? []).map((c) => c.text ?? '').join('\n');
  return {
    agent: r.agent_reference?.name ?? agent,
    version: r.agent_reference?.version ?? null,
    answer: text.trim(),
    status: r.status ?? 'unknown',
    tools_used: (r.output ?? []).filter((i) => i.type === 'mcp_call').map((i) => ({
      name: i.name ?? '?', arguments: (i.arguments ?? '').slice(0, 300), error: i.error ? String(typeof i.error === 'string' ? i.error : JSON.stringify(i.error)).slice(0, 200) : null,
    })),
    ms,
    tokens: r.usage?.total_tokens ?? null,
  };
}

/** `ticket` stands for the person asking (core/tickets.ts); 'none' means shared documents only. */
export async function askAdvisor(question: unknown, ticket = 'none', e = process.env): Promise<AdvisorAnswer> {
  const q = String(question ?? '').trim();
  if (q.length < 3) throw new InputError('question is required');
  if (q.length > 2000) throw new InputError('question is too long (2,000 characters at most)');
  const project = (e.FOUNDRY_PROJECT_ENDPOINT ?? '').replace(/\/$/, '');
  if (!project) throw new Error('FOUNDRY_PROJECT_ENDPOINT is not set');
  const agent = e.ADVISOR_AGENT || 'explore-advisor';
  credential ??= new DefaultAzureCredential();
  const token = (await credential.getToken(SCOPE))!.token;
  const started = Date.now();
  const res = await fetch(`${project}/openai/v1/responses`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    // store: false: otherwise Foundry keeps the question and answer for 60 days in Microsoft-run storage.
    body: JSON.stringify({ agent_reference: { type: 'agent_reference', name: agent }, input: q, store: false, structured_inputs: { ticket } }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`the Foundry agent ${agent} answered HTTP ${res.status}: ${text.slice(0, 300)}`);
  return readAnswer(JSON.parse(text) as ResponsesOutput, agent, Date.now() - started);
}
