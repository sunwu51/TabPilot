import { API_TYPES, normalizeApiType } from "../core/config";
import { buildMcpRuntimePrompt } from "./mcpRuntime";
import { buildSubagentTemplateTools } from "../../agent/subagentTemplates";

const DOM_LOCATOR_PROPERTIES = {
  tabId: { type: "number", description: "Optional browser tab ID. Defaults to the current active tab." },
  selector: { type: "string", description: "Optional CSS selector or snapshot selector in the form @snapshotId#ref, for example @snap_mxyz_abcd#e3." },
  text: { type: "string", description: "Optional text to match against element text or labels." },
  matchExact: { type: "boolean", description: "Whether text matching should be exact. Defaults to false." },
  index: { type: "number", description: "Zero-based index within the matched elements. Defaults to 0." }
};
const IMAGE_TOOL_NAMES = new Set(["image_gen", "image_edit"]);
const CODE_RUNTIME_EXCLUDED_TOOL_NAMES = new Set([
  "tool_list_group",
  "tool_enable",
  "plan_create_for_session",
  "plan_update_for_session",
  "request_user_input",
  "create_subagent",
  "sleep"
]);
const TOOL_SELECTION_CORE_NAMES = new Set([
  "tool_list_group",
  "tool_enable",
  "plan_create_for_session",
  "plan_update_for_session",
  "request_user_input",
  "skill_load",
  "tab_list",
  "tab_get_active",
  "tab_extract",
  "tab_scroll",
  "tab_snapshot",
  "tab_open",
  "tab_focus",
  "tab_reload",
  "tab_back",
  "tab_forward",
  "tab_wait",
  "tab_close",
  "tab_group",
  "tab_screenshot",
  "dom_query",
  "dom_click",
  "dom_double_click",
  "dom_right_click",
  "dom_check",
  "dom_scroll_into_view",
  "dom_wait",
  "dom_hover",
  "dom_focus",
  "dom_set_value",
  "dom_select_option",
  "dom_style",
  "dom_get_html",
  "dom_highlight",
  "eval_js",
  "get_current_time",
  "sleep",
  "html_playground",
  "vfs_list",
  "vfs_read_file",
  "vfs_write_file",
  "vfs_edit_file",
  "webide_project",
  "image_gen",
  "image_edit",
  "memory_search",
  "memory_save",
  "memory_update",
  "memory_delete",
  "stash_in_browser",
  "unstash_in_browser",
  "list_stashes_in_browser",
  "remove_stash_in_browser",
  "create_subagent"
]);

export const BUILTIN_TOOL_GROUPS = {
  tabs: "Browser tab operations",
  page: "Page content inspection and interaction",
  groups: "Browser tab group operations",
  windows: "Browser window operations",
  history: "Browsing history search",
  downloads: "Download management",
  automation: "Browser macros and recorded automation",
  storage: "Browser VFS files, stashes, and temporary HTML playgrounds",
  memory: "Local long-term memories recalled across conversations",
  schedule: "Scheduled tasks and reminders",
  images: "Image generation and editing",
  postdog: "HTTP request management",
  sandbox: "Local Linux shell (Alpine or Debian) and persistent files (enable Linux sandbox in settings first)"
};

const CODE_MODE_TAB_OUTPUT_GUIDE =
  "Tab output contracts (these shapes are stable; do not guess or treat wrapper objects as arrays): " +
  "`Tab = { id: number, url: string, title: string, windowId: number, groupId: number|null, splitViewId: number|null, lastAccessed: number|null, lastAccessedIso: string|null }`. " +
  "`CapturedAt = { timestamp: number, iso: string, local: string, timezone: string }`. " +
  "`await tools.tab_list({})` returns `{ capturedAt: CapturedAt, count: number, tabs: Tab[] }`; iterate `result.tabs`, not `result`. " +
  "`await tools.tab_get_active({})` returns a flat object `{ capturedAt: CapturedAt, tabId: number, url: string, title: string, windowId: number, groupId: number|null, splitViewId: number|null, lastAccessed: number|null, lastAccessedIso: string|null }`; it has `tabId`, not `id`, and no nested `tab`. " +
  "`await tools.tab_extract({ tabId })` returns `{ url: string, title: string, content: string, tabId: number, windowId: number, groupId: number|null, splitViewId: number|null, lastAccessed: number|null, lastAccessedIso: string|null }`; page text is in `content`. " +
  "Any tool may instead return `{ error: string, hint?: string }`, so check `result.error` before reading success fields. " +
  "Example: `const state = await tools.tab_list({}); if (state.error) return state; return state.tabs.reduce((sum, tab) => sum + tab.id, 0);`. ";

const CODE_MODE_CORE_TOOL_SCHEMAS =
  "Core tools and exact input schemas: " +
  "`await tools.tab_list({ maxSize?: number, briefUrl?: boolean })`; " +
  "`await tools.tab_get_active({})`; " +
  "`await tools.tab_extract({ tabId: number })`; " +
  "`await tools.tab_open({ url: string, active?: boolean })`; " +
  "`await tools.tab_focus({ tabId: number })`; " +
  "`await tools.dom_query({ tabId?: number, selector?: string, text?: string, matchExact?: boolean, index?: number, maxResults?: number })`; " +
  "`await tools.dom_click({ tabId?: number, selector?: string, text?: string, matchExact?: boolean, index?: number })`; " +
  "`await tools.dom_set_value({ tabId?: number, selector?: string, text?: string, matchExact?: boolean, index?: number, value: string })`; " +
  "`await tools.eval_js({ tabId?: number, jsScript: string })`. ";

const CODE_MODE_DISCOVERY_EXAMPLES =
  "Before calling any other tool, when its input or result schema is unknown, do not guess argument names: call `describeTool` or `listTools` first. " +
  "`listTools` request examples: `await tools.listTools('tabs')` or `await tools.listTools({ source: 'builtin', domain: 'tabs' })`; " +
  "its result is `Array<{ source: 'builtin'|'mcp', domain: string, name: string, summary: string, input: Record<string, { type: string, required: boolean }>, outputSchema: object|null, call: string }>`; " +
  "example: `[{ source: 'builtin', domain: 'tabs', name: 'tab_open', input: { url: { type: 'string', required: true }, active: { type: 'boolean', required: false } }, outputSchema: { example: { success: true, tabId: 101, url: 'https://example.com/' } }, call: 'tools.tab_open(args)' }]`. " +
  "`describeTool` request examples: `await tools.describeTool('tab_open')`, `await tools.describeTool('tabs', 'tab_open')`, or `await tools.describeTool({ source: 'builtin', domain: 'tabs', name: 'tab_open' })`; " +
  "its result is `null` or `{ source: 'builtin'|'mcp', domain: string, name: string, description: string, inputSchema: object, outputSchema: object|null, call: string }`; " +
  "example: `{ source: 'builtin', domain: 'tabs', name: 'tab_open', inputSchema: { type: 'object', properties: { url: { type: 'string' }, active: { type: 'boolean' } }, required: ['url'] }, outputSchema: { example: { success: true, tabId: 101, url: 'https://example.com/' } }, call: 'tools.tab_open(args)' }`. ";

const PLAN_TOOLS = [
  {
    name: "plan_create_for_session",
    description: "Create or replace the latest high-level execution plan for the current agent session. Use this before starting a complex multi-step task. The plan must be user-readable and should describe meaningful task steps, not low-level tool calls. The application will ask the user to approve or revise the plan before you continue.",
    schema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short user-facing title of the plan." },
        steps: {
          type: "array",
          description: "High-level task steps in execution order. Keep steps concise, concrete, and outcome-oriented.",
          items: {
            type: "object",
            properties: {
              title: { type: "string", description: "Short title of this step." },
              description: { type: "string", description: "Optional detail explaining what this step will accomplish." }
            },
            required: ["title"]
          }
        }
      },
      required: ["title", "steps"]
    }
  },
  {
    name: "plan_update_for_session",
    description: "Update the latest high-level execution plan for the current agent session while carrying out an approved complex task. Use this when a step starts, completes, is skipped, or becomes blocked.",
    schema: {
      type: "object",
      properties: {
        stepIndex: { type: "number", description: "Zero-based index of the step to update." },
        status: {
          type: "string",
          enum: ["pending", "in_progress", "completed", "blocked", "skipped"],
          description: "New status for the selected step."
        },
        note: { type: "string", description: "Optional short progress note, finding, or blocker for this step." }
      },
      required: ["stepIndex", "status"]
    }
  }
];

const USER_INPUT_TOOLS = [{
  name: "request_user_input",
  description: "Ask the user for missing information that materially affects how you should proceed. Use this before implementation when important requirements are ambiguous and different answers would lead to meaningfully different results. The application displays suggested choices and an Other text field, pauses execution, and returns `{ answered: true, answers: Record<string, string> }` after submission or `{ answered: false, cancelled: true, answers: {} }` if cancelled. Ask 1-3 concise questions, provide 2-4 mutually exclusive options per question, put the recommended option first when one is clearly preferable, and do not use this tool for questions whose answer can be discovered with available tools.",
  schema: {
    type: "object",
    properties: {
      questions: {
        type: "array",
        minItems: 1,
        maxItems: 3,
        description: "One to three requirement questions that should be answered together.",
        items: {
          type: "object",
          properties: {
            id: { type: "string", description: "Stable short identifier used as the key in the returned answers object." },
            header: { type: "string", description: "Short section label, ideally no more than 12 characters." },
            question: { type: "string", description: "The concrete question shown to the user." },
            options: {
              type: "array",
              minItems: 2,
              maxItems: 4,
              description: "Two to four suggested answers. The UI automatically adds an Other option.",
              items: {
                type: "object",
                properties: {
                  label: { type: "string", description: "Short answer label." },
                  description: { type: "string", description: "One sentence explaining the choice or tradeoff." }
                },
                required: ["label", "description"]
              }
            }
          },
          required: ["id", "header", "question", "options"]
        }
      }
    },
    required: ["questions"]
  }
}];

