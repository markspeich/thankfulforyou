const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const photoName = (index) => (index ? `Photo ${index + 1}` : "Main photo");
const dimensions = (image) => `${image.naturalWidth} × ${image.naturalHeight} px`;

// Thumbnails show the full-size files scaled down, so their natural size is the photo's real size.
export function photoGalleryMarkup(urls) {
  return `<ul class="photo-gallery">${urls.map((url, index) => `<li><button type="button" class="photo-thumbnail" data-photo-index="${index}" aria-label="View ${photoName(index).toLowerCase()} full screen"><img src="${escapeHtml(url)}" alt="" /></button><span data-photo-size>Loading...</span></li>`).join("")}</ul>`;
}

// Fills in the sizes under a gallery's thumbnails and opens its photos full screen.
export function createPhotoViewer({ root, getPhotos }) {
  let dialog = null;

  function showSize(event) {
    const label = event.target.matches?.(".photo-thumbnail img") && event.target.closest("li").querySelector("[data-photo-size]");
    if (label) label.textContent = event.type === "load" ? dimensions(event.target) : "Photo did not load";
  }

  function close() {
    if (!dialog) return;
    const index = dialog.dataset.index;
    dialog.close();
    dialog.remove();
    dialog = null;
    root.querySelector(`[data-photo-index="${index}"]`)?.focus();
  }

  function open(startIndex) {
    const photos = [...getPhotos()];
    if (dialog || !photos[startIndex]) return;
    root.insertAdjacentHTML("beforeend", `<dialog class="photo-viewer" aria-label="Listing photo">
      <header><p role="status" data-viewer-status></p><button type="button" class="photo-viewer-button" data-viewer-close aria-label="Close" autofocus>&#215;</button></header>
      <div class="photo-viewer-stage"><img data-viewer-image alt="" /><p class="photo-viewer-error" role="alert" hidden>This photo did not load. Check your internet connection, then close this and open the photo again.</p></div>
      ${photos.length > 1 ? '<button type="button" class="photo-viewer-button is-previous" data-viewer-step="-1" aria-label="Previous photo">&#8249;</button><button type="button" class="photo-viewer-button is-next" data-viewer-step="1" aria-label="Next photo">&#8250;</button>' : ""}
    </dialog>`);
    dialog = root.lastElementChild;
    const image = dialog.querySelector("[data-viewer-image]");
    const status = dialog.querySelector("[data-viewer-status]");
    const failure = dialog.querySelector(".photo-viewer-error");
    const describe = (detail) => { status.textContent = [photoName(index), photos.length > 1 ? `${index + 1} of ${photos.length}` : "", detail].filter(Boolean).join(" · "); };
    let index = startIndex;
    const show = (next) => {
      index = (next + photos.length) % photos.length;
      dialog.dataset.index = index;
      failure.hidden = true;
      image.hidden = false;
      image.alt = photoName(index);
      describe("Loading...");
      image.src = photos[index];
    };
    image.addEventListener("load", () => describe(dimensions(image)));
    image.addEventListener("error", () => { image.hidden = true; failure.hidden = false; describe(""); });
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
    show(startIndex);
    dialog.showModal();
  }

  // Load and error events do not bubble, so they are caught on the way down.
  root.addEventListener("load", showSize, true);
  root.addEventListener("error", showSize, true);
  root.addEventListener("click", (event) => {
    const thumbnail = event.target.closest("[data-photo-index]");
    if (thumbnail) open(Number(thumbnail.dataset.photoIndex));
  });

  return { close };
}
