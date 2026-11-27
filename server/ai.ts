import { type FunctionDeclaration, GoogleGenAI, Type } from '@google/genai';
import { assessNetworkSecurity, formatBytes } from '../src/lib/networkLogic.ts';
import { runLocalNetworkScan } from './discovery.ts';
import { hubStore } from './store.ts';

export interface PendingConfirmation {
  id: string;
  action: 'create_automation' | 'transfer_file' | 'start_remote' | 'update_trust' | 'create_folder';
  title: string;
  summary: string;
  payload: Record<string, unknown>;
}

export interface AssistantReply {
  text: string;
  executedTools: string[];
  pendingConfirmation?: PendingConfirmation;
}

const declarations: FunctionDeclaration[] = [
  {
    name: 'get_network_overview',
    description:
      'Retrieve current connected devices, online/offline status, bandwidth, shared folders, and recent transfers from the Connexis hub.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'find_device',
    description: 'Search devices on the network by name, OS, hostname, or IP address.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Search query matching device name, OS, or IP.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'diagnose_network',
    description:
      'Analyze network health, bandwidth consumers, high-latency links, offline nodes, and security findings.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'run_network_scan',
    description: 'Run a real local SSDP/mDNS discovery probe on the host network interfaces.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'create_shared_folder',
    description: 'Create a new authorized shared folder on the Connexis hub immediately.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: 'Folder display name, e.g. Family Shared' },
        description: { type: Type.STRING, description: 'Purpose of the folder' },
        accessLevel: { type: Type.STRING, description: 'Either read or read-write' },
      },
      required: ['name'],
    },
  },
  {
    name: 'propose_sensitive_action',
    description:
      'Propose a sensitive or cross-device action that requires explicit user confirmation in the UI before execution (transferring files/folders, starting remote desktop, changing device trust/quarantine, or creating an automation rule).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description:
            'One of: create_automation, transfer_file, start_remote, update_trust',
        },
        title: { type: Type.STRING, description: 'Short action confirmation title' },
        summary: { type: Type.STRING, description: 'Clear plain-language description of what will execute' },
        targetDeviceId: { type: Type.STRING, description: 'Target device ID if applicable' },
        sourceDeviceId: { type: Type.STRING, description: 'Source device ID if applicable' },
        folderId: { type: Type.STRING, description: 'Folder ID if applicable' },
        trustState: { type: Type.STRING, description: 'trusted or quarantined for update_trust' },
        automationName: { type: Type.STRING, description: 'Name for automation rule if create_automation' },
        triggerType: { type: Type.STRING, description: 'device_online, file_uploaded, unknown_device, bandwidth_spike, or scheduled' },
        actionType: { type: Type.STRING, description: 'sync_folder, backup_nas, notify_user, quarantine_device, or log_audit' },
      },
      required: ['action', 'title', 'summary'],
    },
  },
];