const CREATE_SUBAGENT_TOOL = {
  name: "create_subagent",
  description:
    "Create a single-layer sub-agent to autonomously complete an independent task and return a concise summary. " +
    "The sub-agent runs its own tool-calling loop with the same tools you have, except it cannot create further sub-agents. " +
    "Use this to parallelize independent research, comparisons, or multi-step work. " +
    "Give the sub-agent a self-contained task with all necessary context, because it does not see the current conversation. " +
    "When several independent pieces of work are needed, issue multiple create_subagent calls in a single response; they run in parallel and each returns its own summary.",
  schema: {
    type: "object",
    properties: {
      name: {
        type: "string",
        description: "Short human-readable name for this sub-agent, shown in the tool title."
      },
      task: {
        type: "string",
        description: "Self-contained objective for the sub-agent. Include all required context, constraints, and the expected output format."
      },
      maxIterations: {
        type: "number",
        description: "Optional maximum number of tool-calling rounds for the sub-agent. Defaults to 50, maximum 50."
      }
    },
    required: ["name", "task"]
  }
};

const MEMORY_TOOLS = [
  {
    name: "memory_search",
    description: "Search built-in long-term memory when the user refers to earlier conversations, prior decisions, established preferences, recurring workflows, or asks whether you remember something. The host already auto-recalls memories that lexically match each user message, so call this for a targeted follow-up query (different wording, a specific entity, a related topic) when more context could help. The search is local and lexical; also use it when the user names a tool, script, or workflow you cannot find elsewhere, or when you lack context for their request; use the user's own wording first and retry with alternative wording if empty; write a concise query containing distinctive project names, products, people, error codes, decisions, symptoms, and likely alternative wording. Results must score at least 6. A zero-result response means no sufficiently relevant memory was found; continue normally and do not claim to remember.",
    schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Focused retrieval query. Include distinctive entities and phrases from the user's request rather than vague text such as 'last time'." },
        limit: { type: "number", description: "Maximum results from 1 to 10. Defaults to 5." },
        type: { type: "string", enum: ["preference", "correction", "decision", "workflow", "entity", "reference"], description: "Optional memory type filter." },
        scope: {
          type: "object",
          description: "Optional exact scope filter. Omit unless the relevant scope is known.",
          properties: {
            kind: { type: "string", description: "Scope kind, for example global, topic, project, domain, or person." },
            value: { type: "string", description: "Scope value. Leave empty only for global scope." }
          },
          required: ["kind"]
        },
        minScore: { type: "number", description: "Optional stricter score threshold. Values below the built-in minimum of 6 are ignored." }
      },
      required: ["query"]
    }
  },
  {
    name: "memory_save",
    description: "Save a durable long-term memory, or update an existing memory with the same scope, type, and subject. Save proactively in the same turn, without waiting to be asked, whenever the user asks you to remember something or states one of: explicit user preferences, corrections, stable decisions, recurring workflows, durable entity facts, and useful references. Do not save raw transcripts, secrets, temporary browser state, one-off task details, speculation, or facts readily derived from current code/page content. Choose a stable subject so repeated saves upsert instead of creating duplicates. Entities are specific named objects; keywords are alternative phrases, symptoms, actions, and use cases the user may later search for; always include the exact names the user used for it (e.g. their name for a script or feature).",
    schema: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["preference", "correction", "decision", "workflow", "entity", "reference"], description: "Kind of durable memory." },
        subject: { type: "string", description: "Stable, concise identity of this memory. Reuse the same subject to update it later." },
        summary: { type: "string", description: "Short self-contained retrieval summary, preferably under 150 Chinese characters or comparable length." },
        content: { type: "string", description: "Complete durable conclusion and essential rationale, not a raw transcript." },
        keywords: { type: "array", items: { type: "string" }, description: "5-12 likely future search phrases, including alternate wording, symptoms, actions, and use cases. Do not merely repeat subject or entities." },
        entities: { type: "array", items: { type: "string" }, description: "Specific named projects, products, people, organizations, websites, repositories, models, providers, versions, or error identifiers." },
        scope: {
          type: "object",
          properties: {
            kind: { type: "string", description: "Scope kind, for example global, topic, project, domain, or person." },
            value: { type: "string", description: "Scope value. Leave empty only for global scope." }
          },
          required: ["kind"]
        },
        importance: { type: "number", description: "Importance from 0 to 1. Defaults to 0.5; reserve high values for durable behavior-changing information." }
      },
      required: ["type", "subject", "summary", "content", "keywords", "entities", "scope"]
    }
  },
  {
    name: "memory_update",
    description: "Update a memory by exact id after recalling it. Omitted fields keep their current values. Prefer memory_save with the same stable subject for normal upserts; use this tool when correcting or restructuring a specific recalled memory.",
    schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Exact memory id returned by memory_search." },
        type: { type: "string", enum: ["preference", "correction", "decision", "workflow", "entity", "reference"] },
        subject: { type: "string" },
        summary: { type: "string" },
        content: { type: "string" },
        keywords: { type: "array", items: { type: "string" } },
        entities: { type: "array", items: { type: "string" } },
        scope: { type: "object", properties: { kind: { type: "string" }, value: { type: "string" } }, required: ["kind"] },
        importance: { type: "number" }
      },
      required: ["id"]
    }
  },
  {
    name: "memory_delete",
    description: "Delete one outdated or unwanted long-term memory by exact id. Search first when the id is not already known. Never guess an id or delete merely because a current instruction temporarily differs from memory.",
    schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Exact memory id returned by memory_search." }
      },
      required: ["id"]
    }
  }
];

const CODE_MODE_TOOLS = [
  {
    name: "exec",
    description:
      "Run JavaScript in the browser assistant runtime. The code runs inside an async function, so use await and return the final value explicitly. " +
      "Built-in tools are asynchronous functions on the global `tools` object, for example `const state = await tools.tab_list({}); return state;`. " +
      CODE_MODE_CORE_TOOL_SCHEMAS +
      CODE_MODE_TAB_OUTPUT_GUIDE +
      "For a temporary HTML page, visual report, diagram, or UI preview that the user can inspect, use `html_playground` from the `storage` domain: call `await tools.describeTool('storage', 'html_playground')` for its schema, then `await tools.html_playground(args)`. Keep `expanded` false by default; set it true only when the user explicitly asks to show the source editors or needs to inspect detailed code. Always pass readable multi-line HTML, CSS, and JavaScript with normal indentation; never minify or collapse playground source into one line. For a multi-file React or Vanilla JavaScript application with npm dependencies and a live Vite dev server preview in the Linux sandbox (only when the sandbox is enabled), discover and call `webide_project` in the same storage domain, then edit its returned VFS paths with the VFS tools. " +
      "Use `await tools.listDomains()` to discover built-in and MCP domains, `await tools.listTools(domain)` to list a domain, and `await tools.describeTool(domain, name)` for full schemas. Results include `source`, `domain`, and an exact `call` example. If an MCP server and built-in domain share a name, pass `{ source: 'mcp', domain }` or `{ source: 'builtin', domain }` to disambiguate. " +
      CODE_MODE_DISCOVERY_EXAMPLES +
      "Built-in tools are called as `await tools.tool_name(args)`; MCP tools are normally called as `await tools.mcp.server_name.tool_name(args)`. If an MCP server or tool name contains a hyphen or any other character that is not valid in a JavaScript identifier, use bracket notation for that property, for example `await tools.mcp['server-name']['tool-name'](args)`; otherwise JavaScript parses the hyphen as subtraction. Treat a non-null MCP outputSchema as server-declared; when it is null, inspect the actual result instead of guessing fields. " +
      "Image-producing tools return local placeholders such as `|deRef:img_1|` instead of base64 data URLs; pass the placeholder unchanged to later image tools, or return it so the host can display the image. " +
      "Use `await sleep(milliseconds)` for a delay inside the script. All tool functions return Promises. console.log output is diagnostic; only an explicit return value is the script result. " +
      "Never write an unbounded or non-terminating loop such as `while (true)` or `for (;;)`, and avoid recursion unless its termination is clearly bounded, because synchronous infinite execution cannot be interrupted by this runtime.",
    schema: {
      type: "object",
      properties: {
        code: {
          type: "string",
          description: "JavaScript async-function body. Use await for tool calls and return the final JSON-serializable value."
        }
      },
      required: ["code"]
    }
  },
  {
    name: "wait",
    description: "Pause the agent for a fixed number of seconds. Use this for external work or page transitions that need time to settle. Range: 1 to 300 seconds.",
    schema: {
      type: "object",
      properties: {
        seconds: {
          type: "number",
          description: "Whole number of seconds to wait, from 1 through 300."
        }
      },
      required: ["seconds"]
    }
  },
  ...PLAN_TOOLS,
  ...USER_INPUT_TOOLS,
  // Memory tools are first-class here (not only via exec) so recall/save costs one call
  // instead of a discovery round trip; otherwise the model almost never uses them.
  ...MEMORY_TOOLS,
  CREATE_SUBAGENT_TOOL
];

export function isImageToolName(toolName) {
  return IMAGE_TOOL_NAMES.has(String(toolName || "").trim());
}

export function isPostdogToolName(toolName) {
  return String(toolName || "").trim().startsWith("postdog_");
}

// ==================== Tool Definitions ====================

