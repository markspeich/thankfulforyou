// A product with variations is one Amazon main entry, which nobody can buy, and one
// listing per variation that points to it. Color is the only kind of variation so far. The browser and the server share these rules.

export const MAX_COLORS = 20;
export const MAX_PHOTOS = 9;
const SKU = /^[A-Za-z0-9._-]{1,40}$/;
const MAX_PRICE_CENTS = 1_000_000;
const MAX_QUANTITY = 99_999;

/** The draft's colors, or null when it is a single listing. */
export const colorsOf = (draft) => draft?.amazonProductionDetails?.colors || null;

/** The title Amazon gets for one variation: its own, or the draft's when it has none. */
export const titleFor = (draft, color) => color?.title || draft.title;

/** Whether a variation got another title of its own, so someone has to read the copy again. */
export function hasNewTitles(before, after) {
  const previous = before?.items || [];
  return (after?.items || []).some((color, index) => {
    const same = previous[index]?.sku === color.sku ? previous[index] : previous.find((entry) => entry.sku === color.sku) || previous[index];
    return (same?.title || "") !== (color.title || "");
  });
}

/** "Mirror Rose Gold" becomes "4648908624-MIRROR-ROSE-GOLD". */
export function suggestSku(base, name) {
  const start = String(base || "").replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 28);
  const end = String(name || "").normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toUpperCase();
  return end ? `${start}-${end}`.slice(0, 40).replace(/-+$/, "") : "";
}

/** The main photo first, then the shared ones. Another color's main photo is left out. */
export function photosFor(draft, imageId) {
  const colorPhotos = new Set((colorsOf(draft)?.items || []).map((color) => color.imageId));
  const selected = (draft.images || []).filter((image) => image.selected);
  return [...selected.filter((image) => image.id === imageId), ...selected.filter((image) => image.id !== imageId && !colorPhotos.has(image.id))];
}
/** The included photos in the order Amazon gets them: the main image, then the others. Variations' own photos are left out. */
export const orderedPhotos = (draft) => photosFor(draft, mainImageId(draft));
/** Moves an included photo to another place in that order. Photos that have no place there stay where they are. */
export function movePhoto(draft, imageId, place) {
  const order = orderedPhotos(draft);
  const from = order.findIndex((image) => image.id === imageId);
  const first = order[0]?.main ? 1 : 0;
  if (from < first || !Number.isInteger(place) || place < first || place >= order.length) return draft.images;
  const placed = new Set(order.map((image) => image.id));
  order.splice(place, 0, ...order.splice(from, 1));
  return draft.images.map((image) => (placed.has(image.id) ? order.shift() : image));
}
const mainImageId = (draft) => (draft.images || []).find((image) => image.main)?.id || null;

/** Whether any listing of this draft would get more photos than Amazon takes. */
export function hasTooManyPhotos(draft) {
  const colors = colorsOf(draft);
  if (!colors) return (draft.images || []).filter((image) => image.selected).length > MAX_PHOTOS;
  return [mainImageId(draft), ...colors.items.map((color) => color.imageId)].some((id) => photosFor(draft, id).length > MAX_PHOTOS);
}

/** What still has to be fixed before the colors can be sent. `index` is null for the group as a whole. */
export function colorProblems(draft) {
  const colors = colorsOf(draft);
  if (!colors) return [];
  const problems = [];
  const add = (index, field, message) => problems.push({ index, field, message });
  if (!SKU.test(colors.parentSku)) add(null, "parentSku", "Main entry: enter a SKU of up to 40 letters, numbers, dots, dashes, or underscores.");
  if (colors.items.length < 2) add(null, "items", "Add at least two variations.");
  const repeated = (values) => new Set(values.filter((value, index) => value && values.indexOf(value) !== index));
  const names = repeated(colors.items.map((color) => color.name.toLowerCase()));
  const skus = repeated([colors.parentSku, ...colors.items.map((color) => color.sku)].map((sku) => sku.toLowerCase()));
  const photos = repeated(colors.items.map((color) => color.imageId));
  colors.items.forEach((color, index) => {
    const label = color.name || `Variation ${index + 1}`;
    const image = (draft.images || []).find((entry) => entry.id === color.imageId);
    if (!color.name) add(index, "name", `${label}: enter the variation's name.`);
    else if (names.has(color.name.toLowerCase())) add(index, "name", `${label}: this variation is listed twice.`);
    if (!SKU.test(color.sku)) add(index, "sku", `${label}: enter a SKU of up to 40 letters, numbers, dots, dashes, or underscores.`);
    else if (skus.has(color.sku.toLowerCase())) add(index, "sku", `${label}: another entry uses the same SKU.`);
    if (!image) add(index, "imageId", `${label}: choose its main photo.`);
    else if (photos.has(color.imageId)) add(index, "imageId", `${label}: another variation uses the same main photo.`);
    else if (!image.selected || !image.approved) add(index, "imageId", `${label}: include and approve its main photo.`);
    if (color.priceCents !== null && !(Number.isInteger(color.priceCents) && color.priceCents >= 1 && color.priceCents <= MAX_PRICE_CENTS)) add(index, "priceCents", `${label}: enter a valid price.`);
    if (color.quantity !== null && !(Number.isInteger(color.quantity) && color.quantity >= 1 && color.quantity <= MAX_QUANTITY)) add(index, "quantity", `${label}: enter a whole number from 1 to 99,999.`);
  });
  return problems;
}

/** The main entry, then each color: every Amazon listing this draft stands for. */
export function groupEntries(draft) {
  const colors = colorsOf(draft);
  if (!colors) return [];
  return [
    { role: "parent", index: null, sku: colors.parentSku, name: "Main entry", title: draft.title, imageId: mainImageId(draft) },
    ...colors.items.map((color, index) => ({ role: "color", index, sku: color.sku, name: color.name || `Variation ${index + 1}`, title: titleFor(draft, color), imageId: color.imageId })),
  ];
}

/** Why a photo can't be deleted from the draft yet, or an empty text. */
export function photoDeletionProblem(draft, imageId) {
  const image = (draft.images || []).find((entry) => entry.id === imageId);
  if (!image) return "That photo is not in this draft any more. Reload the draft.";
  if (draft.images.length < 2) return "This is the last photo of the listing, so it can't be deleted.";
  if (image.main) return "This is the main image. Choose another main image, approve it, and save the draft. Then delete this one.";
  const names = (colorsOf(draft)?.items || []).flatMap((color, index) => (color.imageId === imageId ? [color.name || `Variation ${index + 1}`] : []));
  return names.length ? `This is the main photo of ${names.join(", ")}. Choose another main photo there and save the draft. Then delete this one.` : "";
}
