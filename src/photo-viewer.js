const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const photoName = (index) => (index ? `Photo ${index + 1}` : "Main photo");
const dimensions = (image) => `${image.naturalWidth} × ${image.naturalHeight} px`;
// Sizes already read, so redrawing a page does not blank them.
const knownSizes = new Map();

// Thumbnails show the full-size files scaled down, so their natural size is the photo's real size.
// Belongs inside an element marked data-photo-gallery, with each photo in its own data-photo element.
export function photoThumbnailMarkup(url, name) {
  return `<button type="button" class="photo-thumbnail" data-photo-name="${escapeHtml(name)}" aria-label="View ${escapeHtml(name.charAt(0).toLowerCase() + name.slice(1))} full screen"><img src="${escapeHtml(url)}" alt="" /></button><span class="photo-size" data-photo-size>${knownSizes.get(url) || "Loading..."}</span>`;
}

// A picture anywhere else that opens the same view. `large` is a bigger file of the same photo, when `url` is a small one.
export function photoButtonMarkup(url, name, { large = "", className = "" } = {}) {
  return `<button type="button" class="photo-open" data-photo-name="${escapeHtml(name)}" ${large && large !== url ? `data-photo-large="${escapeHtml(large)}"` : ""} aria-label="View ${escapeHtml(name.charAt(0).toLowerCase() + name.slice(1))} full screen"><img ${className ? `class="${className}"` : ""} src="${escapeHtml(url)}" alt="" loading="lazy" /></button>`;
}

export function photoGalleryMarkup(urls) {
  return `<ul class="photo-gallery" data-photo-gallery>${urls.map((url, index) => `<li data-photo>${photoThumbnailMarkup(url, photoName(index))}</li>`).join("")}</ul>`;
}

// Fills in the sizes under a gallery's thumbnails and opens its photos full screen.
export function createPhotoViewer({ root }) {
  let dialog = null;
  // Only one view shows at a time; the others keep their last gallery, hidden.
  const thumbnails = () => [...root.querySelectorAll(".photo-thumbnail, .photo-open")].filter((node) => node.offsetParent);

  function showSize(event) {
    const label = event.target.matches?.(".photo-thumbnail img") && event.target.closest("[data-photo]")?.querySelector("[data-photo-size]");
    if (!label) return;
    if (event.type === "load") knownSizes.set(event.target.getAttribute("src"), dimensions(event.target));
    label.textContent = event.type === "load" ? dimensions(event.target) : "Photo did not load";
  }

  function close() {
    if (!dialog) return;
    const position = Number(dialog.dataset.position);
    dialog.close();
    dialog.remove();
    dialog = null;
    thumbnails()[position]?.focus();
  }

  // The arrows go through the photos of one gallery. A picture outside a gallery is shown by itself.
  function open(thumbnail) {
    if (dialog) return;
    const gallery = thumbnail.closest("[data-photo-gallery]");
    const photos = thumbnails().map((node, position) => ({ node, position, url: node.querySelector("img").getAttribute("src"), large: node.dataset.photoLarge, name: node.dataset.photoName }))
      .filter(({ node }) => (gallery ? node.closest("[data-photo-gallery]") === gallery : node === thumbnail));
    root.insertAdjacentHTML("beforeend", `<dialog class="photo-viewer" aria-label="Listing photo">
      <header><p role="status" data-viewer-status></p><button type="button" class="photo-viewer-button" data-viewer-close aria-label="Close" autofocus>&#215;</button></header>
      <div class="photo-viewer-stage"><img data-viewer-image alt="" /><p class="photo-viewer-error" role="alert" hidden>This photo did not load. Check your internet connection, then close this and open the photo again.</p></div>
      ${photos.length > 1 ? '<button type="button" class="photo-viewer-button is-previous" data-viewer-step="-1" aria-label="Previous photo">&#8249;</button><button type="button" class="photo-viewer-button is-next" data-viewer-step="1" aria-label="Next photo">&#8250;</button>' : ""}
    </dialog>`);
    dialog = root.lastElementChild;
    const image = dialog.querySelector("[data-viewer-image]");
    const status = dialog.querySelector("[data-viewer-status]");
    const failure = dialog.querySelector(".photo-viewer-error");
    const describe = (detail) => { status.textContent = [photos[index].name, photos.length > 1 ? `${index + 1} of ${photos.length}` : "", detail].filter(Boolean).join(" · "); };
    let index = photos.findIndex(({ node }) => node === thumbnail);
    const show = (next) => {
      index = (next + photos.length) % photos.length;
      dialog.dataset.position = photos[index].position;
      failure.hidden = true;
      image.hidden = false;
      image.alt = photos[index].name;
      describe("Loading...");
      image.src = photos[index].large || photos[index].url;
    };
    image.addEventListener("load", () => describe(dimensions(image)));
    image.addEventListener("error", () => {
      const { url, large } = photos[index];
      // The small picture is better than none.
      if (large && image.getAttribute("src") === large) { image.src = url; return; }
      image.hidden = true; failure.hidden = false; describe("");
    });
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(); });
    dialog.addEventListener("keydown", (event) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (step && photos.length > 1) { event.preventDefault(); show(index + step); }
    });
    dialog.addEventListener("click", (event) => {
      const step = event.target.closest("[data-viewer-step]");
      if (step) show(index + Number(step.dataset.viewerStep));
      else if (event.target !== image && !event.target.closest(".photo-viewer-error, [data-viewer-status]")) close();
    });
    show(index);
    dialog.showModal();
  }

  // Load and error events do not bubble, so they are caught on the way down.
  root.addEventListener("load", showSize, true);
  root.addEventListener("error", showSize, true);
  root.addEventListener("click", (event) => {
    const thumbnail = event.target.closest(".photo-thumbnail, .photo-open");
    if (thumbnail) open(thumbnail);
  });

  return { close };
}