export const TOOLS = [
  {
    name: "sandbox_exec",
    description: "Run a shell command in the local persistent Linux sandbox (Alpine or Debian; needs the sandbox enabled in settings; no approval needed; runs as root; /bin/sh -lc; shell state does not persist between calls, so use cwd). Long commands do NOT block: the call waits up to yieldTimeMs (default 10 s), returns the output printed so far, and a command that has not finished keeps running as a job (running:true plus jobId). Then call sandbox_job with that jobId to read new output (only unseen output is returned), send stdin, or kill it. Use background:true for servers, watchers, builds and package installs you do not need to wait for. A job is killed after timeoutMs (default 600000, max 3600000), so pass a larger timeoutMs for long-lived servers. stdin is closed by default; set interactive:true to answer prompts via sandbox_job write. Output is merged stdout+stderr; at most ~30000 characters come back per call (start and end are kept), so redirect noisy output to a file and read it with sandbox_read_file or tail. Prefer non-interactive flags (apk add -q, apt-get install -y, npm i --no-fund). Network is off unless the user configured a Wisp proxy or a VLESS (WebSocket+TLS) link. Guest localhost is NOT the user's localhost: to expose a guest HTTP/WebSocket service, keep it running as a background job and give the user listeningPorts[].previewUrl from the result (private capability link, works only in this browser with this extension; an open preview keeps the VM awake). Not available to scheduled runs or external MCP clients.",
    schema: {
      type: "object",
      properties: {
        command: { type: "string", description: "Command executed by /bin/sh -lc." },
        cwd: { type: "string", description: "Absolute Linux working directory." },
        user: { type: "string", description: "Linux username; defaults to root." },
        yieldTimeMs: { type: "integer", minimum: 0, maximum: 120000, description: "How long to wait for the command to finish before returning partial output and leaving it running as a job. Default 10000 (1500 with background:true)." },
        background: { type: "boolean", description: "Return quickly (after about 1.5 s of output) and keep the command running as a job." },
        interactive: { type: "boolean", description: "Keep stdin open so sandbox_job write can answer prompts. Default false (stdin is closed immediately)." },
        timeoutMs: { type: "integer", minimum: 100, maximum: 3600000, description: "Whole-job time limit before it is killed. Default 600000." }
      },
      required: ["command"]
    }
  },
  {
    name: "sandbox_job",
    description: "Manage a command started by sandbox_exec that was still running (or list all jobs). action read: wait up to waitMs (default 5000) for new output or exit and return only output not seen yet; use this repeatedly to follow installs and builds. action write: send input (a string, include \n to press Enter) to stdin of an interactive:true job, optionally eof:true to close stdin, then return new output after waitMs (default 1000). action kill: SIGTERM then SIGKILL (force:true skips SIGTERM). action list: all jobs with status. Jobs end when the sandbox shuts down (it shuts down after 10 idle minutes with no running job). No approval is needed. Not available to scheduled runs or external MCP clients.",
    schema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["read", "write", "kill", "list"] },
        jobId: { type: "string", description: "The jobId returned by sandbox_exec. Not needed for list." },
        input: { type: "string", description: "Text written to stdin for action write." },
        eof: { type: "boolean", description: "Close stdin after writing (write only)." },
        force: { type: "boolean", description: "Kill with SIGKILL immediately (kill only)." },
        waitMs: { type: "integer", minimum: 0, maximum: 120000, description: "Maximum time to wait for new output or exit. Default 5000 for read, 1000 for write." }
      },
      required: ["action"]
    }
  },
  {
    name: "skill_load",
    description: "Load the full SKILL.md of a skill installed in the Linux sandbox (~/.agents/skills). Pass the path (or name) shown in the Skills list of the system prompt. Returns the instructions plus the skill directory, so bundled scripts can be run with sandbox_exec (cwd = directory). Wakes the sandbox if it is asleep; no approval needed. Load a skill once per conversation. Not available to scheduled runs or external MCP clients.",
    schema: { type: "object", properties: { path: { type: "string", description: "Skill path from the Skills list, e.g. \"web-design\"." }, name: { type: "string", description: "Skill name; used when path is not given." } } }
  },
  {
    name: "sandbox_read_file",
    description: "Read a regular file up to 1 MiB inside the local Linux sandbox. Requires sandbox enabled. No approval is needed. Use base64 for binary files. These paths are separate from browser VFS and the host filesystem.",
    schema: { type: "object", properties: { path: { type: "string", description: "Absolute Linux path." }, encoding: { type: "string", enum: ["utf8", "base64"], description: "Defaults to utf8." } }, required: ["path"] }
  },
  {
    name: "sandbox_write_file",
    description: "Write or overwrite a file up to 1 MiB inside the local persistent Linux sandbox. Requires sandbox enabled. No approval is needed. Parent directory must exist. Use base64 for binary content.",
    schema: { type: "object", properties: { path: { type: "string", description: "Absolute Linux path." }, content: { type: "string" }, encoding: { type: "string", enum: ["utf8", "base64"], description: "Defaults to utf8." } }, required: ["path", "content"] }
  },

  {
    name: "tool_list_group",
    description: "List the available tools in one capability group. Use this before calling a tool that is not currently available. Built-in group names are English identifiers such as groups, downloads, automation, and storage. Lazy MCP servers are also available by their configured server names.",
    schema: {
      type: "object",
      properties: {
        group: { type: "string", description: "A built-in capability group or configured lazy MCP server name." }
      },
      required: ["group"]
    }
  },
  {
    name: "tool_enable",
    description: "Enable listed tools for the current conversation after discovering them with tool_list_group. Enabled tools become callable on the next request and remain available for this conversation.",
    schema: {
      type: "object",
      properties: {
        names: {
          type: "array",
          description: "Function names returned by tool_list_group. Enable only the tools needed for the task.",
          items: { type: "string" },
          maxItems: 10
        }
      },
      required: ["names"]
    }
  },

  ...PLAN_TOOLS,
  ...USER_INPUT_TOOLS,
  {
    name: "tab_list",
    description: "Get a snapshot of all currently open browser tabs. Returns each tab's id, url, title, and lastAccessed, plus capturedAt timing fields so you can judge whether the tab state may be stale and refresh it again if needed. Use when the user asks about open tabs, browser context, or page-related questions and you need to identify the right tab first.",
    schema: {
      type: "object",
      properties: {
        maxSize: {
          type: "number",
          description: "Maximum number of tabs to return. Defaults to -1 (no limit)."
        },
        briefUrl: {
          type: "boolean",
          description: "If true, return only the hostname (domain) instead of the full URL. Useful to reduce response size when full URLs are not needed."
        }
      },
      required: []
    }
  },
  {
    name: "tab_extract",
    description: "Extract the text content of a browser tab. Also returns tab metadata including title, url, and lastAccessed when available. Use when you need to read page content to answer the user's question.",
    schema: {
      type: "object",
      properties: {
        tabId: { type: "number", description: "The browser tab ID to extract content from" }
      },
      required: ["tabId"]
    }
  },
  {
    name: "tab_scroll",
    description: "Scroll a browser tab and return the updated scroll position. Use when you need to inspect another part of the currently visible page before taking another screenshot or reading the layout. If tabId is omitted, scrolls the current active tab.",
    schema: {
      type: "object",
      properties: {
        tabId: { type: "number", description: "Optional browser tab ID. Defaults to the current active tab." },
        deltaY: { type: "number", description: "Optional vertical scroll delta in pixels. Positive scrolls down, negative scrolls up." },
        pageFraction: { type: "number", description: "Optional fraction of one viewport height to scroll, such as 0.8 or -1." },
        position: {
          type: "string",
          enum: ["top", "bottom"],
          description: "Optional absolute scroll target. Use 'top' or 'bottom'."
        },
        behavior: {
          type: "string",
          enum: ["auto", "smooth"],
          description: "Scroll behavior. Defaults to 'auto'."
        }
      },
      required: []
    }
  },
  {
    name: "tab_snapshot",
    description: "Create a compact AX-like semantic snapshot of a browser tab. Returns `content` as an indented text tree containing meaningful visible text, headings, lists, tables, forms, dialogs, interaction selectors, and control states. Empty non-interactive elements are omitted. Pass an @snapshotId#ref selector from the snapshot to DOM action tools. Refresh after navigation or stale_snapshot.",
    schema: {
      type: "object",
      properties: {
        tabId: { type: "number", description: "Optional browser tab ID. Defaults to the current active tab." },
        maxResults: { type: "number", description: "Maximum semantic and text nodes to process (default 500, max 1000)." },
        maxTextLength: { type: "number", description: "Maximum characters retained for each text node or accessible name (default 500, range 50-2000)." },
        maxSnapshotChars: { type: "number", description: "Maximum characters in the final serialized snapshot response (default 30000, range 2000-100000). The tree is pruned from the end when necessary." },
        includeHidden: { type: "boolean", description: "Include hidden interaction nodes. Defaults to false." }
      },
      required: []
    }
  },
  ...[
    ["tab_reload", "Reload a browser tab."],
    ["tab_back", "Navigate a browser tab backward in history."],
    ["tab_forward", "Navigate a browser tab forward in history."]
  ].map(([name, description]) => ({ name, description, schema: { type: "object", properties: { tabId: { type: "number", description: "Optional browser tab ID. Defaults to the current active tab." } }, required: [] } })),
  {
    name: "tab_wait",
    description: "Wait for a browser tab URL to contain or exactly equal a value.",
    schema: { type: "object", properties: { tabId: { type: "number" }, url: { type: "string" }, match: { type: "string", enum: ["contains", "exact"] }, timeoutMs: { type: "number" }, pollIntervalMs: { type: "number" } }, required: ["url"] }
  },
  {
    name: "dom_query",
    description: "Query the current page DOM and return matching elements with text, attributes, positions, and match count. Use this to inspect the page structure before interacting with it.",
    schema: {
      type: "object",
      properties: {
        ...DOM_LOCATOR_PROPERTIES,
        maxResults: { type: "number", description: "Maximum number of matching elements to return (default 5, max 20)." }
      },
      required: []
    }
  },
  {
    name: "dom_click",
    description: "Click a DOM element using a snapshot selector such as @snap_mxyz_abcd#e3, a CSS selector, or a text locator. Prefer the selector returned by tab_snapshot for reliable interaction.",
    schema: {
      type: "object",
      properties: DOM_LOCATOR_PROPERTIES,
      required: []
    }
  },
  ...[
    ["dom_double_click", "Dispatch a synthetic double-click sequence to an element."],
    ["dom_right_click", "Dispatch a synthetic right-click/contextmenu sequence to an element."],
    ["dom_scroll_into_view", "Scroll an element into view without clicking or highlighting it."]
  ].map(([name, description]) => ({ name, description, schema: { type: "object", properties: DOM_LOCATOR_PROPERTIES, required: [] } })),
  {
    name: "dom_check",
    description: "Reliably set a checkbox or radio to the requested checked state and dispatch input/change events.",
    schema: { type: "object", properties: { ...DOM_LOCATOR_PROPERTIES, checked: { type: "boolean", description: "Requested checked state." } }, required: ["checked"] }
  },
  {
    name: "dom_wait",
    description: "Wait until an element is present, absent, visible, hidden, enabled, or disabled.",
    schema: {
      type: "object",
      properties: {
        ...DOM_LOCATOR_PROPERTIES,
        state: { type: "string", enum: ["present", "absent", "visible", "hidden", "enabled", "disabled"], description: "DOM state to wait for. Defaults to present." },
        timeoutMs: { type: "number", description: "Maximum wait time in milliseconds (default 5000, max 10000)." },
        pollIntervalMs: { type: "number", description: "Polling interval in milliseconds (default 100, minimum 50)." }
      },
      required: []
    }
  },
  {
    name: "dom_hover",
    description: "Scroll to an element and dispatch synthetic pointer and mouse hover events. This triggers JavaScript hover handlers but may not activate browser-native CSS :hover state.",
    schema: {
      type: "object",
      properties: DOM_LOCATOR_PROPERTIES,
      required: []
    }
  },
  {
    name: "dom_focus",
    description: "Scroll to and focus a DOM element using a snapshot selector, CSS selector, or text locator.",
    schema: {
      type: "object",
      properties: DOM_LOCATOR_PROPERTIES,
      required: []
    }
  },
  {
    name: "dom_set_value",
    description: "Set the value of an input, textarea, or select element using a snapshot selector, CSS selector, or text locator, then dispatch input/change events.",
    schema: {
      type: "object",
      properties: {
        ...DOM_LOCATOR_PROPERTIES,
        value: { type: "string", description: "The value to set on the target form element." }
      },
      required: ["value"]
    }
  },
  {
    name: "dom_select_option",
    description: "Select one or more options in a native select element by option value or visible label, then dispatch input and change events.",
    schema: {
      type: "object",
      properties: {
        ...DOM_LOCATOR_PROPERTIES,
        values: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          description: "Option values or visible labels to select. A non-multiple select uses the first match."
        }
      },
      required: ["values"]
    }
  },
  {
    name: "dom_style",
    description: "Temporarily apply inline CSS styles to a matched DOM element. Useful for visual debugging or emphasizing an element for the user.",
    schema: {
      type: "object",
      properties: {
        ...DOM_LOCATOR_PROPERTIES,
        styles: {
          type: "object",
          description: "Object mapping CSS property names to values, e.g. {\"outline\":\"3px solid red\"}"
        },
        durationMs: { type: "number", description: "How long to keep the styles before restoring them (default 2000ms)." }
      },
      required: ["styles"]
    }
  },
  {
    name: "dom_get_html",
    description: "Get the inner or outer HTML of a matched DOM element. Use this when you need markup context for a specific part of the page.",
    schema: {
      type: "object",
      properties: {
        ...DOM_LOCATOR_PROPERTIES,
        mode: {
          type: "string",
          enum: ["outer", "inner"],
          description: "Whether to return the element's outerHTML or innerHTML. Defaults to outer."
        },
        maxLength: { type: "number", description: "Maximum HTML length to return (default 4000, max 20000)." }
      },
      required: []
    }
  },
  {
    name: "dom_highlight",
    description: "Scroll the page to a matched DOM element and flash a visible highlight around it for about one second so the user can spot it on the page.",
    schema: {
      type: "object",
      properties: {
        ...DOM_LOCATOR_PROPERTIES,
        durationMs: { type: "number", description: "How long the highlight should remain visible (default 1000ms)." }
      },
      required: []
    }
  },
  {
    name: "eval_js",
    description: "Dangerous tool. Execute arbitrary JavaScript on a browser tab through a Sval interpreter with sandBox:false in the page's main JavaScript world. The packaged interpreter is injected with chrome.scripting when needed, so page CSP cannot block loading or evaluation. Use only when structured DOM tools are insufficient. It can access page-owned JavaScript variables and page-world APIs such as fetch and XMLHttpRequest to observe network requests and responses. The application will handle explicit user confirmation before execution, so do not ask the user for confirmation in natural language; call the tool directly when needed. Scripts can be saved and reused: once a script works, save it with vfs_write_file as /scripts/<name>.js, starting with a comment that says what it does, which site it is for and what `args` it expects; later run it by passing `path` instead of `jsScript`. Use vfs_list on /scripts to find saved scripts before writing a new one.",
    schema: {
      type: "object",
      properties: {
        tabId: { type: "number", description: "Optional browser tab ID. Defaults to the current active tab." },
        jsScript: { type: "string", description: "JavaScript source code to execute through Sval with sandBox:false in the page's main world. Use `return ...` if you want a result value back. Provide either jsScript or path." },
        path: { type: "string", description: "VFS path of a saved script to run instead of jsScript, for example /scripts/export-table.js. If both are given, path wins." },
        args: { type: "object", description: "Optional JSON object passed to the script, which reads it as the variable `args`. Mainly for saved scripts run by path." }
      }
    }
  },
  {
    name: "tab_open",
    description: "Open a new browser tab with the given URL. By default focuses on the new tab. Returns tab metadata including lastAccessed when available. Tabs opened only to look something up are your responsibility: note the returned tabId and close it with tab_close when you are done with it (use active:false for background lookups so the user is not interrupted).",
    schema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The URL to open" },
        active: { type: "boolean", description: "Whether to focus on the new tab (default true). Set false to open in background." }
      },
      required: ["url"]
    }
  },
  {
    name: "tab_focus",
    description: "Switch focus to an existing browser tab by its ID. If the tab is in a different browser window, move it into the current window first, then focus it. Returns tab metadata including windowId and lastAccessed when available.",
    schema: {
      type: "object",
      properties: {
        tabId: { type: "number", description: "The tab ID to focus on" }
      },
      required: ["tabId"]
    }
  },
  {
    name: "tab_close",
    description: "Close one or more browser tabs by their IDs. Use it to clean up tabs you opened for research once you have what you need; do not close tabs you did not open. Returns metadata for each tab before it was closed, including lastAccessed when available.",
    schema: {
      type: "object",
      properties: {
        tabIds: {
          type: "array",
          items: { type: "number" },
          description: "Array of tab IDs to close"
        }
      },
      required: ["tabIds"]
    }
  },
  {
    name: "tab_group",
    description: "Group multiple browser tabs together with a label and color. Use when the user asks to organize tabs.",
    schema: {
      type: "object",
      properties: {
        tabIds: {
          type: "array",
          items: { type: "number" },
          description: "Array of tab IDs to group together"
        },
        name: { type: "string", description: "Display name for the tab group" },
        color: {
          type: "string",
          enum: ["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"],
          description: "Color for the tab group"
        }
      },
      required: ["tabIds", "name"]
    }
  },
  {
    name: "group_list",
    description: "Get a snapshot of all tab groups across browser windows. Returns each group's metadata and current tabs, plus capturedAt timing fields. Use when the user asks about groups or tab organization.",
    schema: {
      type: "object",
      properties: {},
      required: []
    }
  },
  {
    name: "group_get",
    description: "Get a snapshot of a specific tab group by its groupId, including current tabs and capturedAt timing fields.",
    schema: {
      type: "object",
      properties: {
        groupId: { type: "number", description: "The browser tab group ID" }
      },
      required: ["groupId"]
    }
  },
  {
    name: "group_update",
    description: "Update a tab group's title, color, and/or collapsed state. Returns the updated group snapshot.",
    schema: {
      type: "object",
      properties: {
        groupId: { type: "number", description: "The browser tab group ID" },
        name: { type: "string", description: "New display title for the group" },
        color: {
          type: "string",
          enum: ["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"],
          description: "New color for the tab group"
        },
        collapsed: { type: "boolean", description: "Whether the group should be collapsed" }
      },
      required: ["groupId"]
    }
  },
  {
    name: "group_add_tabs",
    description: "Add one or more tabs to an existing tab group. Returns the updated group snapshot.",
    schema: {
      type: "object",
      properties: {
        groupId: { type: "number", description: "The browser tab group ID" },
        tabIds: {
          type: "array",
          items: { type: "number" },
          description: "Array of tab IDs to add to the group"
        }
      },
      required: ["groupId", "tabIds"]
    }
  },
  {
    name: "group_remove_tabs",
    description: "Remove one or more tabs from their current tab groups. Returns the updated tab metadata after ungrouping.",
    schema: {
      type: "object",
      properties: {
        tabIds: {
          type: "array",
          items: { type: "number" },
          description: "Array of tab IDs to remove from their current groups"
        }
      },
      required: ["tabIds"]
    }
  },
  {
    name: "group_ungroup",
    description: "Dissolve an entire tab group by its groupId. Returns the group snapshot captured before ungrouping and the resulting tabs.",
    schema: {
      type: "object",
      properties: {
        groupId: { type: "number", description: "The browser tab group ID" }
      },
      required: ["groupId"]
    }
  },
  {
    name: "history_search",
    description: "Search browser history by keyword. Returns recent matching URLs with titles and visit times. Use when the user asks about previously visited pages.",
    schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search keyword" },
        maxResults: { type: "number", description: "Maximum number of results to return (default 10)" }
      },
      required: ["query"]
    }
  },
  {
    name: "history_recent",
    description: "List recent browser history entries within a time range. Use when the user asks for recently visited pages without a keyword filter.",
    schema: {
      type: "object",
      properties: {
        startTime: { type: "number", description: "Optional inclusive start timestamp in milliseconds. Defaults to 7 days ago." },
        endTime: { type: "number", description: "Optional inclusive end timestamp in milliseconds. Defaults to now." },
        maxResults: { type: "number", description: "Maximum number of results to return (default 100, max 100)." }
      },
      required: []
    }
  },
  {
    name: "tab_get_active",
    description: "Get a snapshot of the active tab in the current extension/side-panel window. Use when the user says 'this page', 'current page', 'the page I'm looking at', etc. This does not require Chrome to have operating-system focus. Returns the tab's ID, URL, title, lastAccessed, and capturedAt timing fields so you can then use tab_extract to read its content and judge whether the snapshot may need refreshing.",
    schema: {
      type: "object",
      properties: {},
      required: []
    }
  },
  {
    name: "tab_screenshot",
    description:
      "Capture a screenshot of a browser tab. By default captures only the visible viewport using Chrome's captureVisibleTab (requires that tab to be active in its window). Set fullPage: true to capture the full scrollable page by stitching multiple viewport screenshots. In full-page mode, sticky headers (position:fixed/sticky elements near the top) are automatically hidden after the first frame to prevent content obstruction. Output is width-capped JPEG for readability. Also works on this extension's own Playground / Web IDE tabs (viewport only; fullPage is ignored there), so use it to visually verify frontend code you wrote.",
    schema: {
      type: "object",
      properties: {
        windowId: { type: "number", description: "Window ID passed to captureVisibleTab (default: the resolved tab's window)" },
        tabId: { type: "number", description: "Optional tab to capture. When omitted, uses the active tab in the current extension/side-panel window. When set, that tab is activated before capture." },
        fullPage: { type: "boolean", description: "When true, capture the entire scrollable page by scrolling and stitching viewport screenshots together. Sticky headers are automatically hidden after the first frame to prevent content obstruction." },
        maxScreens: { type: "number", description: "Maximum number of viewport screenshots to capture for fullPage mode (default: 40, range: 1-100). Only used when fullPage is true." },
        settleMs: { type: "number", description: "Milliseconds to wait after scrolling for lazy content to render (default: 250, range: 0-5000). Only used when fullPage is true." }
      },
      required: []
    }
  },
  {
    name: "window_list",
    description: "Get a snapshot of all browser windows. Returns each window's metadata and its current tabs, plus capturedAt timing fields. Use when the user asks about windows, cross-window tab organization, or which window contains a tab.",
    schema: {
      type: "object",
      properties: {},
      required: []
    }
  },
  {
    name: "window_get_current",
    description: "Get a snapshot of the current browser window, including its tabs and capturedAt timing fields.",
    schema: {
      type: "object",
      properties: {},
      required: []
    }
  },
  {
    name: "window_focus",
    description: "Focus a browser window by its ID. Returns the focused window snapshot.",
    schema: {
      type: "object",
      properties: {
        windowId: { type: "number", description: "The browser window ID to focus" }
      },
      required: ["windowId"]
    }
  },
  {
    name: "window_move_tab",
    description: "Move one or more tabs into a target browser window. Returns metadata for the moved tabs and the target window snapshot.",
    schema: {
      type: "object",
      properties: {
        tabIds: {
          type: "array",
          items: { type: "number" },
          description: "Array of tab IDs to move"
        },
        windowId: { type: "number", description: "The target browser window ID" }
      },
      required: ["tabIds", "windowId"]
    }
  },
  {
    name: "window_create",
    description: "Create a new browser window. You may optionally provide a URL to open and whether the new window should be focused.",
    schema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Optional URL to open in the new window" },
        focused: { type: "boolean", description: "Whether the new window should be focused (default true)" }
      },
      required: []
    }
  },
  {
    name: "window_close",
    description: "Close a browser window by its ID. Returns the window snapshot captured before closing.",
    schema: {
      type: "object",
      properties: {
        windowId: { type: "number", description: "The browser window ID to close" }
      },
      required: ["windowId"]
    }
  },
  {
    name: "get_current_time",
    description: "Get the current date, time and timezone. Use when you need to know the current time, or when the user asks about time, or before setting a reminder with an absolute timestamp.",
    schema: {
      type: "object",
      properties: {},
      required: []
    }
  },
  {
    name: "schedule_agent",
    description: "Schedule a fresh autonomous assistant session in an unfocused popup. Uses the configured model and persists the conversation in history. Supports once, fixed-interval and daily calendar schedules with time zones. Missed occurrences coalesce into one run, and overlapping occurrences are skipped. Creation always asks the user to confirm and choose dangerous-tool access; do not ask separately in prose. No user-input or approval tools are available during the run.",
    schema: { type: "object", properties: {
      prompt: { type: "string", description: "Task prompt for each fresh session." },
      delaySeconds: { type: "number", description: "Delay until first run." },
      timestamp: { type: "number", description: "First run Unix milliseconds; use instead of delaySeconds." },
      repeatSeconds: { type: "number", minimum: 60, description: "Optional fixed interval in seconds. Prefer schedule for new tasks." },
      schedule: { type: "object", description: "Explicit schedule: once with delaySeconds or timestamp; interval with everySeconds (minimum 60), optional first-run delaySeconds/timestamp; daily with time HH:mm and IANA timeZone, e.g. Asia/Shanghai. Relative delays begin after creation is approved. Fixed intervals skip overlapping occurrences. Daily runs use the specified local clock time.", properties: {
        type: { type: "string", enum: ["once", "interval", "daily"] },
        delaySeconds: { type: "number" }, timestamp: { type: "number" }, everySeconds: { type: "number", minimum: 60 },
        time: { type: "string", description: "Daily clock time HH:mm, e.g. 00:00" },
        timeZone: { type: "string", description: "IANA time zone, e.g. Asia/Shanghai. Defaults to the browser time zone." }
      }, required: ["type"] },
      timeoutSeconds: { type: "number", description: "Maximum run duration, default 600 seconds." },
      label: { type: "string" }
    }, required: ["prompt"] }
  },
  {
    name: "list_scheduled",
    description: "List all scheduled jobs that are pending, running, or completed within the last 24 hours, including their IDs, labels, planned fire times, and statuses.",
    schema: {
      type: "object",
      properties: {},
      required: []
    }
  },
  {
    name: "cancel_scheduled",
    description: "Cancel a pending scheduled assistant task by its ID. Cancelled jobs remain visible with status=cancelled for 24 hours before cleanup.",
    schema: {
      type: "object",
      properties: {
        scheduleId: { type: "string", description: "The schedule ID to cancel" }
      },
      required: ["scheduleId"]
    }
  },
  {
    name: "clear_completed_scheduled",
    description: "Manually clear completed scheduled jobs, including succeeded, failed, and cancelled entries.",
    schema: {
      type: "object",
      properties: {},
      required: []
    }
  },
  ...MEMORY_TOOLS,
  {
    name: "stash_in_browser",
    description: "Stash arbitrary user-requested content or notes in the browser virtual filesystem with an optional expiration time. Stashes are stored per-extension and shared across all tabs. Use the dedicated memory tools instead for Agent long-term preferences, corrections, decisions, and cross-conversation recall. Not related to browser history or browsing records.",
    schema: {
      type: "object",
      properties: {
        title: { type: "string", description: "A unique title/key for this stash. Used to look up and manage the stash later." },
        info: { type: "string", description: "The information content to store in the stash." },
        expireAt: { type: "number", description: "Expiration timestamp in Unix milliseconds. Use -1 for permanent storage. Defaults to permanent storage if omitted; only set a finite future timestamp when the information should intentionally expire, such as one month from now." }
      },
      required: ["title", "info"]
    }
  },
  {
    name: "unstash_in_browser",
    description: "Retrieve a previously stashed information entry by its title. Returns the stored info string, or an error if the title is not found or the stash has expired.",
    schema: {
      type: "object",
      properties: {
        title: { type: "string", description: "The title/key of the stash to retrieve." }
      },
      required: ["title"]
    }
  },
  {
    name: "list_stashes_in_browser",
    description: "List all stash titles currently stored in the browser virtual filesystem. Expired stashes are automatically filtered out. Use this to discover what stashes exist before retrieving them.",
    schema: {
      type: "object",
      properties: {},
      required: []
    }
  },
  {
    name: "remove_stash_in_browser",
    description: "Remove a stash entry by its title. Returns success whether or not the stash existed.",
    schema: {
      type: "object",
      properties: {
        title: { type: "string", description: "The title/key of the stash to remove." }
      },
      required: ["title"]
    }
  },
  {
    name: "list_macros",
    description: "List saved browser macros that can be replayed. Use this before run_macro unless the user provided an exact macro id. Returns macro ids, names, start URLs, step counts, and input variables including input_1/input_2 keys for overriding recorded inputs.",
    schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional search text matched against macro name." }
      },
      required: []
    }
  },
  {
    name: "describe_macro",
    description: "Get details about a saved browser macro, including start URL, step summary, and input variables. Use this before run_macro when you need to know which inputValues keys to provide or override.",
    schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Saved macro id." }
      },
      required: ["id"]
    }
  },
  {
    name: "run_macro",
    description: "Run a saved browser macro by opening its startUrl in a new tab and replaying its steps. Provide top-level arguments: id, inputValues, speed, and stepDelayMs. Use inputValues to override recorded input/change values, including text inputs, password inputs, selects, checkboxes, and radio steps. Call describe_macro first if you do not know the input keys.",
    schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "The saved macro id to run. Get this from list_macros or describe_macro." },
        inputValues: {
          type: "object",
          description: "Optional values keyed by macro input key such as input_1, input_2, or a step valueRef. Only include keys you want to override; missing keys keep the macro's recorded/default values. Radio/checkbox values should be true/false strings or booleans."
        },
        speed: {
          type: "string",
          enum: ["slow", "normal", "fast", "instant"],
          description: "Replay speed preset. Defaults to normal. If stepDelayMs is provided, it overrides the preset delay."
        },
        stepDelayMs: {
          type: "number",
          description: "Optional custom delay between operations in milliseconds. When provided, it overrides the selected speed preset."
        }
      },
      required: ["id"]
    }
  },
  {
    name: "download",
    description: "Trigger a browser download and save it to the user's Downloads folder. Provide EITHER `url` (an http(s):// link or a base64 data: URL) OR `content` (a plain text string to write into the file), together with `fileName`. When `url` is given, the browser performs the download with the user's existing cookies/session, which works for pages that require authentication. Use `content` for generating reports, notes, or other text artifacts on the fly. The optional `mimeType` only affects `content` text downloads; it does not change the MIME type of `url` downloads.",
    schema: {
      type: "object",
      properties: {
        fileName: { type: "string", description: "The name of the file to save, including extension (e.g. 'report.md', 'data.json', 'image.png')." },
        url: { type: "string", description: "Optional source URL. Supports http(s):// links (cookies are sent) and base64 data: URLs (e.g. 'data:image/png;base64,...'). Mutually exclusive with `content`." },
        content: { type: "string", description: "Optional plain text content to save into the file. Mutually exclusive with `url`." },
        mimeType: { type: "string", description: "Optional MIME type for `content` text downloads, such as 'text/markdown;charset=utf-8', 'application/json;charset=utf-8', 'text/csv;charset=utf-8', or 'text/html;charset=utf-8'. Ignored for `url` downloads; for http(s) URLs the server/browser determines MIME, and for data: URLs the MIME is already embedded in the URL." }
      },
      required: ["fileName"]
    }
  },
  {
    name: "download_list",
    description: "List the most recent browser downloads (newest first). Each entry includes the absolute local file path under `filename`, plus state/size/mime info. Use this when the user asks 'what did I download recently' or to find a file path you previously saved with the `download` tool.",
    schema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Maximum number of records to return (default 20, max 100)." }
      },
      required: []
    }
  },
  {
    name: "download_search",
    description: "Search browser download history with filters. Each result includes `filename` (absolute local path), `url`, `state`, `mime`, `totalBytes`, `startTime`/`endTime`, etc. Use this when the user asks for a specific past download, or to find a file path by URL or name fragment.",
    schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Free-text terms (space-separated). All terms must appear in the URL or filename. Case-insensitive substring match." },
        filenameRegex: { type: "string", description: "Optional regular expression matched against the absolute file path." },
        urlRegex: { type: "string", description: "Optional regular expression matched against the source URL." },
        state: { type: "string", enum: ["in_progress", "interrupted", "complete"], description: "Filter by download state." },
        startedAfter: { type: "number", description: "Only return downloads started at or after this Unix timestamp in milliseconds." },
        startedBefore: { type: "number", description: "Only return downloads started at or before this Unix timestamp in milliseconds." },
        limit: { type: "number", description: "Maximum number of records to return (default 50, max 100)." }
      },
      required: []
    }
  },
  {
    "name": "postdog_delete_folder",
    "description": "Delete a Postdog folder recursively, including all subfolders and their saved requests.",
    "schema": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "description": "Folder id to delete."
        }
      },
      "required": [
        "id"
      ]
    }
  },
  {
    "name": "postdog_delete_request",
    "description": "Delete one saved Postdog API request.",
    "schema": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "description": "Request id to delete."
        }
      },
      "required": [
        "id"
      ]
    }
  },
  {
    "name": "postdog_delete_environment",
    "description": "Delete a Postdog environment and all its variables. If active, another environment becomes active when available.",
    "schema": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "description": "Environment id to delete."
        }
      },
      "required": [
        "id"
      ]
    }
  },
  {
    "name": "postdog_set_environment_variable",
    "description": "Create or update one environment variable without replacing other variables. Omitted enabled preserves its current state (new variables default to enabled). Secret remains secret once set; secret values are redacted from results.",
    "schema": {
      "type": "object",
      "properties": {
        "environmentId": {
          "type": "string",
          "description": "Environment id; use postdog_list_environments to find it."
        },
        "key": {
          "type": "string",
          "description": "Variable name."
        },
        "value": {
          "type": "string",
          "description": "Variable value; empty string is allowed."
        },
        "enabled": {
          "type": "boolean"
        },
        "secret": {
          "type": "boolean"
        }
      },
      "required": [
        "environmentId",
        "key",
        "value"
      ]
    }
  },
  {
    "name": "postdog_delete_environment_variable",
    "description": "Delete one variable from a Postdog environment without modifying other variables. Secret values are redacted from results.",
    "schema": {
      "type": "object",
      "properties": {
        "environmentId": {
          "type": "string",
          "description": "Environment id; use postdog_list_environments to find it."
        },
        "key": {
          "type": "string",
          "description": "Variable name."
        }
      },
      "required": [
        "environmentId",
        "key"
      ]
    }
  },
  {
    name: "postdog_list_folders",
    description: "List Postdog folders used to organize saved API requests.",
    schema: { type: "object", properties: {}, required: [] }
  },
  {
    name: "postdog_save_folder",
    description: "Create or update a Postdog folder. Folder preScript runs before each request's preScript; folder postScript runs after each request's postScript.",
    schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Optional existing folder id to update." },
        name: { type: "string", description: "Folder name." },
        parentId: { type: "string", description: "Optional parent folder id for nesting (folder scripts run outermost first)." },
        preScript: { type: "string", description: "Optional script run before requests in this folder." },
        postScript: { type: "string", description: "Optional script run after requests in this folder." }
      },
      required: ["name"]
    }
  },
  {
    name: "postdog_list_requests",
    description: "List saved Postdog API requests. Use this before running or editing a request unless the user gave an exact request id.",
    schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional search text matched against request name, method, or URL." }
      },
      required: []
    }
  },
  {
    name: "postdog_get_request",
    description: "Get full details for one saved Postdog request, including headers, query params, body, and scripts.",
    schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Saved Postdog request id." }
      },
      required: ["id"]
    }
  },
  {
    name: "postdog_save_request",
    description: "Create or update a Postdog API request. Scripts can use `postdog` (alias `$`): $.env.get/set/unset (set also accepts an object for batch updates), $.request.headers/query.set(k, v) or .set({ k: v }), $.request.body.set(obj), $.response.json(), $.test(name, passed); variables are referenced as {{name}} in URL, headers, query, and body. Built-in template functions include {{$guid()}}, {{$now()}}, and {{$timestamp()}}.",
    schema: {
      type: "object",
      properties: {
        request: {
          type: "object",
          description: "Request object with optional id, name, folderId, method, url, headers, query, body, preScript, and postScript."
        }
      },
      required: ["request"]
    }
  },
  {
    name: "postdog_run_request",
    description: "Run a saved or inline Postdog request. Pre-script runs before fetch; post-script runs after fetch and can save values such as objId into the active environment for later requests. Returns a runId that can be used with postdog_get_history_run.",
    schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Saved request id to run." },
        request: { type: "object", description: "Optional inline request object to save and run when id is not provided." }
      },
      required: []
    }
  },
  {
    name: "postdog_list_history",
    description: "List recent Postdog run history summaries. Provide requestId to list runIds for one request. Use postdog_get_history_run to fetch full request/response details.",
    schema: {
      type: "object",
      properties: {
        requestId: { type: "string", description: "Optional saved request id to filter history." }
      },
      required: []
    }
  },
  {
    name: "postdog_get_history_run",
    description: "Get one Postdog run detail by runId, including execution time, duration, status code, request URL/headers/body, response headers/body, tests, and logs.",
    schema: {
      type: "object",
      properties: {
        runId: { type: "string", description: "Run id returned by postdog_run_request or postdog_list_history." }
      },
      required: ["runId"]
    }
  },
  {
    name: "postdog_list_environments",
    description: "List Postdog environments and the active environment. Secret values are redacted.",
    schema: { type: "object", properties: {}, required: [] }
  },
  {
    name: "postdog_save_environment",
    description: "Create or update a Postdog environment. Variables are simple key/value pairs; secret variables are redacted from tool results.",
    schema: {
      type: "object",
      properties: {
        environment: {
          type: "object",
          description: "Environment object with optional id, required name, and variables array of {key,value,enabled,secret}."
        }
      },
      required: ["environment"]
    }
  },
  {
    name: "postdog_set_active_environment",
    description: "Set the active Postdog environment used for variable substitution and script env writes.",
    schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Environment id." }
      },
      required: ["id"]
    }
  },
  {
    name: "postdog_list_flows",
    description: "List Postdog flows (编排). A flow runs saved requests in order with optional sleep and script steps and stops at the first step that throws. Returns each flow's steps in short form.",
    schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional case-insensitive substring matched against flow names." }
      },
      required: []
    }
  },
  {
    name: "postdog_get_flow",
    description: "Get one Postdog flow with all steps (including script step code) and the flow preScript / postScript.",
    schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Flow id from postdog_list_flows." }
      },
      required: ["id"]
    }
  },
  {
    name: "postdog_save_flow",
    description: "Create a Postdog flow, or update one by id (only the fields you pass change; pass the full steps array to change steps). Steps run in order: {type:\"request\", requestId} runs a saved request (ids from postdog_list_requests); {type:\"delay\", ms} sleeps; {type:\"script\", script} runs a script with no request ($.env, $.assert, $.sleep, $.log available). The flow preScript / postScript run around EVERY request step: folder pre → flow pre → request pre → send → request post → flow post → folder post. A step fails only when a script throws (e.g. $.assert(cond, msg)), the request cannot be sent, or the network fails; the HTTP status code does not fail a step by itself — check it in a script, e.g. $.assert($.response.ok, \"HTTP \" + $.response.status). Values pass between steps through the active environment ($.env.set / {{name}}).",
    schema: {
      type: "object",
      properties: {
        flow: {
          type: "object",
          description: "Flow object: optional id (update), name (required on create), optional preScript, postScript, and steps array.",
          properties: {
            id: { type: "string" },
            name: { type: "string" },
            preScript: { type: "string" },
            postScript: { type: "string" },
            steps: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  type: { type: "string", enum: ["request", "delay", "script"] },
                  requestId: { type: "string", description: "For request steps." },
                  ms: { type: "number", description: "For delay steps, milliseconds (max 3600000)." },
                  script: { type: "string", description: "For script steps." }
                },
                required: ["type"]
              }
            }
          }
        }
      },
      required: ["flow"]
    }
  },
  {
    name: "postdog_delete_flow",
    description: "Delete a Postdog flow and its run records. The requests it references are not deleted.",
    schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Flow id." }
      },
      required: ["id"]
    }
  },
  {
    name: "postdog_run_flow",
    description: "Run a saved Postdog flow against the active environment and wait for it to finish (up to 10 minutes). Returns the run status (passed / failed / stopped), the failing step and its error, and per-step results: HTTP status, tests, error logs, a body preview, and historyRunId for postdog_get_history_run. An open Postdog page shows the run live.",
    schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Flow id." }
      },
      required: ["id"]
    }
  },
  {
    name: "postdog_list_flow_runs",
    description: "List the recent runs of one Postdog flow (newest first, last 10 kept) with status and pass counts. Use postdog_get_flow_run for per-step details.",
    schema: {
      type: "object",
      properties: {
        flowId: { type: "string", description: "Flow id." }
      },
      required: ["flowId"]
    }
  },
  {
    name: "postdog_get_flow_run",
    description: "Get one Postdog flow run with per-step status, duration, error, HTTP status, tests, error logs, body preview, and historyRunId (full request/response via postdog_get_history_run).",
    schema: {
      type: "object",
      properties: {
        runId: { type: "string", description: "Flow run id from postdog_run_flow or postdog_list_flow_runs." }
      },
      required: ["runId"]
    }
  },
  {
    name: "html_playground",
    description: "Create and open a storage-backed HTML/CSS/JS playground, or reopen one by playgroundId. Keep expanded false by default; set expanded true only when the user explicitly requests the source editors or wants to inspect detailed code. Write HTML, CSS, and JavaScript as readable multi-line source with normal indentation; never minify or collapse generated code into one line, because users inspect it in the editors. New projects expire after 24 hours by default and may specify expireAt. The result returns a stable playgroundId, expireAt, and a files array containing absolute VFS paths for index.html, style.css, and script.js. Pass any returned files path unchanged to vfs_read_file, vfs_edit_file, or vfs_write_file. Prefer vfs_edit_file for targeted changes and vfs_write_file only when replacing the complete file. Pass playgroundId without html/css/js to reopen an existing project. The preview runs in a sandboxed iframe without an origin, so origin-bound storage and APIs such as IndexedDB, cookies, Cache Storage, and Service Workers are unavailable. localStorage and sessionStorage do work through a built-in adapter with no size limit (no 5MB quota): localStorage is saved per playground and survives reloads, while sessionStorage lasts until the playground page is closed.",
    schema: {
      type: "object",
      properties: {
        playgroundId: { type: "string", description: "Existing project ID to reopen. Omit this when creating a new playground." },
        html: { type: "string", description: "Initial index.html body/source. Use readable multi-line markup with normal indentation, not minified single-line code. It may include inline <style> or <script> tags when appropriate." },
        css: { type: "string", description: "Initial style.css source. Format rules and declarations across readable indented lines; do not minify." },
        js: { type: "string", description: "Initial script.js source. Use readable multi-line JavaScript with normal indentation; do not minify." },
        expireAt: { type: "number", description: "Optional absolute expiration time in Unix milliseconds for a new project. Defaults to 24 hours after creation. Use -1 for no automatic expiration." },
        expanded: { type: "boolean", description: "Whether the HTML/CSS/JS editor inputs should be expanded initially. Defaults to false; use true only when the user explicitly asks to inspect or show the detailed source code." }
      },
      required: []
    }
  },
  {
    name: "vfs_list",
    description: "List browser VFS entries from / or a directory. recursive returns all descendant files as a flat list with absolute paths. Each entry includes type (file/directory), kind (text/directory/stash/playground/webide), and file stats. Recognized project entries also include projectId, projectRoot and an extension URL to reopen the project. Stashes include title and a reader URL.",
    schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute directory path. Defaults to /." },
        recursive: { type: "boolean", description: "List all descendant files. Defaults to false (immediate children)." }
      },
      required: []
    }
  },
  {
    name: "vfs_read_file",
    description: "Read a UTF-8 text file from the browser virtual filesystem. Optionally pass a 1-based inclusive startLine and endLine; when omitted, the complete file is returned. The result contains startLine, endLine, content, total lineCount, and revision. Pass that exact range, content, and revision to vfs_edit_file for a targeted replacement.",
    schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute VFS path to read, such as /playgrounds/pg_123/style.css or /notes/today.md." },
        startLine: { type: "number", description: "Optional 1-based first line. Omit to start at line 1." },
        endLine: { type: "number", description: "Optional 1-based inclusive last line. Omit to read through the end of the file." }
      },
      required: ["path"]
    }
  },
  {
    name: "vfs_write_file",
    description: "Create or completely replace a UTF-8 text file in the browser virtual filesystem. When writing source code, preserve readable multi-line formatting and normal indentation; never minify it into one line. This always writes the full file content; use vfs_edit_file for targeted line changes. Files are permanent by default. Set expireAt to a Unix millisecond timestamp for automatic VFS cleanup, or -1 for permanent storage. When omitted for an existing file, its current expiration is preserved. Use expectedRevision 0 to create only when absent, or the current revision to reject stale overwrites.",
    schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute VFS path to create or update." },
        content: { type: "string", description: "Complete replacement content for the file." },
        expireAt: { type: "number", description: "Optional Unix millisecond expiration timestamp, or -1 for permanent storage. Existing expiration is preserved when omitted." },
        expectedRevision: { type: "number", description: "Optional current file revision. Use 0 to require a new file. A mismatch fails with ESTALE." }
      },
      required: ["path", "content"]
    }
  },
  {
    name: "vfs_edit_file",
    description: "Atomically replace one continuous 1-based inclusive line range in a VFS text file. First call vfs_read_file, then pass its startLine, endLine, content as originalContent, and revision as expectedRevision. originalContent and newContent may contain multiple lines. When editing source code, keep newContent readable, multi-line, and normally indented; do not minify it. The edit fails without writing if either the revision or original content changed. Use vfs_write_file when replacing the complete file.",
    schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute VFS path returned by html_playground or otherwise known to exist." },
        startLine: { type: "number", description: "1-based first line of the range returned by vfs_read_file." },
        endLine: { type: "number", description: "1-based inclusive last line of the range returned by vfs_read_file." },
        originalContent: { type: "string", description: "Exact current content of the selected range, including newlines." },
        newContent: { type: "string", description: "Replacement content for the selected range. May contain any number of lines; an empty string deletes the range." },
        expectedRevision: { type: "number", description: "Revision returned by vfs_read_file. A mismatch fails with ESTALE." }
      },
      required: ["path", "startLine", "endLine", "originalContent", "newContent", "expectedRevision"]
    }
  },
  {
    name: "webide_project",
    description: "Create and open a multi-file WebIDE project, or reopen one by projectId. Requires the Linux sandbox to be enabled in settings (the call fails otherwise). Use template react for React JSX applications or vanilla for plain JavaScript applications. The project files live in VFS, and the WebIDE tab runs them on a real Vite 5 dev server inside the local Linux sandbox with hot reload. Dependencies and devDependencies in package.json are really installed with npm install (again whenever package.json changes), so version ranges, package CSS imports, libraries that need a bundler, the project's own vite.config, and public/ all work. The first start installs Node.js and Vite and needs the sandbox network, and can take minutes. The VFS stays the source of truth: opening the project (or its restart button) fully re-syncs it into /root/webide/<projectId> in the sandbox, so edit the VFS files, not the sandbox copy. Everything else is automatic: saved VFS edits are synced and hot-reloaded, package.json changes trigger npm install and a server restart, and the dev server is started and restarted by the tab. Do NOT use sandbox_exec, sandbox_job, sandbox_write_file or sandbox_read_file for a WebIDE project: do not run npm install, vite, or any server yourself, and do not write or read /root/webide files, because the next sync overwrites them and a second server would conflict. Add dependencies by editing package.json in VFS. To check whether the server is up, or to read Vite and npm errors, call webide_project with action \"status\" and the projectId: it returns the server status, message, and the log tail without opening anything; wait a moment after an edit before reading it. If index.html has no script tag for the entry, one is added automatically. The tab shows the server status and log, and a button that opens the live preview in a new browser tab; startup and npm errors appear in that log, so check the tab with a screenshot after edits. Its share button builds a single-file snapshot with vite build and creates a public link; in that snapshot the packages listed under dependencies are loaded from esm.sh through an import map (so exact versions are best, and the shared page needs internet), while the project's own code and package CSS are bundled. The result returns absolute VFS file paths; use vfs_read_file, vfs_edit_file, and vfs_write_file to modify or add readable multi-line project files. New projects expire after 24 hours by default.",
    schema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Existing WebIDE project ID to reopen (or to read the status of). Omit when creating a project." },
        action: { type: "string", enum: ["open", "status"], description: "open (default) creates or opens the project tab. status returns the dev server status and log tail of an already open project; it requires projectId." },
        template: { type: "string", enum: ["vanilla", "react"], description: "Initial project template. Defaults to vanilla." },
        name: { type: "string", description: "Optional project and preview title." },
        expireAt: { type: "number", description: "Optional Unix millisecond expiration timestamp. Defaults to 24 hours after creation; use -1 for permanent storage." }
      },
      required: []
    }
  },
  {
    name: "image_gen",
    description: "Generate an image through the configured OpenAI-compatible Images API generations endpoint. Use this when the user asks to create a new image. The tool returns an image result that the host stores as a local ref; after the tool result tells you the ref, show it with Markdown like ![image](|deRef:img_1|) instead of copying base64.",
    schema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Required image generation prompt." },
        image_model_id: { type: "string", description: "Optional configured Image model profile id, such as img_a3f09c. Use this to choose a specific configured image provider/model entry for this tool call. If omitted, the default Image model from settings is used." },
        size: { type: "string", description: "Optional output size, such as auto, 1024x1024, 1024x1536, or 1536x1024." },
        quality: { type: "string", enum: ["auto", "low", "medium", "high"], description: "Optional rendering quality. Defaults to the provider/model default." },
        background: { type: "string", enum: ["auto", "opaque", "transparent"], description: "Optional background mode when supported by the model." },
        output_format: { type: "string", enum: ["png", "jpeg", "webp"], description: "Optional output format. Defaults to png for local preview if the API returns base64 without a MIME type." },
        output_compression: { type: "number", description: "Optional compression level from 0 to 100 for jpeg/webp outputs when supported." },
        n: { type: "number", description: "Optional number of images to request. The UI previews the first returned image." }
      },
      required: ["prompt"]
    }
  },
  {
    name: "image_edit",
    description: "Edit one or more input images through the configured OpenAI-compatible Images API edits endpoint. Use this when the user asks to modify an attached/generated image. Prefer `images` as an ordered array: the first image is the image to edit, and later images are references. If you have an image ref such as img_1, pass exactly \"|deRef:img_1|\" and the host will replace it before execution. Optional `mask` applies only to the first image and should be a PNG mask ref/data URL. The tool returns an image result stored as a local ref; show it with Markdown like ![image](|deRef:img_2|) after the tool result tells you the ref.",
    schema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Required edit instruction." },
        images: {
          type: "array",
          items: { type: "string" },
          description: "Ordered input images. The first item is edited; later items are reference images. Use exact placeholders like |deRef:img_1| for cached images."
        },
        image: { type: "string", description: "Legacy first/source image. Use exact placeholders like |deRef:img_1| for cached images when not using `images`." },
        additional_images: {
          type: "array",
          items: { type: "string" },
          description: "Legacy additional reference images used with `image`. Use exact placeholders like |deRef:img_2| when available."
        },
        mask: { type: "string", description: "Optional mask image for the first input image only. Use exact placeholders like |deRef:img_3| when available. For OpenAI Images API masks, the first image and mask should have the same dimensions and the mask should include alpha." },
        image_model_id: { type: "string", description: "Optional configured Image model profile id, such as img_a3f09c. Use this to choose a specific configured image provider/model entry for this tool call. If omitted, the default Image model from settings is used." },
        size: { type: "string", description: "Optional output size, such as auto, 1024x1024, 1024x1536, or 1536x1024." },
        quality: { type: "string", enum: ["auto", "low", "medium", "high"], description: "Optional rendering quality. Defaults to the provider/model default." },
        background: { type: "string", enum: ["auto", "opaque", "transparent"], description: "Optional background mode when supported by the model." },
        output_format: { type: "string", enum: ["png", "jpeg", "webp"], description: "Optional output format. Defaults to png for local preview if the API returns base64 without a MIME type." },
        output_compression: { type: "number", description: "Optional compression level from 0 to 100 for jpeg/webp outputs when supported." },
        n: { type: "number", description: "Optional number of images to request. The UI previews the first returned image." }
      },
      required: ["prompt"]
    }
  },
  {
    name: "sleep",
    description: "Pause the agent for a fixed number of seconds. Use this when you must wait for a page transition, an external job, or a tool result that is not yet available, instead of polling repeatedly. Prefer sleep over tight retry loops. Range: 1 to 300 seconds (max 5 minutes per call). This tool has no built-in timeout.",
    schema: {
      type: "object",
      properties: {
        seconds: {
          type: "number",
          description: "How long to sleep, in seconds. Must be an integer between 1 and 300 (inclusive)."
        }
      },
      required: ["seconds"]
    }
  },
  CREATE_SUBAGENT_TOOL
];

