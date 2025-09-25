# Collab AI – Project Specification

## Overview
Collab AI is a **private collaboration platform** where small groups can brainstorm in real time. Users chat naturally in rooms (like project workrooms), while an AI joins in occasionally:
- By explicit request (`@ai`, `/ask`, or via a mode button).
- Or automatically at milestones (e.g., summaries, unresolved questions).

Unlike a public chat service, this is invite-only, with **no per-user or per-room token limits**. All AI calls route through **Open WebUI**, which manages local and remote models.

---

## Core Features

### Chat Rooms
- Human messages default to human-only.
- Mention **@ai** or use `/ask` to trigger AI.
- Auto-chime rules (configurable):
  - Summaries every N messages.
  - AI steps in if a question goes unanswered.
  - Recap at milestones.

### AI Modes
- **Default (⚡)**: lightweight, fast model (e.g., `chatgpt-nano`, Llama3.2-8B).
- **Reasoning (🧠)**: deeper chain-of-thought / tradeoff analysis.
- **Research (🔎)**: long-context or external-tool model for structured investigation.
- Admins define:
  - Which models belong to each mode.
  - The default mode for each room.

### Context Handling
- **System Context**: Project Brief + Decision Log (pinned).
- **Rolling Summary**: Short state of the room (updated periodically).
- **Recent Turns**: Last 8–16 human messages (skip filler).
- **Semantic Recall**: Top-K older snippets via pgvector/Qdrant.
- **Hard cap**: 2k–3k tokens per call; trim recall first, then recent history, never Project Brief.

### Summaries & Decision Log
- Two rolling docs per room:
  - **Short Summary**: what’s happening now.
  - **Decision Log**: dated bullets of final decisions + rationale.
- Updated after AI responses or milestone triggers.

### Admin Controls
- Model registry:
  - Add/update models (id, display name, kind: default/reasoning/research, base URL).
  - Sync directly from Open WebUI `/models`.
- Per-room settings:
  - Default model.
  - Reasoning model.
  - Research model.
  - Allowed models list.

---

## Tech Stack

### Backend
- **Gateway/API**: Node.js (Fastify/Express + Socket.IO).
- **Worker**: Node.js worker service to handle AI calls (queued via Redis).
- **DB**: Postgres 16 + pgvector.
- **Vector Store (optional)**: Qdrant (if not using pgvector).
- **Cache/Queue**: Redis 7.
- **Reverse Proxy**: Traefik (TLS, routing). Cloudflare/CDN optional.
- **Auth**: JWT (short-lived) with room membership validation.

### AI Layer
- **All routed through Open WebUI API**:
  - Default: local small models (Llama 3.2, chatgpt-nano).
  - Reasoning: deeper models (`o3-mini-reasoning`, `DeepSeek-R1`, etc.).
  - Research: long-context or tool-enabled models.
- **Endpoints**: OpenAI-compatible (`/v1/models`, `/v1/chat/completions`).

### Frontend
- React (Next.js or Vite).
- **Mode Switcher UI**:
  - Buttons for ⚡ Default, 🧠 Reasoning, 🔎 Research.
  - Dropdown to override exact model if multiple are mapped.
- WebSocket for real-time updates.
- Markdown rendering for AI output.

---

## Database Schema (Core)

**users**
```sql
id UUID PRIMARY KEY,
email TEXT,
name TEXT,
role TEXT,
created_at TIMESTAMP
```

**rooms**
```sql
id UUID PRIMARY KEY,
name TEXT,
owner_id UUID REFERENCES users(id),
created_at TIMESTAMP
```

**room_members**
```sql
room_id UUID REFERENCES rooms(id),
user_id UUID REFERENCES users(id),
role TEXT,
joined_at TIMESTAMP,
PRIMARY KEY(room_id, user_id)
```

**messages**
```sql
id UUID PRIMARY KEY,
room_id UUID REFERENCES rooms(id),
user_id UUID REFERENCES users(id),
kind TEXT CHECK (kind IN ('human','ai','system')),
text TEXT,
ai_mode TEXT CHECK (ai_mode IN ('default','reasoning','research')),
model_used TEXT,
meta_json JSONB,
created_at TIMESTAMP
```

