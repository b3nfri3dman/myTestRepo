# Forge App Plan — App Footprint Inference ("Adoption / Liveness Score")

**Status:** Planning draft
**Last updated:** 2026-07-14

---

## 1. One-line positioning

An admin-installed Atlassian Forge app that answers **"which of our installed
Marketplace apps are actually being used, and which can we cull?"** — on **Free /
Standard / Premium** tiers where the audit-log route is unavailable — by inferring
each app's *data-write footprint* from product events and packaging it as an
honest **adoption/liveness confidence score**, not a precise usage meter.

**Output per installed app:** `Actively used` · `Possibly idle` · `No signal`.

---

## 2. Why this works where audit logs don't

The org-level audit log / activity API that would give precise app usage requires
**Guard / Enterprise**. This app deliberately avoids that dependency:

- Subscribes to ordinary **product events** (`avi:jira:*`, Confluence content
  events) that any app can receive with **read scopes + admin consent at install**.
- No Guard, no Enterprise, no elevated org tokens.
- Therefore it runs on the tiers where the "just read the audit log" competitor
  cannot exist.

That constraint *is* the moat. It's also the source of the core limitation
(Section 6), so the two must be positioned together.

---

## 3. Core mechanism — the attribution engine

For every relevant event, attribute the change to the app that caused it using
several independent **fingerprints**, then aggregate to app-level counts.

| # | Fingerprint | How we attribute | Strength |
|---|-------------|------------------|----------|
| 1 | **Actor accountId** | Apps acting as themselves (`asApp`, bot user) appear as a stable actor in the event payload. Maintain `app → bot accountId` map. | Direct when the map is known; **building the map is the hard part** |
| 2 | **Custom field provenance** | App-provided fields have identifiable keys (`com.vendor.app__field`) enumerable via the Field REST API → map to owning app. A value change shows in the issue changelog. | **Strongest / most reliable** — keys are self-describing |
| 3 | **Entity / content property namespaces** | Apps stash state in issue/content properties keyed by package id. A namespaced property change = clean app footprint. | Strong, *if* property-change events are delivered |
| 4 | **Custom content types (Confluence)** | App-defined content types; create/update events attributable by type key. | Confluence coverage |
| 5 | **Bot-authored comments / worklogs** | Comments and worklogs authored by an app's bot actor. | Rounds out coverage; overlaps with #1 |

**Aggregation:** roll all matched events into *"app X produced N activity events in
the last 7 days"* (window configurable). This app-level granularity is the stated
target — we do **not** need per-user or per-action precision.

---

## 4. Presence + activity in one view