export const BUILTIN_TOOL_COUNT = TOOLS.length;
export const BUILTIN_TOOL_NAMES = TOOLS.map(t => t.name);

export function getBuiltinToolGroup(toolName) {
  const name = String(toolName || "").trim();
  if (name.startsWith("tab_")) return "tabs";
  if (name.startsWith("dom_") || name === "eval_js") return "page";
  if (name.startsWith("group_")) return "groups";
  if (name.startsWith("window_")) return "windows";
  if (name.startsWith("history_")) return "history";
  if (name.startsWith("download")) return "downloads";
  if (name.startsWith("postdog_")) return "postdog";
  if (name.startsWith("sandbox_") || name === "skill_load") return "sandbox";
  if (IMAGE_TOOL_NAMES.has(name)) return "images";
  if (name.startsWith("memory_")) return "memory";
  if (name === "schedule_agent" || name === "list_scheduled" || name === "cancel_scheduled" || name === "clear_completed_scheduled" || name === "get_current_time" || name === "sleep") return "schedule";
  if (name === "html_playground" || name === "webide_project" || name.startsWith("vfs_") || name.includes("stash")) return "storage";
  if (name.includes("macro")) return "automation";
  return "automation";
}

export function buildMcpToolCallName(serverName, toolName) {
  return `mcp_${serverName}_${toolName}`;
}