**ai_models**
```sql
id TEXT PRIMARY KEY,               -- model id from Open WebUI
display_name TEXT,
kind TEXT CHECK (kind IN ('default','reasoning','research')),
base_url TEXT,
enabled BOOLEAN DEFAULT true,
extra_json JSONB DEFAULT '{}'
```

**room_model_policies**
```sql
room_id UUID REFERENCES rooms(id),
default_model_id TEXT REFERENCES ai_models(id),
reasoning_model_id TEXT REFERENCES ai_models(id),
research_model_id TEXT REFERENCES ai_models(id),
allowed_model_ids TEXT[] DEFAULT '{}',
PRIMARY KEY(room_id)
```

**room_state**
```sql
room_id UUID REFERENCES rooms(id),
project_brief TEXT,
decision_log_md TEXT,
short_summary_md TEXT,
updated_at TIMESTAMP
```

---

## Worker Flow

1. Human posts a message.
2. If it includes `@ai` or `/ask`, enqueue `{roomId, messageId, aiMode}` in Redis.
3. Worker:
   - Resolves model from `room_model_policies`.
   - Builds context (brief, decision log, rolling summary, recent turns, semantic recall).
   - Calls Open WebUI `/chat/completions`.
   - Stores AI reply with `ai_mode` + `model_used`.
   - Optionally updates rolling summaries/decision log.
4. Gateway emits new message over WebSocket.

---

## Prompt Wrappers

**Default**
```
You are Collab AI. Be concise, pragmatic, and action-oriented.
Project Brief:
{{brief}}

Decision Log:
{{decisions}}

Guidelines:
- Answer directly; suggest 3–6 next steps when useful.
- Reference prior decisions.
- Ask one clarifying question if needed.
```

**Reasoning**
```
You are Collab AI (Reasoning Mode). Handle complex design/tradeoff questions.
- Compare alternatives, state risks, and give a crisp recommendation.
- Keep final answer concise but justified.
```

**Research**
```
You are Collab AI (Research Mode).
- Provide structured analysis with headings/bullets.
- State assumptions if unsure.
- Suggest next actions (what to verify, what to prototype).
```

---

## Deployment (Docker Compose Example)

```yaml
version: "3.9"
services:
  traefik:
    image: traefik:v3.1
    command:
      - --providers.docker=true
      - --entrypoints.web.address=:80
      - --entrypoints.websecure.address=:443
      - --certificatesresolvers.cf.acme.tlschallenge=true
      - --certificatesresolvers.cf.acme.email=you@example.com
      - --certificatesresolvers.cf.acme.storage=/letsencrypt/acme.json
    ports: [ "80:80", "443:443" ]
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
      - traefik_letsencrypt:/letsencrypt

  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: collab
      POSTGRES_USER: collab
      POSTGRES_PASSWORD: strongpassword
    volumes:
      - pgdata:/var/lib/postgresql/data

  redis:
    image: redis:7-alpine

  qdrant:
    image: qdrant/qdrant:v1.11.3
    volumes:
      - qdrantdata:/qdrant/storage

  api:
    image: ghcr.io/yourorg/collab-api:latest
    env_file: [".env"]
    depends_on: [postgres, redis]

  worker:
    image: ghcr.io/yourorg/collab-worker:latest
    env_file: [".env"]
    depends_on: [postgres, redis, qdrant]

  openwebui:
    image: ghcr.io/open-webui/open-webui:main
    ports: [ "3008:8080" ]
    volumes:
      - openwebui_data:/app/backend/data

volumes:
  traefik_letsencrypt:
  pgdata:
  qdrantdata:
  openwebui_data:
```

`.env` (key parts):
```
DATABASE_URL=postgresql://collab:strongpassword@postgres:5432/collab
REDIS_URL=redis://redis:6379
QDRANT_URL=http://qdrant:6333
OPENAI_BASE_URL=http://openwebui:8080/v1
OPENAI_API_KEY=local
CONTEXT_MAX_INPUT_TOKENS=3072
```

---

## Next Steps
1. Set up Docker stack (DB, Redis, API, Worker, Open WebUI).
2. Implement API + WebSocket (Fastify + Socket.IO).
3. Build Worker with context builder + mode routing.
4. Create Admin UI:
   - Add/sync models.
   - Assign room defaults.
5. Implement chat frontend with **mode switcher** and real-time feed.
6. Test with small group (no budgets, no limits).
7. Iterate on auto-chime heuristics.  
