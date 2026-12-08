---
name: voice-torture
description: Stress-test speech understanding with hundreds of realistic shopkeeper sentences, then fix the dangerous misreads. Use after parser/prompt changes, before the finale, or when Sahil reports "samjha nahi".
argument-hint: "[optional focus, e.g. 'numbers in words' or 'Marathi']"
---
1. Run the `voice-qa` agent (focus: ${ARGUMENTS:-all categories}). It adds misreads as `todo` test cases.
2. Sort misreads: money-dangerous (wrong amount / wrong person / saved a question) first, then annoying, then cosmetic.
3. Hand the money-dangerous ones to `voice-nlu-engineer` to fix in parser.js first (zero-key path), then prompts. It turns each `todo` into a passing test.
4. Re-run `voice-qa` on the same categories to measure the new misread rate.
5. Report to Sahil: misread rate before → after, examples fixed, what is still hard.
