# Domain rules of Mado

What the service does and must keep doing. The ADRs of `kumi-blocks/architecture` say why. Update this file in the
same commit that changes the behavior.

- `contracts/*.v1.yaml` are copies of the products' OpenAPI documents. Refresh them with `make contracts` (reads `PRODUCTS_DIR`, default `..`). Do not hand-edit them. The proxy forwards only the operations they declare for the kind of caller of the session (ADR 42), and a contract whose scopes do not say who calls them stops the startup.
- Mado keeps sessions only. No business data, no ledger cache, no screen preferences (those stay in `localStorage`).
- The browser never holds a token. Tokens, refresh tokens and DPoP keys stay in the BFF, encrypted with `kumi-keys`.
- No impersonation, and no path for a Kumi operator to customer data. The area comes from the session's `tid`.
- Mado changes no other service. A missing product feature is fixed in that product's `/v1`, not worked around in the BFF.
- A scope is offered only to who may hold it: a profile or a person never sees one that takes only apps, and the apps' screen shows it to anyone who edits apps. Kagi decides who may give it (ADR 42).
- The draft of a Mamori policy is saved over the `revision` the person started from, also after a step-up. When someone else changed it, what was typed stays on the screen and is never sent over the newer draft. Publishing takes the saved draft, never what is only typed (ADR 43).
- A draft is always saved whole, with its time to answer a review: Mamori puts 24 hours where the request leaves it out (ADR 43).
- Mamori keeps no scale of an asset. An amount shows the decimals of its ISO currency, and any other asset reads and is typed in the minor unit, which the screen says.
- Asking Mamori for a decision, confirming it and releasing it is for apps alone, so no screen offers it. A decision shows what the policy said apart from what the app was told, which differ in `advisory` (ADR 43).
- A transaction reported without a decision shows why nobody asked and when it happened, never what an app was told: nobody was told anything (ADR 43).
- A person answers a decision in review on its page, under the findings and what was asked, always with a reason. The answer carries the `attempt` the person read, also after a step-up. When the app asked again, the reason stays on the screen and nothing is sent until the person says they checked the new attempt (ADR 43).
- After any answer Mamori refuses, the decision and the queue are read again. A review whose limit denies stays open, and who started the transaction may still refuse it (ADR 43).
- A simulation takes the saved draft, never what is only typed. Its page reads it again by itself until it is done or failed, and says when the draft changed since then (ADR 43).
- The report of a simulation shows each asset apart: amounts of two assets are never added, and a sum may not fit in 64 bits, so it stays a string to the screen. It always says what it does not know, and a period with no decisions says how to get some (ADR 43).
- Asking for a simulation and reading it take two scopes. Who may only ask is told that the report needs `mamori:decisions:read` (ADR 43).
- Only a person connects a service of Kumi to the organization, after reading the access it gets, or takes it out, after reading what stops. The warning blocks nothing: Kagi takes the deletion in an emergency. The screen never says that a token already given ends at once: it ends when the revocation arrives, or in about 5 minutes without it (ADR 43).