export async function runAssistantTurn(
  messages: Array<{ role: 'user' | 'assistant'; text: string }>,
): Promise<AssistantReply> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const snapshot = hubStore.getSnapshot();
  const systemInstruction = `You are the Connexis AI Network Administrator inside a personal network operating system.
You help the user inspect connected devices, diagnose connectivity or bandwidth issues, manage shared folders, audit security, and configure automations.
CRITICAL RULES:
1. Always inspect live network state via tools before answering about devices, bandwidth, security, or files.
2. Never claim an action succeeded unless a tool actually executed it.
3. For sensitive operations (starting remote control, transferring files/folders between devices, quarantining/trusting devices, or creating automation rules), ALWAYS call propose_sensitive_action so the user can approve it explicitly in the interface.
4. Distinguish clearly between live connected nodes (isDemo: false) and demonstration reference devices (isDemo: true).
5. Keep answers concise, structured, and factual. Current Hub: ${snapshot.settings.hubName} (${snapshot.localHostInfo.hostname}, gateway ${snapshot.settings.routerGatewayIp}).`;

  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.text }],
  }));

  const executedTools: string[] = [];
  let pendingConfirmation: PendingConfirmation | undefined;

  const response1 = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents,
    config: {
      systemInstruction,
      tools: [{ functionDeclarations: declarations }],
    },
  });

  const candidateContent = response1.candidates?.[0]?.content;
  const functionCalls = response1.functionCalls;

  if (!functionCalls || functionCalls.length === 0 || !candidateContent) {
    return {
      text: response1.text?.trim() || 'I checked your network hub, though no response text was returned.',
      executedTools,
    };
  }

  const functionResponses: Array<{
    functionResponse: { id?: string; name: string; response: Record<string, unknown> };
  }> = [];

  for (const call of functionCalls) {
    const name = call.name ?? 'unknown';
    executedTools.push(name);
    const args = (call.args ?? {}) as Record<string, unknown>;

    if (name === 'get_network_overview') {
      const snap = hubStore.getSnapshot();
      functionResponses.push({
        functionResponse: {
          id: call.id,
          name,
          response: {
            devices: snap.devices.map((d) => ({
              id: d.id,
              name: d.name,
              os: d.os,
              ipAddress: d.ipAddress,
              status: d.status,
              trustState: d.trustState,
              latencyMs: d.latencyMs,
              downloadMbps: d.downloadMbps,
              uploadMbps: d.uploadMbps,
              isDemo: d.isDemo,
            })),
            folders: snap.folders.map((f) => ({ id: f.id, name: f.name, accessLevel: f.accessLevel })),
            filesCount: snap.files.length,
            activeRemoteSessions: snap.remoteSessions.filter((s) => s.status === 'active').length,
          },
        },
      });
    } else if (name === 'find_device') {
      const q = String(args.query ?? '').toLowerCase();
      const snap = hubStore.getSnapshot();
      const matches = snap.devices.filter(
        (d) =>
          d.name.toLowerCase().includes(q) ||
          d.os.toLowerCase().includes(q) ||
          d.ipAddress.toLowerCase().includes(q) ||
          d.hostname.toLowerCase().includes(q),
      );
      functionResponses.push({
        functionResponse: {
          id: call.id,
          name,
          response: { matches },
        },
      });
    } else if (name === 'diagnose_network') {
      const snap = hubStore.getSnapshot();
      const audit = assessNetworkSecurity(snap.devices, snap.remoteSessions, snap.settings.adminClaimed);
      const topBandwidth = [...snap.devices]
        .sort((a, b) => b.downloadMbps + b.uploadMbps - (a.downloadMbps + a.uploadMbps))
        .slice(0, 3)
        .map((d) => ({
          name: d.name,
          downloadMbps: d.downloadMbps,
          uploadMbps: d.uploadMbps,
          latencyMs: d.latencyMs,
        }));
      const highLatency = snap.devices.filter((d) => (d.latencyMs ?? 0) > 30);
      functionResponses.push({
        functionResponse: {
          id: call.id,
          name,
          response: {
            securityAudit: audit,
            topBandwidthConsumers: topBandwidth,
            highLatencyDevices: highLatency.map((d) => ({ name: d.name, latencyMs: d.latencyMs })),
            totalFilesSharedSize: formatBytes(snap.files.reduce((s, f) => s + f.sizeBytes, 0)),
          },
        },
      });
    } else if (name === 'run_network_scan') {
      const scan = await runLocalNetworkScan();
      functionResponses.push({
        functionResponse: {
          id: call.id,
          name,
          response: { scan },
        },
      });
    } else if (name === 'create_shared_folder') {
      const folderName = String(args.name ?? 'Shared Folder').trim();
      const folder = hubStore.createSharedFolder({
        name: folderName,
        description: String(args.description ?? 'Created via AI Network Assistant'),
        ownerDeviceId: 'dev-hub-host',
        allowedDeviceIds: hubStore.getSnapshot().devices.filter((d) => d.trustState === 'trusted').map((d) => d.id),
        accessLevel: args.accessLevel === 'read' ? 'read' : 'read-write',
      });
      functionResponses.push({
        functionResponse: {
          id: call.id,
          name,
          response: { created: folder },
        },
      });
    } else if (name === 'propose_sensitive_action') {
      const action = String(args.action ?? 'create_automation') as PendingConfirmation['action'];
      pendingConfirmation = {
        id: `conf-${Date.now()}`,
        action,
        title: String(args.title ?? 'Confirm Action'),
        summary: String(args.summary ?? 'Approve this network operation to proceed.'),
        payload: args,
      };
      functionResponses.push({
        functionResponse: {
          id: call.id,
          name,
          response: {
            status: 'awaiting_user_confirmation',
            message: 'Displayed confirmation prompt to the user. Wait for user approval before claiming completion.',
          },
        },
      });
    }
  }

  const response2 = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: [
      ...contents,
      candidateContent,
      {
        role: 'user',
        parts: functionResponses,
      },
    ],
    config: {
      systemInstruction,
      tools: [{ functionDeclarations: declarations }],
    },
  });

  return {
    text: response2.text?.trim() || 'Completed inspection.',
    executedTools,
    pendingConfirmation,
  };
}
