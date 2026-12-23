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
- The console only reads the decisions of Mamori. Asking for, confirming and releasing one is for apps alone, so no screen offers it. A decision shows what the policy said apart from what the app was told, which differ in `advisory` (ADR 43).
