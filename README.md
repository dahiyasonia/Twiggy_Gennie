# Twiggy Genie — AI Food Ordering over MCP

Twiggy Genie is a full-stack AI food-ordering platform built on the **Model Context Protocol (MCP)**. It includes:
1. **Twiggy Commerce API** (`src/server/commerce.ts`, `src/server/routes.ts`): Seeded with 120 restaurants and 3,000 dishes across 6 Indian cities (`dataset/twiggy_genie_v1/`), with per-user auth/profiles, distance-based ETA calculation, closed-restaurant enforcement, and a live order lifecycle simulator (`PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED`).
2. **Twiggy Streamable HTTP MCP Server** (`src/server/mcp.ts`): Remote MCP endpoint at `/mcp` using `@modelcontextprotocol/sdk` (`StreamableHTTPServerTransport`), authenticated per user via Bearer token, exposing 8 typed tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`).
3. **Genie AI Web App & Agent** (`src/server/agent.ts`, `src/client/src/App.tsx`): Streaming chat UI with visible MCP tool-call traces, live cart panel, live SSE order status tracker, preference memory, Hinglish support, and browser voice ordering.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for design details, confirmation-ID rationale, and guardrail architecture.

---

## Quick Start

### Prerequisites
- Node.js 22+ (tested on Node v24.11.1, uses built-in `node:sqlite`)
- `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) set in your environment

### Install, Build & Run
```bash
npm install
npm run build
npm start
```
The server starts on `http://localhost:3000`:
- Web App: `http://localhost:3000/`
- MCP Endpoint (Streamable HTTP): `http://localhost:3000/mcp`
- Eval Token Endpoint: `http://localhost:3000/api/eval/token`

For frontend hot-reload during development:
```bash
npm run dev        # Terminal 1: API + MCP server on :3000
npm run dev:client # Terminal 2: Vite dev server on :5173
```

---

## Getting a Test Token (`POST /api/eval/token`)

Create an isolated user with a specific dietary profile, allergens, city, and budget, and receive a Bearer token usable for both `/api/*` and `/mcp`:

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Response:
```json
{
  "token": "<bearer-jwt>",
  "user": {
    "id": "eval-...",
    "city": "Bengaluru",
    "diet": "veg",
    "allergens": ["peanut"],
    "budget": 500
  }
}
```

### Connecting an External MCP Client (Claude Desktop / Cursor / MCP Inspector)
Point your MCP client to the Streamable HTTP endpoint:
- **URL**: `http://localhost:3000/mcp`
- **Header**: `Authorization: Bearer <token>`

---

## Guardrails (Enforced in Code)
- **Allergen Guardrail**: `add_to_cart`, `preview_order`, and `place_order` reject any dish containing an allergen in the user's profile (`ALLERGEN_VIOLATION`).
- **Diet Guardrail**: Enforces `veg`, `jain` (`veg` + `jain_friendly`), `eggetarian` (`veg` | `egg`), and `nonveg` (`DIET_VIOLATION`).
- **Closed Restaurant Guardrail**: Blocks ordering from restaurants with `is_open: false` (`RESTAURANT_CLOSED`).
- **Confirmation Gate**: `place_order` requires a valid, unexpired, single-use `confirmation_id` from `preview_order`.
- **High-Value Gate (> ₹2,000)**: Orders above ₹2,000 require explicit `high_value_confirmed: true` after re-confirming with the user.
- **Prompt Injection Defense**: Restaurant descriptions are sanitized and treated as untrusted data; delivery addresses always come from the authenticated user profile.

---

## Tests & Evaluations

### Unit & Integration Tests
```bash
npm test
```
Covers auth & `POST /api/eval/token`, commerce filters & ETA, closed restaurants, prompt-injection sanitization, code-level guardrails, and end-to-end Streamable HTTP MCP calls + per-user isolation.

### M6 End-to-End Evals
```bash
npm run eval
```
Runs 25 intents from `dataset/twiggy_genie_v1/intents.json` end-to-end through `POST /api/eval/token` -> Genie Agent -> `/mcp` (`gemini-3.5-flash-lite`), writing full results to `evals/results.json`:

| Metric | Result |
| --- | --- |
| Intents Evaluated | 25 |
| Task Success | **25 / 25 (100%)** |
| Constraint Violations | **0** |
| Avg Tool Calls / Intent | **3.96** |
| Avg Latency (incl. free-tier 429 backoff) | **17,295 ms** |
| Total Tokens | **395,948 input / 4,268 output** |
| Estimated Cost | **~$0.062** |
