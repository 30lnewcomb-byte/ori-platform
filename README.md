# Ori Platform

The user-facing Ori application: a chat workspace for conversations, saved chat history, account onboarding, and appearance preferences. It connects to Ori Intelligence through a server-side API.

## Product rules

- **Account scope:** Conversation and appearance preferences are read and written for the authenticated user.
- **Accurate status:** Distinguish implemented features, setup requirements, disconnected services, and planned work.
- **Clear interface:** Use the Ori font family, readable contrast, keyboard access, and responsive layouts.
- **Project boundaries:** Keep chat, intelligence runtime, and developer administration in their separate applications and services.
- **Server-side credentials:** Runtime credentials stay on the server and never enter browser code.
- **Cost control:** Reuse existing infrastructure; do not introduce paid dependencies without approval.

## Current architecture

```text
apps/
  web/                 # Ori web application
  web/app/api/         # authenticated chat, conversation, preference, and integration routes

services/
  intelligence/        # legacy compatibility snapshot; not the production source of truth
  intelligence/tensorflow_core/
                         # legacy TensorFlow/Keras copy; see ori-intelligence repository

packages/
  typography/          # Ori type family and font tooling

tools/
  fonts/               # font generation tools

docs/
  design/              # design decisions and standards
```

`ori-platform` is the main product repository. **OriOS Lite is intentionally separate** and is not a dependency of this repository.

## Product boundaries

The **Ori Developer Platform** now lives in its own repository and Vercel project. This repository contains the user-facing Ori workspace: Chat, conversation history, account onboarding, appearance settings, intelligence access, and server-side runtime integrations.

Developer projects, API credentials, model/tool administration, activity, and developer documentation belong to the separate Developer Platform product.

## UI direction

The workspace navigation provides access to new chats, recent conversations, and Settings. The public landing page is shown to signed-out visitors; signed-in users are redirected to Chat. Developer project records, API credentials, model administration, and developer documentation belong to the separate Ori Developer Platform.

## Typography

The web app ships the Ori type family in `apps/web/public/fonts/` and loads all three font files. Global styles use the families for body text, display headings, and technical text:

- **Ori Display** — branding and major headings
- **Ori Text** — UI, chat, and documentation
- **Ori Mono** — code, logs, and technical data

## Intelligence

The production intelligence boundary is the standalone **[ori-intelligence repository](https://github.com/30lnewcomb-byte/ori-intelligence)**, deployed independently on Render. The Vercel app calls that service over an authenticated server-to-server API; the browser never receives the runtime credential.

The older `services/intelligence/` tree in this repository is a legacy compatibility snapshot. It is not the source of truth for the production runtime and should not be used for routine model or runtime changes. Make intelligence-runtime changes in `ori-intelligence` so its Render deployment remains independent from Ori Platform's web deployments.

The runtime exposes these endpoints:

- `GET /health` — basic process health
- `GET /v1/status` — authenticated model-readiness status
- `GET /v1/models` — authenticated model registry
- `POST /v1/predict` — authenticated Ori Core intent classification
- `POST /v1/chat` — authenticated Ori Small language generation
- `POST /v1/title` — authenticated conversation-title generation

The current runtime uses two existing trained TensorFlow model artifacts: **Ori Core** for intent classification and **Ori Small** for language generation. These are loaded from saved checkpoints; normal service startup does not train models. Incremental fine-tuning is a separate, explicitly configured operation, and full from-scratch rebuilding is blocked unless two separate authorization switches are enabled.

The coding and 3D specialist worker interfaces exist in the runtime, but the latest observed production startup reported `workers=none`. They must not be described as loaded or available until their trained artifacts are present and readiness confirms them.

## Configuration

Use `.env.example` as the reference for server-side configuration. Real credentials must never be committed. `ORI_INTELLIGENCE_API_KEY` is for the Vercel-to-runtime connection and must remain server-side. `ORI_INTELLIGENCE_URL` identifies the standalone Render service.

## Status

The current workspace includes Chat, saved conversation history, automatic conversation titles, account onboarding, and appearance settings. Users can select System, Light, or Dark appearance and choose an accent color. Chat history is stored in the account database, with a browser cache for continuity.

The standalone TensorFlow runtime boundary and the existing Core and Small model checkpoints are in place. The VM integration remains a separate capability with its own runtime and permission boundaries. Developer projects, API credentials, model/tool administration, and developer documentation are maintained in the separate Developer Platform repository.

## Ori VM connection

The platform owns a server-side wrapper for the Render-hosted Ori VM at `apps/web/lib/ori-vm.ts`. The browser never receives the VM credential.

**Service dependencies:** Ori Platform uses separately hosted services for intelligence and VM capabilities. A Vercel deployment confirms the web application build; it does not confirm that those runtime services are available. The public Ori-AI status page provides point-in-time service checks.

The wrapper supports:
- authenticated VM status, execution, and workspace operations
- an unauthenticated wake request at the VM's `/v1/wake` endpoint
- a committed-intent prewarm gate via `prewarmOriVmForIntent()`

Prewarm must not be driven by raw model thoughts, keywords, or speculative tool candidates. Ori should only mark an `OriVmIntent` as committed after orchestration has selected the VM as the concrete execution mechanism. This lets Render startup overlap with the remainder of planning without waking the service for every speculative thought.

## Private chat file uploads

Ori Platform's chat composer supports up to three files per message, with a 3.5 MB limit per file. Files are stored in a private Vercel Blob store; the application records ownership metadata in Neon and checks the signed-in Clerk user before serving a download. Uploaded text/code and text-based CAD formats contribute up to 2,400 characters of extracted context per file. Binary documents and binary 3D formats can be stored and downloaded, but are not parsed into model context yet.

Before uploads can work in a deployment, connect a **private** Vercel Blob store to the Ori Platform project so Vercel supplies `BLOB_STORE_ID` and `VERCEL_OIDC_TOKEN` (preferred), or add `BLOB_READ_WRITE_TOKEN` as a static-token alternative. The upload API returns a clear setup error while the store is not connected.
