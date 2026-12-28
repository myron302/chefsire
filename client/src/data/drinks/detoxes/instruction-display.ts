/**
 * What a member reads for a detox juice's or tea's `specialInstructions` (GPT, #1536, 2026-12-26 21:38 UTC; `…KhTCFm`).
 *
 * The stored instruction is recipe data and is unchanged. Some of them read as a course of treatment or a health claim: when to drink
 * around meals, stress or bedtime, how often "during cleanse", or "for maximum absorption". Those are not shown. Where the instruction
 * is also a real preparation step ("Add kefir after juicing …"), only the preparation is shown. Every other instruction, including the
 * genuine cautions ("Consult a healthcare provider …", "Stain alert …"), passes through exactly as stored.
 *
 * Exact keys only: an instruction that is not listed here, including any new one, is shown as written.
 */
const DETOX_INSTRUCTION_DISPLAY: Readonly<Record<string, string | null>> = Object.freeze(Object.assign(Object.create(null), {
  // Timing around meals, stress or sleep, or a frequency: not preparation.
  "Best consumed 2 hours after meals": null,
  "Sip slowly 20 minutes before main meals": null,
  "Drink 2-3 times daily during cleanse period": null,
  "Best consumed before stressful events or in the morning": null,
  "Best consumed on empty stomach for maximum absorption": null,
  "Consume 1-2 hours before bedtime for best results": null,
  // A preparation step with a benefit claim attached: the step stays, the claim goes.
  "Drink immediately after juicing for maximum enzyme activity": "Drink immediately after juicing",
  "Add chia seeds after juicing for fiber benefits": "Add chia seeds after juicing",
  "Add kefir after juicing for probiotic benefits": "Add kefir after juicing",
  "Add black pepper to enhance turmeric absorption": "Add a pinch of black pepper",
}));

export const DETOX_INSTRUCTIONS_PROJECTED: readonly string[] = Object.freeze(Object.keys(DETOX_INSTRUCTION_DISPLAY));

/** The instruction to show, or null when it is not shown. Unknown instructions pass through unchanged. */
export function detoxInstructionDisplay(stored: string | null | undefined): string | null {
  if (!stored) return null;
  return Object.prototype.hasOwnProperty.call(DETOX_INSTRUCTION_DISPLAY, stored) ? DETOX_INSTRUCTION_DISPLAY[stored] : stored;
}