export function isMcpToolCallName(toolName) {
  return typeof toolName === "string" && toolName.startsWith("mcp_") && !toolName.startsWith("mcp__");
}

function buildMcpToolNameVariants(toolName) {
  const normalizedName = String(toolName || "").trim();
  const variants = new Set();
  if (!normalizedName) return [];
  variants.add(normalizedName);
  const underscoreVariant = normalizedName.replace(/-/g, "_");
  if (underscoreVariant) {
    variants.add(underscoreVariant);
  }
  return [...variants];
}

export function getMcpToolCallAliases(tool = {}) {
  const aliases = new Set();
  const explicitToolCallName = String(tool?._toolCallName || "").trim();
  const serverName = String(tool?._serverName || "server").trim();
  const toolName = String(tool?.name || "").trim();

  if (explicitToolCallName) {
    aliases.add(explicitToolCallName);
    aliases.add(explicitToolCallName.replace(/-/g, "_"));
  }
  if (serverName && toolName) {
    for (const toolNameVariant of buildMcpToolNameVariants(toolName)) {
      aliases.add(buildMcpToolCallName(serverName, toolNameVariant));
    }
  }

  return [...aliases];
}

export function findMcpToolByCallName(mcpRegistry = [], requestedName) {
  const normalizedRequestedName = String(requestedName || "").trim();
  if (!normalizedRequestedName) return null;

  let rawNameMatch = null;
  let rawNameAmbiguous = false;

  for (const tool of mcpRegistry || []) {
    if (!tool) continue;

    if (String(tool.name || "").trim() === normalizedRequestedName) {
      if (rawNameMatch) {
        rawNameAmbiguous = true;
      } else {
        rawNameMatch = tool;
      }
    }

    if (getMcpToolCallAliases(tool).includes(normalizedRequestedName)) {
      return tool;
    }
  }

  if (!rawNameAmbiguous) {
    return rawNameMatch;
  }
  return null;
}

