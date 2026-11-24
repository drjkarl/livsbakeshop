import { db, collection, getDocs, query, orderBy } from "./firebase-init.js";

const track = document.getElementById("gallery-track");
const viewport = track ? track.parentElement : null;
const prevBtn = document.getElementById("gallery-prev");
const nextBtn = document.getElementById("gallery-next");
const lightbox = document.getElementById("gallery-lightbox");
const lightboxImg = document.getElementById("gallery-lightbox-img");
const lightboxClose = document.getElementById("gallery-lightbox-close");
const rotatorWrap = document.getElementById("order-photo-rotator");
const rotatorImg = document.getElementById("order-rotator-img");

function openLightbox(src, alt) {
  lightboxImg.src = src;
  lightboxImg.alt = alt || "";
  lightbox.hidden = false;
  document.body.style.overflow = "hidden";
}
function closeLightbox() {
  lightbox.hidden = true;
  document.body.style.overflow = "";
  lightboxImg.src = "";
}
lightboxClose?.addEventListener("click", closeLightbox);
lightbox?.addEventListener("click", (e) => {
  if (e.target === lightbox) closeLightbox();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && lightbox && !lightbox.hidden) closeLightbox();
});

// Click delegation so cloned items (added below for the infinite-loop
// illusion) open the lightbox too, without needing their own listeners.
track?.addEventListener("click", (e) => {
  const item = e.target.closest(".gallery-item");
  if (item) openLightbox(item.dataset.src, item.dataset.alt);
});

let segmentWidth = 0; // width of one full set of real photos, in scroll px

function renderCarousel(photos) {
  if (!track) return;
  if (photos.length === 0) {
    track.innerHTML = '<p class="gallery-loading">No photos yet.</p>';
    prevBtn.hidden = true;
    nextBtn.hidden = true;
    return;
  }

  track.innerHTML = "";
  photos.forEach((photo) => {
    const item = document.createElement("div");
    item.className = "gallery-item";
    item.dataset.src = photo.imageUrl;
    item.dataset.alt = photo.alt || "Liv's Bake Shop";
    item.innerHTML = `<img src="${photo.imageUrl}" alt="${photo.alt || "Liv's Bake Shop"}" loading="lazy">`;
    track.appendChild(item);
  });

  if (photos.length <= 1) {
    prevBtn.hidden = true;
    nextBtn.hidden = true;
    return;
  }

  prevBtn.hidden = false;
  nextBtn.hidden = false;

  // Clone the full set before and after the real items, so scrolling past
  // either end lands on a visually identical clone instead of visibly
  // snapping back to the start — that illusion is what makes it feel
  // endless. Once the scroll settles inside a clone segment, we silently
  // jump by one segment width (no animation) to the equivalent spot in the
  // real segment, ready to keep scrolling the same direction.
  const realItems = Array.from(track.children);
  const prefixFrag = document.createDocumentFragment();
  const suffixFrag = document.createDocumentFragment();
  realItems.forEach((item) => prefixFrag.appendChild(item.cloneNode(true)));
  realItems.forEach((item) => suffixFrag.appendChild(item.cloneNode(true)));
  track.insertBefore(prefixFrag, track.firstChild);
  track.appendChild(suffixFrag);

  requestAnimationFrame(() => {
    segmentWidth = track.scrollWidth / 3;
    viewport.scrollLeft = segmentWidth; // start in the middle (real) segment
  });
}

function normalizeScrollPosition() {
  if (!segmentWidth) return;
  const tolerance = 4;
  if (viewport.scrollLeft < segmentWidth - tolerance) {
    viewport.scrollLeft += segmentWidth;
  } else if (viewport.scrollLeft >= segmentWidth * 2 - tolerance) {
    viewport.scrollLeft -= segmentWidth;
  }
}

// Advances by exactly one photo-width per click. The track is three copies
// of the photo set wide, so there's always real scroll room in either
// direction — normalizeScrollPosition() snaps the *un-animated* position
// back into the middle segment once a scroll settles, so the clones give an
// endless loop instead of a visible jump back to the first photo.
function step(direction) {
  if (!viewport || !track.firstElementChild) return;
  const itemEl = track.firstElementChild;
  const gap = parseFloat(getComputedStyle(track).gap) || 0;
  const itemWidth = itemEl.getBoundingClientRect().width + gap;
  viewport.scrollBy({ left: direction * itemWidth, behavior: "smooth" });
}

if (viewport) {
  let scrollEndTimer = null;
  const onScrollSettled = () => normalizeScrollPosition();
  if ("onscrollend" in window) {
    viewport.addEventListener("scrollend", onScrollSettled);
  } else {
    // Fallback for browsers without the scrollend event: treat scrolling as
    // settled once no scroll event has fired for a short while.
    viewport.addEventListener("scroll", () => {
      window.clearTimeout(scrollEndTimer);
      scrollEndTimer = window.setTimeout(onScrollSettled, 150);
    });
  }
}

prevBtn?.addEventListener("click", () => step(-1));
nextBtn?.addEventListener("click", () => step(1));

let rotatorTimer = null;
function startRotator(photos) {
  if (!rotatorWrap || !rotatorImg || photos.length === 0) {
    if (rotatorWrap) rotatorWrap.hidden = true;
    return;
  }

  let i = 0;
  const show = (index) => {
    rotatorImg.classList.remove("is-visible");
    // Swap the src only after the fade-out finishes, so there's never a hard cut.
    window.setTimeout(() => {
      rotatorImg.src = photos[index].imageUrl;
      rotatorImg.alt = photos[index].alt || "Liv's Bake Shop";
      requestAnimationFrame(() => rotatorImg.classList.add("is-visible"));
    }, 250);
  };

  show(i);
  if (photos.length > 1) {
    rotatorTimer = window.setInterval(() => {
      i = (i + 1) % photos.length;
      show(i);
    }, 5000);
  }
}

async function loadGallery() {
  try {
    const snap = await getDocs(query(collection(db, "gallery"), orderBy("createdAt", "asc")));
    const photos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

    // The Gallery section loops through the full set; the rotator beside
    // "Ready to Order?" draws from the same pool (it may repeat a photo
    // that's also in the carousel, but showing every uploaded photo in the
    // gallery itself takes priority).
    renderCarousel(photos);
    startRotator(photos);
  } catch (err) {
    console.error("Failed to load gallery", err);
    if (track) track.innerHTML = '<p class="gallery-loading">Couldn’t load the gallery right now.</p>';
    if (rotatorWrap) rotatorWrap.hidden = true;
  }
}

loadGallery();