- **Presence** = installed-apps inventory (what *is* installed).
- **Activity** = the footprint counts above (what's *doing anything*).

Joining them yields the admin's actual question — *"can we cull this app?"* — in a
single view. `installed AND no activity` is the cull candidate; `installed AND
active` is safe; the ambiguous middle is what the score exists to triage.

> ⚠️ **Open dependency:** obtaining the installed-apps inventory programmatically
> on lower tiers is an unverified assumption. See Section 8, Risk R1.

---

## 5. Scoring model

Combine three inputs into one confidence signal per app:

```
score(app) = f(
    installed?,                         // presence
    data_write_activity_observed?,      // footprint counts, windowed
    known_ui_surface_count              // from the app's manifest/modules
)
```

| Signal | Meaning | Admin action |
|--------|---------|--------------|
| **Actively used** | Data-write activity observed in window | Keep |
| **Possibly idle** | Installed, UI surfaces exist, no write activity | Human check — could be read-only usage |
| **No signal** | Installed, no writes, no/low UI surface | Prime cull candidate |

Key honesty move: **"No signal" is not "unused."** It correctly flags *both*
truly-idle apps *and* read-only/UI-only apps for a human to check — which is
exactly what an admin doing an app audit wants to do anyway.

---

## 6. The honest boundary (positioning-critical)

Footprint inference **systematically misses read-only and pure-UI apps**: a
dashboard gadget, a viewer, a report generator that only *reads* data and renders
a panel writes nothing, fires no event, and is invisible to this method. The Cloud
platform on lower tiers does not emit "app panel rendered" to anyone, so there is
no workaround.

**Consequence for positioning:** do **not** sell this as a precise usage meter.
Sell it as an **adoption / liveness score** — a confidence signal, with "no signal"
explicitly meaning "needs a human look," not "delete this." Underclaiming here is
the difference between a defensible product and one that gets an admin to wrongly
cull an app their team relies on.

---

## 7. Architecture (Forge)

**Modules**
- **Product event triggers** — subscribe to `avi:jira:*` and Confluence content
  events; each invocation runs the attribution engine and increments counters.
- **Scheduled trigger (cron)** — daily roll-up / window maintenance / bucket
  expiry; periodic refresh of the field-map and app-inventory.
- **Admin page** (UI Kit or Custom UI) — the presence+activity dashboard, scoped
  to site admins.
- **(Maybe) web trigger** — manual re-scan / backfill kick.

**Storage** — Forge Storage (KVS / entity store). Store **aggregates, not raw
events**: per-app, per-day, per-fingerprint counts + rolling window. This keeps us
under storage/quotas *and* under the privacy bar (Section 9).

**Scopes (minimal, read-oriented)** — Jira/Confluence read scopes + config read to
enumerate fields; no write scopes, no Guard/Enterprise scopes. Exact scope list to
be pinned during spike.

---

## 8. Risks & open technical unknowns — *validate on-platform before committing*

| ID | Risk / unknown | Why it matters | Validation |
|----|----------------|----------------|------------|
| **R1** | Can a Forge app on Free/Standard/Premium **enumerate installed apps** programmatically? | Presence half of the value prop depends on it. If not, "installed inventory" may need admin CSV import or manual seed. | Spike: try to list installed apps from app context on a Standard site |
| **R2** | **Do property-change events actually fire** and reach the app (issue/content property set/updated)? | Fingerprint #3 depends on delivery. | Spike: set a namespaced property, confirm event received |
| **R3** | **Connect vs Forge coverage.** Most Marketplace apps are Connect, not Forge. Do their bot users / fields / properties surface the same way in events? | If we only detect Forge apps, we miss most of the catalog the admin wants audited. | Spike: install a popular Connect app, see what fingerprints it leaves |
| **R4** | **Building the `app → bot accountId` map.** No clean public directory of app bot accounts. | Fingerprint #1 depends on it. | Design: bootstrap map from observed actors + field-owner keys; confirm approach |
| **R5** | **Event delivery is at-least-once and can drop.** Counts are approximate. | Undercounting could mislabel an active app as idle. | Design: treat counts as lower bounds; bias thresholds conservatively |
| **R6** | **Forge invocation / storage quotas** under high event volume on large sites. | Cost + reliability. | Spike: estimate event volume; confirm aggregate-only storage stays in quota |
| **R7** | **Cold start.** Day 1 there is no history; window is empty. | First-run UX shows everything as "no signal." | Design: show "collecting — check back in N days" state; optional backfill via changelog scan |

---

## 9. Privacy, security, Marketplace approval

- Store **counts and app-attribution metadata only** — no issue/page content, no
  PII. Say so explicitly in the listing and data-residency statements.
- Read-only scopes; no write scopes requested.
- Admin-only UI.
- This posture both eases Marketplace security review and reinforces the "we're an
  audit tool, we don't hoard your data" trust story.

---

## 10. Proposed MVP scope

**In:**
- Jira only (defer Confluence to v2 unless a design partner needs both).
- Fingerprints #1 (actor) + #2 (custom fields) — the two strongest.
- 7-day rolling window, aggregate storage.
- Admin dashboard: table of installed apps × {presence, activity count, score}.
- The three-state score with an explicit "no signal ≠ unused" explainer in-UI.

**Out (v2+):**
- Confluence, property/custom-content fingerprints (#3–#5).
- Backfill/history scan.
- Cost mapping (license $ per app), cull workflow / removal actions, alerting.

**Milestones:**
1. **Spike week** — resolve R1–R3 (are the events and inventory even there?). Go/no-go gate.
2. Attribution engine + aggregate storage (fingerprints #1–#2).
3. Admin dashboard + scoring.
4. Design-partner install on a real Standard/Premium site; tune thresholds.
5. Marketplace listing with the honest positioning of Section 6.

---

## 11. Open product questions

See the companion "grilling" list — these are the decisions that change what gets
built (buyer/JTBD, pricing, Jira-vs-both, what the admin does *after* seeing an
idle app, and how much false-"idle" risk the positioning can absorb).
