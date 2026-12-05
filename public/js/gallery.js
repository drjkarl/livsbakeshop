import { db, collection, getDocs } from "./firebase-init.js";

// Gallery display order — must match the admin (admin.js galleryOrder):
// `sortOrder` (smaller = earlier) wins; photos without one sort after any that
// have it, newest-first.
function galleryOrder(a, b) {
  const ao = typeof a.sortOrder === "number" ? a.sortOrder : null;
  const bo = typeof b.sortOrder === "number" ? b.sortOrder : null;
  if (ao !== null && bo !== null) return ao - bo;
  if (ao !== null) return -1;
  if (bo !== null) return 1;
  return (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0);
}

const track = document.getElementById("gallery-track");
const prevBtn = document.getElementById("gallery-prev");
const nextBtn = document.getElementById("gallery-next");
const lightbox = document.getElementById("gallery-lightbox");
const lightboxImg = document.getElementById("gallery-lightbox-img");
const lightboxClose = document.getElementById("gallery-lightbox-close");
const rotatorWrap = document.getElementById("order-photo-rotator");
const rotatorImg = document.getElementById("order-rotator-img");
const viewAllLink = document.getElementById("gallery-view-all");
const allModal = document.getElementById("gallery-all-modal");
const allGrid = document.getElementById("gallery-all-grid");
const allClose = document.getElementById("gallery-all-close");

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

// ---------- View All modal ----------
function openAllModal() {
  if (allModal) allModal.hidden = false;
  document.body.style.overflow = "hidden";
}
function closeAllModal() {
  if (allModal) allModal.hidden = true;
  // Leave the scroll lock on if the lightbox is still open over the modal.
  if (!lightbox || lightbox.hidden) document.body.style.overflow = "";
}
function renderAllGrid(photos) {
  if (!allGrid) return;
  allGrid.innerHTML = "";
  photos.forEach((photo) => {
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "gallery-all-tile";
    tile.innerHTML = `<img src="${photo.imageUrl}" alt="${photo.alt || "Liv's Bake Shop"}" loading="lazy">`;
    tile.addEventListener("click", () => openLightbox(photo.imageUrl, photo.alt));
    allGrid.appendChild(tile);
  });
}
viewAllLink?.addEventListener("click", (e) => {
  e.preventDefault();
  openAllModal();
});
allClose?.addEventListener("click", closeAllModal);
allModal?.addEventListener("click", (e) => {
  if (e.target === allModal) closeAllModal();
});
document.addEventListener("keydown", (e) => {
  // Only close the modal if the lightbox isn't the thing on top.
  if (e.key === "Escape" && allModal && !allModal.hidden && (!lightbox || lightbox.hidden)) {
    closeAllModal();
  }
});

// Click delegation so cloned items (added below for the infinite-loop
// illusion) open the lightbox too, without needing their own listeners.
track?.addEventListener("click", (e) => {
  const item = e.target.closest(".gallery-item");
  if (item) openLightbox(item.dataset.src, item.dataset.alt);
});

let realCount = 0; // number of real (non-clone) photos
let currentIndex = 0; // index into the tripled [clones|real|clones] track
let isAnimating = false;

function itemStep() {
  if (!track.firstElementChild) return 0;
  const gap = parseFloat(getComputedStyle(track).gap) || 0;
  return track.firstElementChild.getBoundingClientRect().width + gap;
}

function setPosition(animate) {
  track.style.transition = animate ? "" : "none";
  track.style.transform = `translateX(${-currentIndex * itemStep()}px)`;
  if (!animate) {
    // Force layout to flush before re-enabling the transition, so the next
    // (animated) move doesn't pick up this jump as part of its animation.
    void track.offsetHeight;
    track.style.transition = "";
  }
}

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
    realCount = photos.length;
    return;
  }

  prevBtn.hidden = false;
  nextBtn.hidden = false;
  realCount = photos.length;

  // Clone the full set before and after the real items, so moving past
  // either end lands on a visually identical clone instead of visibly
  // snapping back to the start. Once a move lands on a clone, we instantly
  // (no transition) re-point the track to the equivalent real photo, ready
  // to keep moving the same direction — that's what makes it feel endless.
  const realItems = Array.from(track.children);
  const prefixFrag = document.createDocumentFragment();
  const suffixFrag = document.createDocumentFragment();
  realItems.forEach((item) => prefixFrag.appendChild(item.cloneNode(true)));
  realItems.forEach((item) => suffixFrag.appendChild(item.cloneNode(true)));
  track.insertBefore(prefixFrag, track.firstChild);
  track.appendChild(suffixFrag);

  currentIndex = realCount; // start at the first real photo
  requestAnimationFrame(() => setPosition(false));
}

// Advances by exactly one photo per click. The track is three copies of the
// photo set wide; after the animated move finishes, if we've landed in a
// clone segment, jump instantly (no transition) to the equivalent index in
// the real segment so there's always room to keep going the same direction.
function step(direction) {
  if (!track || isAnimating || realCount <= 1) return;
  isAnimating = true;
  currentIndex += direction;
  setPosition(true);

  window.setTimeout(() => {
    if (currentIndex < realCount) {
      currentIndex += realCount;
      setPosition(false);
    } else if (currentIndex >= realCount * 2) {
      currentIndex -= realCount;
      setPosition(false);
    }
    isAnimating = false;
  }, 420);
}

prevBtn?.addEventListener("click", () => step(-1));
nextBtn?.addEventListener("click", () => step(1));

window.addEventListener("resize", () => {
  if (realCount > 1) setPosition(false);
});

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
    const snap = await getDocs(collection(db, "gallery"));
    const photos = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort(galleryOrder);

    // The Gallery section loops through the full set; the rotator beside
    // "Ready to Order?" draws from the same pool (it may repeat a photo
    // that's also in the carousel, but showing every uploaded photo in the
    // gallery itself takes priority).
    renderCarousel(photos);
    renderAllGrid(photos);
    startRotator(photos);
  } catch (err) {
    console.error("Failed to load gallery", err);
    if (track) track.innerHTML = '<p class="gallery-loading">Couldn’t load the gallery right now.</p>';
    if (rotatorWrap) rotatorWrap.hidden = true;
  }
}

loadGallery();
