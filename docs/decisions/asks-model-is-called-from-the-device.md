# Ask's model is called from the device

- **Ask (the AI plan, https://app.ensydo.com/t/RDDu4kBq) sends its requests straight from the
  device to the model the person set up** (`apps/web/src/lib/ai/`): a home computer's Ollama or LM
  Studio, or a cloud API with their own key (Anthropic, OpenAI, Mistral; "Other", any
  OpenAI-compatible server, only in the apps). No Ensydo server runs a model or relays a request.
  **Why:** the server must never see content; a relay would see every question and task.
- **The key and what was sent stay on the device**, sealed with its storage key in a database of
  their own (`<account db>-ai`), deleted at logout; "What was sent" keeps each request 30 days.
  Not synced. **Why:** decided with the plan (per-device setup, Ask history not synced); a key
  that syncs would reach devices where it was never typed.
- **The first request to a place asks first**, naming the provider and the shared lists whose
  tasks go too, and asks again when a shared list it didn't name would go. A home computer gets
  the lighter text. **Why:** shared lists hold other people's tasks.
- **The web app's Content-Security-Policy names the hosts** (`AI_ORIGINS` in
  `apps/server/src/static.ts`): the three clouds and Ollama / LM Studio on this computer, for
  everyone, the flag on or off. **Why:** a static policy can't follow a flag; script-src remains
  the guard against injected scripts.
- **Answers are structured output** (a JSON schema both APIs take in strict mode), tasks sent as
  short refs (`t1`, `l1`). **Why:** fewer tokens, and a ref the model makes up matches nothing.
- **No SDK:** the Anthropic adapter is plain `fetch` to the Messages API, as the OpenAI-compatible
  one is. **Why:** no new dependency in the web bundle for one request shape.
