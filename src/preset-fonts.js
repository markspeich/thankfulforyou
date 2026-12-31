/** True when any line of the preset, or of one of its listings, uses the font. */
export function presetUsesFont(preset, fontId) {
  if (!preset || !fontId) return false;
  const uses = (settings) => settings?.fontId === fontId;
  return uses(preset.lineDefaults)
    || (preset.lineRules || []).some((rule) => uses(rule?.settings))
    || (preset.listingAssignments || []).some((assignment) => (assignment?.lineOverrides || []).some((override) => uses(override?.settings)));
}
