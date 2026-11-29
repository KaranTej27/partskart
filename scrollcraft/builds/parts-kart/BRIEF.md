# Parts Kart: scroll page brief

Self-authored, not interviewed. The request delegated the engine type ("the engine (any type)") and asked for the build directly ("redesign this page to scrollable ... do it"). Standing directions from earlier in the same session: black and white only; less clutter, less slop; Next.js + Tailwind + shadcn app in `apps/web`. Product truth: `PRODUCT.md`, the launch plan, and "Parts Kart - Business & Technical Concept Brief.pdf".

## The eight topics

1. **Vibe.** Workshop manual, exploded-parts diagram, quiet and exact. Black and white only (user's words: "use black and white only"). References: a service manual's exploded view; a museum object label; a parts counter receipt.
2. **Journey, in the user's words.** "redesign this page to scrollable and i want the engine part to expand as we scroll down." Authored sequence: the engine whole, then the engine apart with every part labelled, then how an order reaches you, then what stands behind it, then the ask.
3. **Energy curve.** Calm on landing. The most movement on the page while the engine comes apart. Brisk and lateral through the order steps. Quiet and steady through the network. Still at the close.
4. **Feeling, and the one moment.** Recognition, then curiosity, then the "oh" when the whole engine has opened and every piece has a name, then clarity, trust, readiness. The moment: the engine fully open with every part labelled.
5. **The thing no site does.** The page is a parts catalogue you take apart with your scroll wheel, and every part tells you straight whether Parts Kart stocks it at launch or sources it on request.
6. **Range.** Premium-minimal, technical. No colour.
7. **One world or scenes.** Distinct scenes. The engine is one pinned scene; the rest are separate acts.
8. **Assets.** None supplied. No kie.ai key and no spend: the engine is real-time 3D (three.js) built in code, so it renders sharp at any size and its parts genuinely separate.

## Grammar

**Gallery / catalog** (uniqueness.md 2.6). The visitor's real question is "what can I get, and how". The collection is an engine; every part carries the same label schema (name, one fact, catalogue status). The part index is the navigation and it jumps.

Why the other seven lost: filmic one-shot is the default this skill warns against and carries the burden of proof; continuous world needs paid video legs and a literal journey; live surface needs a working product UI that does not exist yet; typographic poster would throw away the engine the user asked for; split stage has no two sides to hold in tension; chaptered editorial bans media above the fold; rhythmic cutlist bans the pin the engine needs.

## Journey

1. **Recognition.** An engine, whole. "Spare parts from shops near you, in about an hour."
2. **Discovery (peak).** It comes apart under the hand. Each part arrives with its label.
3. **Clarity.** How an order moves, step by step, sideways.
4. **Trust.** Partner shops, our flagship garage, riders: the network behind it.
5. **Commitment.** Find a part.

## Feeling curve (written before the score)

| Act | Feeling | What on screen causes it |
|---|---|---|
| The engine, landing (p 0 to 0.1) | Calm recognition | A whole engine at rest, one headline, one button |
| The engine, opening (p 0.1 to 0.86) | Curiosity building to wonder | Parts lift away in sequence, each named as it leaves |
| The engine, open (p 0.86 to 1) | The "oh": completeness | Every part apart and tagged at once; the index full |
| How an order moves | Clarity, relief | Steps slide past sideways like a drawer of cards, each with its real setting |
| The network | Trust | A plan drawing of one city zone wipes in: garage at the centre, shops in the radius, riders between |
| Close | Readiness | One plate, typeset like a part label, with the one action |

**The peak:** "You scroll and the engine comes apart, and every bit of it says whether they stock it." It lives in act 1 and holds the largest span on the page (5.6 viewport-heights).

**Tell-someone sentence:** It's the site where you scroll an engine apart and every part tells you if you can order it.

**Authored silence:** the engine at rest for the first ~10% of act 1, before anything moves. Intentional, not dead scroll.

## Score

| Beat | Device | Why this one |
|---|---|---|
| Recognition + Discovery | `pin` (span 5.6) + bespoke three.js explode read from `--sc-p` | The frame must hold while the object changes; the explode is the signature move |
| Clarity | `pan` (span 4.6) | Steps are a sequence of equals; lateral travel reads as a drawer being pulled |
| Trust | `flow` + `reveal` | A wipe is a change of state: the zone plan draws in |
| Commitment | `pin` (span 1.3), greet-and-hold | The page stops and the plate holds |

Four device families, none twice in a row, no `scrub`, no `kinetic`, `spotlight` or `magnet` (gallery bans). Four acts, about 13 viewport-heights.

## Signature move

**The scroll-dismantled engine with a jumping part index.** A three.js inline-four engine (block, head, valve cover, spark plugs, pistons and rods, crankshaft, oil pan, oil filter, air filter and intake, exhaust manifold) separates along its real assembly axes as the pinned act's `--sc-p` advances. Each part arrives with a leader line and a label in one schema: name, one fact, catalogue status. When the engine is fully open every part keeps a small tag. The index beside it lists every part and jumps the scroll to the moment that part is named. Coded in the page; the scroll-craft engine is untouched.

## Hard constraints carried in

- Only plan facts. Launch catalogue: filters, brake pads, oils, batteries, spark plugs. So: spark plugs, oil filter, air filter and engine oil read "In the launch catalogue"; every other part reads "On request", which the plan and the brief both describe (the flagship garage's technical desk sources it by hand).
- No invented numbers, no counters, no testimonials. Timings are labelled as starting values.
- No em dashes in visible copy, no scroll cue, no section counters, no eyebrows.
- Black and white only.
