// What an Amazon buyer fills in for a design. This decides which gaps in an order raise an alert.
export const CUSTOMIZATION_TYPES = [
  { value: "none", label: "No customization" },
  { value: "choices", label: "Choices only, such as color" },
  { value: "color_text", label: "Color and text" },
];
export const isCustomizationType = (value) => CUSTOMIZATION_TYPES.some((type) => type.value === value);
