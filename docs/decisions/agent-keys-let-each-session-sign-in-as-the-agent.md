# Agent keys let each session sign in as the agent

A pairing code works once, for 10 minutes. That suits a person connecting their assistant on one
machine, but not cloud sessions, which start fresh each time: they shared one paired login, packed
into an environment variable, and several sessions restoring the same login signed each other out.
So an agent's owner can also make an **agent key**: made once, it lets every new machine get a
login of its own.

- **An agent key is an account API key whose user is the agent** (an `api_keys` row with
  `user_id` = the agent's ID), shown once as `ensydo_agent_<43 base64url>`. Its machine logs in with
  the existing `POST /api/auth/key { auth }` and gets a session of its own (`sessions.api_key_id`).
  **Why:** API keys already are reusable logins that the server can't open, with revocation, last
  used and the limits; a second table and login route would be the same thing again.
- **The owner's client makes it**, as it makes a pairing code: `crypto_kdf` splits the key into an
  `auth` part (the server keeps its SHA-256) and a `key` part that seals the same payload a pairing
  carries (the agent's master key, its name, its owner's ID, email and public keys), bound to the
  agent and the key's ID. The key's name is sealed with a key from the agent's master key, so the
  owner and the agent can read it and the server can't. The sealing lives in the kernel.
  **Why:** the agent's machine needs the owner's keys from somewhere the server can't forge, to pin
  its owner as a verified contact, exactly as after a pairing.
- **Only the owner manages them:** `GET/POST /api/agents/:id/keys` and
  `DELETE /api/agents/:id/keys/:key`, for a person signed in themselves (not an agent or an API
  key's session); making one needs a recent sign-in and emails the owner ("an API key was added"),
  like making an account key. Anyone else gets a 404. At most 10 keys per agent.
  **Why:** a key is a way in to the agent's lists; it's as sensitive as the owner's own API key.
- **Revoking:** deleting a key ends every session made with it. The agent's "Sign out everywhere",
  removing the agent and a password reset's revoking every way in also revoke its keys. As with a
  pairing, what a machine already downloaded stays readable to it: the agent's master key doesn't
  rotate.
  Signing out one machine ends that session only: a machine with the key can log in again, so to
  keep it out, revoke its key.
  **Why:** a leaked key mustn't outlive the owner's "sign it out" or a reset after a compromise.
- **A key's session is the agent, not a script:** it keeps what its owner allowed the agent
  (an admin's agent drafting feedback replies), where a person's own API key gets no feedback
  inbox. It still can't manage keys or agents (`requireHuman` refuses both agents and keys).
  **Why:** the key only changes how the agent signs in, not what it may do.
- **The prefix is `ensydo_agent_`, not `ensydo_key_`**, so the key says what it opens (one
  agent's lists, not the person's) and a client knows which kind to expect.
