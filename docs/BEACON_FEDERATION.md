# Federating the beacon (design sketch, not implemented)

The current beacon is a single operator, signed and hash-chained. That
makes tampering *detectable* but doesn't stop the operator from simply
not publishing a round, or (with full datastore control) rewriting
history. Real League of Entropy / drand solve this by requiring a
**threshold of independent operators** to jointly produce each round,
so no single one of them can bias or predict the output alone.

The realistic path to that here:

1. **Threshold BLS signatures.** Each round's signature is produced by
   `t`-of-`n` independent operators combining partial signatures over
   the same round message (round number ‖ randomness ‖ previous
   signature), using a scheme like drand's (based on `bn254`/BLS12-381
   pairing-friendly curves). No single operator's key can sign a valid
   round alone.
2. **Independent entropy contribution per operator.** Rather than one
   pool, each operator runs its own `EntropyPool` and contributes a
   partial randomness value; the round's final randomness is a
   combination (e.g. `SHA256` of all partial values) so no operator
   unilaterally controls the outcome even if their own pool were fully
   predictable.
3. **Round coordination.** Operators need a way to agree on round
   timing and exchange partial signatures within the round window --
   typically a small peer-to-peer protocol or a lightweight coordinator
   service (which itself shouldn't be a single point of trust for the
   *content* of the round, only its timing).
4. **Public key distribution.** The federation's combined public key
   (not any individual operator's) is what integrators verify against --
   this is the key artifact that needs wide, redundant publication
   (multiple websites, package registries, etc.) so it can't be quietly
   swapped.

This is a genuinely hard distributed-systems problem -- drand's own
implementation is the reference to study before building it from
scratch. Treat this file as a roadmap marker, not a promise of a
timeline.