/**
 * Get tool definitions formatted for the specified API type.
 * Merges built-in tools with MCP tools.
 * @param {string} apiType - OpenAI Chat Completions, OpenAI Responses, or Anthropic API type.
 * @param {Array} [mcpTools] - MCP tools from connected servers [{name, description, inputSchema, _serverUrl, _serverHeaders, _toolCallName}]
 * @param {Object} [options]
 * @param {boolean} [options.includeBuiltins=true] - Whether to include built-in browser tools
 * @param {boolean} [options.supportsImageInput=false] - Whether the selected model accepts image inputs
 * @param {boolean} [options.enableBetaFeatures=true] - Whether to enable beta-only provider behavior.
 * @param {boolean} [options.imageToolsEnabled=false] - Whether configured Image API tools should be exposed.
 * @param {boolean} [options.postdogToolsEnabled=false] - Whether Postdog tools should be exposed.
 * @param {boolean} [options.useCodeMode=false] - Expose exec/wait instead of individual built-in tools.
 * @returns {Array} formatted tool definitions
 */
export function getTools(apiType, mcpTools = [], { includeBuiltins = true, supportsImageInput = false, enableBetaFeatures = true, imageToolsEnabled = false, postdogToolsEnabled = false, subagentTemplates = [], useToolSelection = false, useCodeMode = false, activeToolNames = [], excludeToolNames = [] } = {}) {
  void enableBetaFeatures;
  const activeNames = new Set(Array.isArray(activeToolNames) ? activeToolNames.map(name => String(name || "").trim()).filter(Boolean) : []);
  const excludedNames = new Set(Array.isArray(excludeToolNames) ? excludeToolNames.map(name => String(name || "").trim()).filter(Boolean) : []);
  // Convert MCP tools to our internal format
  const externalTools = (useCodeMode ? [] : mcpTools).filter(t => {
    const callName = t._toolCallName || buildMcpToolCallName(t._serverName || "server", t.name);
    if (excludedNames.has(callName)) return false;
    if (!useToolSelection || t?._lazyLoad !== true) return true;
    return activeNames.has(callName);
  }).map(t => ({
    name: t._toolCallName || buildMcpToolCallName(t._serverName || "server", t.name),
    description: `[MCP] ${t.description || t.name}`,
    schema: t.inputSchema || { type: "object", properties: {} }
  }));

  const builtInTools = includeBuiltins
    ? (useCodeMode ? CODE_MODE_TOOLS : TOOLS).filter(tool => {
      if (excludedNames.has(tool.name)) return false;
      if (!isBuiltinToolAvailable(tool, { supportsImageInput, imageToolsEnabled, postdogToolsEnabled })) return false;
      if (!useCodeMode && useToolSelection && !TOOL_SELECTION_CORE_NAMES.has(tool.name) && !activeNames.has(tool.name)) return false;
      return true;
    })
    : [];
  const templateTools = useCodeMode ? buildSubagentTemplateTools(subagentTemplates) : [];
  const allTools = [...builtInTools, ...externalTools, ...templateTools].map(tool => {
    if (tool.name === "exec" && useCodeMode) {
      return {
        ...tool,
        description: `${tool.description}\n\n${buildMcpRuntimePrompt(mcpTools)}`
      };
    }
    if (tool.name !== "tool_list_group" || !useToolSelection) return tool;
    const lazyServers = new Map();
    for (const item of mcpTools) {
      if (item?._lazyLoad !== true || !item?._serverName) continue;
      lazyServers.set(String(item._serverName), String(item._lazyDescription || "MCP tools"));
    }
    const groupEntries = [
      ...Object.entries(BUILTIN_TOOL_GROUPS),
      ...lazyServers.entries()
    ];
    const groupSummary = groupEntries.map(([name, summary]) => `${name}: ${summary}`).join("; ");
    return {
      ...tool,
      description: `${tool.description} Available groups: ${groupSummary}.`,
      schema: {
        ...tool.schema,
        properties: {
          ...tool.schema.properties,
          group: {
            ...tool.schema.properties.group,
            description: `Select one group. Available groups: ${groupSummary}.`
          }
        }
      }
    };
  });

  const normalizedApiType = normalizeApiType(apiType);

  if (normalizedApiType === API_TYPES.ANTHROPIC) {
    return allTools.map(t => ({
      name: t.name,
      description: t.description,
      input_schema: t.schema
    }));
  }
  if (normalizedApiType === API_TYPES.OPENAI_RESPONSES || normalizedApiType === API_TYPES.OPENAI_SUBSCRIPTION) {
    return allTools.map(t => ({
      type: "function",
      name: t.name,
      description: t.description,
      parameters: t.schema,
      strict: false
    }));
  }
  return allTools.map(t => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.schema
    }
  }));
}

