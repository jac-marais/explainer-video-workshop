# Story craft for narrated explainers

These are narrative scripting steps adapted from the practitioner craft and empirical cautions cataloged in the [story-craft map](../library/story-craft-map.md). Craft traditions (`S-ST-001`–`S-ST-015`) are not learning studies; the rules in the [preparation method](prepare-explainer-video.md) win if they conflict.

## When to use it

Use this method during [step 3 of preparation](prepare-explainer-video.md#3-draft-the-narrative-and-honest-time-estimate) to choose a script's macro arc, sharpen motivation and payoff, or diagnose a draft that feels flat, bloated, or unearned.

Skip it when the user supplies a locked script under the [Lite route](prepare-explainer-video.md#lite-route) or when a short procedural walkthrough only needs direct steps in order.

## Procedure

### 1. Pick one macro spine before drafting scenes

Select one overarching shape for the film, then connect scenes inside it with the preparation method's [scene-join and opening rules](prepare-explainer-video.md#3-draft-the-narrative-and-honest-time-estimate).

| Spine | Use when | Beat flow | Skip when |
|---|---|---|---|
| **Causal escalation** ([ABT & Try-Fail](../library/story-craft-map.md#mit-communication-lab--scientific-abt-vs-policy-inverted-pyramid)) | The topic solves a real failure, bottleneck, or trade-off | Baseline (**AND**) → breaking constraint (**BUT**) → one or two failed intuitive fixes → earned mechanism (**THEREFORE**). | The mechanism has no real failure mode and conflict would feel staged. |
| **Kishōtenketsu** ([4-step turn](../library/story-craft-map.md#kishōtenketsu--inductive-non-conflict-structure)) | The topic is a clean principle, math property, or pattern whose insight lands by reframing | Safe case (*ki*) → richer case (*shō*) → surprising edge case (*ten*) → reconciled mastery (*ketsu*). | Viewers need the decision or risk verdict in the opening ten seconds. |
| **Answer-first inverted pyramid** ([Policy](../library/story-craft-map.md#mit-communication-lab--scientific-abt-vs-policy-inverted-pyramid)) | The audience is operational or time-pressed (executive, policy, or incident brief) | Takeaway first → 1–3 grouped proofs → restated takeaway with scope. | The learning target requires discovering why an intuition fails before seeing the rule. |

For an invented cache-invalidation explainer, **causal escalation** tries a short fixed timeout (stale writes break it), tries flushing the whole cache (traffic spikes break it), and earns event-driven invalidation. For an invented hash-table explainer without a villain, **Kishōtenketsu** places keys into empty lockers (*ki*), fills several cleanly (*shō*), lands two keys on the same locker (*ten*), and resolves the collision through probing (*ketsu*).

### 2. Audit Promise, Progress, and Payoff

Check the draft against [Sanderson's plot contract](../library/story-craft-map.md#brandon-sanderson--architect-and-systems-fiction), [3Blue1Brown's motivation bar](../library/story-craft-map.md#grant-sanderson-3blue1brown--discovery-first-exposition), and [Aristotle's causal unity](../library/story-craft-map.md#aristotle--classical-causal-unity):

- **Promise (first 30 seconds):** Verify the opening makes clear why the target audience should care and sets a tone and question the mechanism can actually satisfy.
- **Progress (middle):** Open each section with a clear cue of what advances (a ruled-out guess, a narrower space, or a newly working piece). Cut any true fact about the subject that does not causally serve the learning target.
- **Payoff (ending):** Confirm that every rule needed to resolve the central question was already shown earlier (First Law) so the final recognition feels surprising yet inevitable.

### 3. Lead with limits, depth, and concrete cues

Apply [Sanderson's Second and Third Laws and Pyramid of Abstraction](../library/story-craft-map.md#brandon-sanderson--architect-and-systems-fiction) to technical mechanisms:

- **Show constraints before feature lists:** Demonstrate what breaks, what fails, or what cost the mechanism pays (latency, memory, false positives) before listing capabilities.
- **Deepen one rule before adding a second:** Trace the consequences of one core mechanism thoroughly rather than touring five shallow features.
- **Ground abstractions visibly:** Pair invisible rules with concrete observable behavior (a full buffer dropping packets, a thread waiting on a lock) and keep secondary theory beneath the surface.

### 4. Tune the silent cast for action

When the film uses the preparation method's silent [cast](prepare-explainer-video.md#cast), apply [Sanderson's character tools](../library/story-craft-map.md#brandon-sanderson--architect-and-systems-fiction) without inflating plot:

- Keep the guide **iconic (flat-arc)** by default rather than writing a personal growth arc into a short film.
- Make the guide **proactive** (sending requests, reading gauges, testing paths) so the system does not act while the character watches passively.
- Tie every visual quirk or constraint to the mechanism or learner intuition; drop purely decorative gags.

### 5. Run the dissent pass before script review

Before the [independent script review](prepare-explainer-video.md#script-review), test the draft against the [empirical limits](../library/story-craft-map.md#empirical-limits--persuasion-and-seductive-details) and [disagreements](../library/story-craft-map.md#where-authorities-disagree):

1. **Seductive-detail cut:** Remove any anecdote, joke, or lore tangent whose absence does not weaken comprehension of a mapped claim (S-ST-017, S-ST-014).
2. **Qualifier check:** Verify the narrative arc does not smooth away uncertainty, rare edge cases, or scope boundaries recorded in the [claim map](prepare-explainer-video.md#2-build-the-claim-map-before-prose) (S-ST-016).
3. **Spine reversal check:** Confirm forced conflict is not distorting a clean pattern (consider Kishōtenketsu) and delayed suspense is not wasting a decision-maker's time (consider answer-first).

## Applicability and known failure modes

- **Long-form bloat on short runtimes:** Drop multi-thread subplots, extended backstory, and personal character arcs that crowd out a 1–5 minute learning target.
- **Craft mistaken for learning:** A crisp arc improves coherence, not measured comprehension; verify learning against the observable check in [step 1](prepare-explainer-video.md#1-define-the-learning-target).
