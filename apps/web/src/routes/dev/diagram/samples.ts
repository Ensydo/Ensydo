/** The diagram lab's descriptions (Wg6OcCgl): a small one, a wide one, a sequence, broken, hostile. */
export const SAMPLES = [
  {
    label: 'Small',
    title: 'Decide on the venue',
    before: 'How we pick, so nobody has to ask again:',
    after: 'Ask Sam for the budget before Friday.',
    source: `flowchart TD
  A[Shortlist venues] --> B{Under budget?}
  B -- yes --> C[Visit]
  B -- no --> D[Drop it]
  C --> E[Book]`,
  },
  {
    label: 'Wide',
    title: 'Release checklist',
    before: 'Every release goes through these, left to right:',
    after: 'Steps 4 and 5 can run side by side.',
    source: `flowchart LR
  A[Freeze main] --> B[Full e2e run] --> C{Green?}
  C -- no --> D[Fix the red gate] --> B
  C -- yes --> E[Tag version] --> F[Build image] --> G[Android + CLI] --> H[Bump the deploy] --> I[Check prod health]`,
  },
  {
    label: 'Sequence',
    title: 'Sync after a long offline trip',
    before: 'What happens when the phone comes back online:',
    after: 'The server never sees the task text, only ciphertext.',
    source: `sequenceDiagram
  participant P as Phone
  participant S as Server
  P->>S: push local changes (since seq 812)
  S-->>P: accepted, new seq 840
  P->>S: pull since 812
  S-->>P: 28 records
  Note over P: merge, keep local edits`,
  },
  {
    label: 'Broken',
    title: 'Half-written diagram',
    before: 'Someone is still typing this one:',
    after: 'It shows as code until it parses.',
    source: `flowchart TD
  A[Start] --> B{
  B --`,
  },
  {
    label: 'Hostile',
    title: 'From another member',
    before: 'This one tries every way out it can:',
    after: 'Nothing above ran, loaded or restyled the app.',
    source: `---
config:
  securityLevel: loose
  htmlLabels: true
  themeCSS: "body { display: none }"
---
%%{init: {"securityLevel": "loose", "flowchart": {"htmlLabels": true}}}%%
flowchart TD
  A["<img src=x onerror=alert(1)>Image"] --> B["<script>alert(2)</script>Script"]
  B --> C[Link]
  click C "javascript:alert(3)"
  click B call alert(4)
  classDef evil fill:#e5484d,stroke:#e5484d,color:#fff
  class A evil`,
  },
];