export function getCodeRuntimeToolDefinitions(options = {}) {
  return TOOLS
    .filter(tool => !CODE_RUNTIME_EXCLUDED_TOOL_NAMES.has(tool.name))
    .filter(tool => !(options.excludeToolNames || []).includes(tool.name))
    .filter(tool => {
      const domains = Array.isArray(options.allowedBuiltinDomains) ? options.allowedBuiltinDomains : [];
      return options.restrictBuiltinDomains !== true || domains.includes(getBuiltinToolGroup(tool.name));
    })
    .filter(tool => isBuiltinToolAvailable(tool, options));
}

function isBuiltinToolAvailable(tool, { supportsImageInput, imageToolsEnabled, postdogToolsEnabled }) {
  if (!supportsImageInput && tool.name === "tab_screenshot") return false;
  if (imageToolsEnabled !== true && isImageToolName(tool.name)) return false;
  if (postdogToolsEnabled !== true && isPostdogToolName(tool.name)) return false;
  return true;
}


export function listToolGroup(group, mcpTools = [], options = {}) {
  const normalizedGroup = String(group || "").trim();
  if (!normalizedGroup) return [];
  const builtinTools = Object.prototype.hasOwnProperty.call(BUILTIN_TOOL_GROUPS, normalizedGroup)
    ? TOOLS.filter(tool => !TOOL_SELECTION_CORE_NAMES.has(tool.name))
      .filter(tool => getBuiltinToolGroup(tool.name) === normalizedGroup)
      .filter(tool => isBuiltinToolAvailable(tool, options))
    : [];
  const lazyMcpTools = mcpTools.filter(tool => tool?._lazyLoad === true && tool?._serverName === normalizedGroup);
  return [...builtinTools, ...lazyMcpTools].map(tool => ({
    name: tool._toolCallName || tool.name,
    summary: String(tool.description || tool.name || "").replace(/\s+/g, " ").trim()
  }));
}

export function normalizeActiveToolNames(names, mcpTools = [], options = {}) {
  const availableBuiltinNames = new Set(TOOLS
    .filter(tool => isBuiltinToolAvailable(tool, options))
    .map(tool => tool.name));
  const availableMcpNames = new Set(mcpTools.map(tool => tool?._toolCallName || buildMcpToolCallName(tool?._serverName || "server", tool?.name)));
  return [...new Set((Array.isArray(names) ? names : [])
    .map(name => String(name || "").trim())
    .filter(name => availableBuiltinNames.has(name) || availableMcpNames.has(name)))];
}
