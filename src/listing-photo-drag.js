// Dragging photos into order, in an Amazon draft and in Edit Etsy listing. A drop picks the matching choice in the photo's Position list,
// so dragging and the list always do the same thing.
const START_PX = 6;
const EDGE_PX = 70;
const SCROLL_PX = 14;

export const dragHandleMarkup = () => '<span class="listings-drag-handle" data-photo-drag aria-hidden="true"><span>&#10303;</span> Drag to move</span>';

/** Where a photo lands when dropped before or after another one. The main image keeps the first place. */
export function dropPlace({ from, target, isAfter, first }) {
  const gap = target + (isAfter ? 1 : 0);
  return Math.max(first, gap > from ? gap - 1 : gap);
}

export const DRAFT_PHOTOS = { gallery: ".listings-gallery", card: ".listings-image", list: "[data-image-place]", picture: ".photo-thumbnail", isColumn: false };
export const ETSY_PHOTOS = { gallery: ".etsy-photos", card: ".etsy-photos > li", list: "[data-photo-place]", picture: "img", isColumn: true };

/** `list` finds a photo's Position list, whose data value names the photo. In a column, photos go above or below each other. */
export function createPhotoDrag({ root, gallery, card: cardSelector, list: listSelector, picture: pictureSelector, isColumn }) {
  let drag = null;
  const listOf = (card) => card.querySelector(listSelector);
  const nameOf = (list) => list.getAttribute(listSelector.slice(1, -1));
  // Photos with a place: the ones with a Position list, and the main image of a draft.
  const cards = () => [...root.querySelectorAll(cardSelector)].filter((card) => listOf(card) || card.querySelector("[data-place-main]"));
  const cardOf = (name) => cards().find((card) => listOf(card) && nameOf(listOf(card)) === name);
  const placeOf = (card) => Number(listOf(card)?.value ?? 0);

  function clearMarks() {
    for (const node of root.querySelectorAll(".is-drop-before, .is-drop-after")) node.classList.remove("is-drop-before", "is-drop-after");
  }
  function findDrop() {
    const distance = (value, start, end) => Math.max(start - value, 0, value - end);
    let best = null;
    for (const card of cards()) {
      const box = card.getBoundingClientRect();
      // The row counts first, then the closest photo in it.
      const far = distance(drag.y, box.top, box.bottom) * 1000 + (isColumn ? 0 : Math.abs(drag.x - (box.left + box.width / 2)));
      if (!best || far < best.far) best = { far, card, box };
    }
    const own = cardOf(drag.imageId);
    if (!best || !own) return null;
    const isAfter = !listOf(best.card) || (isColumn ? drag.y > best.box.top + best.box.height / 2 : drag.x > best.box.left + best.box.width / 2);
    const place = dropPlace({ from: placeOf(own), target: placeOf(best.card), isAfter, first: Number(listOf(own).options[0].value) });
    return { own, card: best.card, isAfter, place };
  }
  function draw() {
    drag.ghost.style.transform = `translate(${drag.x - drag.size / 2}px, ${drag.y - drag.size / 2}px)`;
    clearMarks();
    const drop = findDrop();
    drop?.own.classList.add("is-dragging");
    if (drop && drop.place !== placeOf(drop.own)) drop.card.classList.add(drop.isAfter ? "is-drop-after" : "is-drop-before");
  }
  function scrollAtEdge() {
    if (!drag?.ghost) return;
    const step = drag.y < EDGE_PX ? -SCROLL_PX : drag.y > window.innerHeight - EDGE_PX ? SCROLL_PX : 0;
    if (step) {
      let node = root.querySelector(gallery);
      while (node && !(node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY))) node = node.parentElement;
      (node || window).scrollBy({ top: step, behavior: "instant" });
      draw();
    }
    drag.frame = requestAnimationFrame(scrollAtEdge);
  }
  function begin() {
    const picture = cardOf(drag.imageId)?.querySelector("img");
    if (!picture) { end(); return; }
    drag.size = Math.min(picture.clientWidth, 140);
    drag.ghost = document.createElement("img");
    drag.ghost.src = picture.src; drag.ghost.alt = ""; drag.ghost.className = "listings-drag-ghost";
    drag.ghost.style.width = `${drag.size}px`;
    document.body.append(drag.ghost);
    document.documentElement.classList.add("is-dragging-photo");
    drag.frame = requestAnimationFrame(scrollAtEdge);
  }
  function end() {
    if (!drag) return;
    cancelAnimationFrame(drag.frame);
    drag.ghost?.remove();
    clearMarks();
    root.querySelector(".is-dragging")?.classList.remove("is-dragging");
    document.documentElement.classList.remove("is-dragging-photo");
    for (const [type, listener] of LISTENERS) document.removeEventListener(type, listener, true);
    drag = null;
  }
  // Letting go over a photo would also count as a click, which opens it full screen.
  function skipNextClick() {
    const skip = (event) => { event.preventDefault(); event.stopPropagation(); };
    document.addEventListener("click", skip, { capture: true, once: true });
    setTimeout(() => document.removeEventListener("click", skip, true), 0);
  }
  function move(event) {
    if (event.pointerId !== drag.pointerId) return;
    drag.x = event.clientX; drag.y = event.clientY;
    if (!drag.ghost) {
      if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < START_PX) return;
      begin();
      if (!drag) return;
    }
    event.preventDefault();
    draw();
  }
  function up(event) {
    if (event.pointerId !== drag.pointerId) return;
    if (!drag.ghost) { end(); return; }
    drag.x = event.clientX; drag.y = event.clientY;
    const drop = findDrop();
    end();
    skipNextClick();
    const list = drop && listOf(drop.own);
    if (!list || list.disabled || drop.place === Number(list.value)) return;
    list.value = String(drop.place);
    list.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function key(event) {
    if (event.key !== "Escape" || !drag.ghost) return;
    event.preventDefault(); event.stopPropagation();
    end();
    // The button is still down, so the click comes when it is let go.
    document.addEventListener("pointerup", skipNextClick, { capture: true, once: true });
  }
  const LISTENERS = [["pointermove", move], ["pointerup", up], ["pointercancel", end], ["keydown", key]];

  root.addEventListener("pointerdown", (event) => {
    if (drag || event.button !== 0 || !event.isPrimary) return;
    // A finger on the picture scrolls the page, so touch drags by the handle only.
    const grip = event.target.closest(event.pointerType === "touch" ? "[data-photo-drag]" : `[data-photo-drag], ${pictureSelector}`);
    const list = grip?.closest(cardSelector)?.querySelector(listSelector);
    if (!list || list.disabled || list.options.length < 2) return;
    drag = { imageId: nameOf(list), pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY };
    for (const [type, listener] of LISTENERS) document.addEventListener(type, listener, true);
  });
  // The browser's own picture dragging would take over otherwise.
  root.addEventListener("dragstart", (event) => { if (event.target.closest?.(gallery)) event.preventDefault(); });
}
