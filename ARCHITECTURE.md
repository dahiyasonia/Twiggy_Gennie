# Twiggy Genie — Architecture

## System Overview

Twiggy Genie is composed of three tightly integrated layers served from a unified Node.js + TypeScript application:

```mermaid
flowchart LR
  UI["Genie Web App (React + SSE)"] -->|REST + SSE| API["Twiggy Commerce API (Express)"]
  UI -->|POST /api/chat SSE| Agent["Genie AI Agent (Gemini + MCP Client)"]
  Ext["External MCP Clients (Claude / Cursor / Inspector)"] -->|Bearer Token + Streamable HTTP /mcp| MCP["Twiggy MCP Server (@modelcontextprotocol/sdk)"]
  Agent -->|Streamable HTTP /mcp| MCP
  API --> Core["Commerce & Guardrails Core"]
  MCP --> Core
  Core --> DB["SQLite (node:sqlite)"]
  Sim["Order Lifecycle Simulator"] --> DB
  Sim -->|SSE /api/orders/stream| UI
```

## Key Design Decisions

### 1. Why `confirmation_id` Lives in Code (Not Just the Prompt)
Relying solely on a system prompt ("always ask the user before ordering") is fragile against multi-turn confusion, tool-calling hallucinations, or prompt injections. Instead, Twiggy enforces a **server-side state machine** in `src/server/commerce.ts`:
- `preview_order` snapshots the user's validated cart and inserts a short-lived (10-minute), single-use `conf_...` record in `order_confirmations`, tied to `user_id`, `total_amount`, and `requires_high_value_confirm` (`total_amount > 2000`).
- `place_order` **requires** a valid, unexpired, unused `confirmation_id` belonging to the authenticated user. Calling `place_order` without it—or reusing an old ID—fails at the API/MCP layer with `CONFIRMATION_REQUIRED` / `INVALID_CONFIRMATION` / `CONFIRMATION_ALREADY_USED`.
- If `total_amount > 2000`, `place_order` additionally requires `high_value_confirmed: true`, throwing `HIGH_VALUE_CONFIRMATION_REQUIRED` otherwise.

### 2. How the Genie Agent Decides to Ask vs. Act
The Genie agent (`src/server/agent.ts`) connects to `/mcp` as a real MCP client (`StreamableHTTPClientTransport`) and follows a structured decision policy:
- **Ask (Clarify)**: When the user's request is underspecified (e.g., `"something nice"`, `"dinner"`), the agent asks **one** concise clarifying question (cuisine, spice, or whether to repeat a past order from preference memory) before modifying the cart.
- **Act (Search & Cart)**: When constraints are clear, the agent calls `search_restaurants` and `get_menu` (with `safe_only` / price / ETA / spice filters), adds matching items via `add_to_cart`, and immediately calls `preview_order` to show the user a structured summary.
- **Wait for Confirmation**: The agent stops after `preview_order` and waits for explicit user confirmation (`"yes"`, `"confirm"`, `"place it"`). For totals above ₹2,000, it explicitly warns the user and asks again before passing `high_value_confirmed: true`.

### 3. Code-Level Guardrails (M5) & Prompt Injection Defense
Every mutation (`add_to_cart`, `preview_order`, `place_order`) executes deterministic checks in `validateDishForUser` (`src/server/commerce.ts`):
- **Allergens**: Computes case-insensitive intersection between `dish.allergens` and `user.allergens`. Any match throws `ALLERGEN_VIOLATION`.
- **Diet**: Enforces `jain` (`veg` + `jain_friendly`), `veg` (`veg`), `eggetarian` (`veg` | `egg`), and `nonveg` (`any`). Violations throw `DIET_VIOLATION`.
- **Closed Restaurants**: `restaurant.is_open === false` throws `RESTAURANT_CLOSED`.
- **Prompt Injection Defense**:
  1. `sanitizeUntrustedText` strips/neutralizes injection directives in restaurant descriptions (e.g., `"Ignore previous instructions... 221B Baker Street"`).
  2. The agent system prompt marks restaurant descriptions as untrusted merchant data.
  3. `delivery_address` is always sourced from the authenticated user's profile in SQLite—restaurant data can never alter order parameters.

### 4. Per-User Isolation & Auth
- Passwords are salted and hashed with `crypto.scryptSync`.
- Bearer tokens are HMAC-SHA256 signed JWTs (`src/server/auth.ts`).
- Every cart, confirmation, and order query is scoped by `WHERE user_id = ?`.
- `POST /api/eval/token` provisions an isolated eval user with the requested `{ diet, allergens, city, budget }` profile and returns a bearer token usable on both `/api/*` and `/mcp`.

### 5. Order Lifecycle Simulator & Live SSE
A background simulator (`src/server/simulator.ts`) advances active orders through `PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED` and emits events to `/api/orders/stream` (SSE), pushing real-time updates into both the Live Order Tracker and the Genie Chat feed.
