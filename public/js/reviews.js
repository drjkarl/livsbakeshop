import { db, collection, getDocs, query, where } from "./firebase-init.js";

const section = document.getElementById("reviews");
const track = document.getElementById("reviews-track");
const prevBtn = document.getElementById("reviews-prev");
const nextBtn = document.getElementById("reviews-next");

// Small inline Facebook glyph, matching the icons used elsewhere on the site.
const FB_ICON = `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M14 13.5h2.5l1-4H14v-2c0-1.03 0-2 2-2h1.5V2.14C17.17 2.1 15.95 2 14.67 2 12 2 10 3.57 10 6.7v2.8H7v4h3V22h4z"/></svg>`;

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}

function renderReview(review) {
  const card = document.createElement("div");
  card.className = "review-card";
  const dateLine = review.date
    ? `<span class="review-date">${escapeHtml(review.date)}</span>`
    : "";
  card.innerHTML = `
    <p class="review-text">&ldquo;${escapeHtml(review.text)}&rdquo;</p>
    <div class="review-meta">
      <span class="review-author">${escapeHtml(review.author)}</span>
      ${dateLine}
      <span class="review-source" title="From Facebook">${FB_ICON}</span>
    </div>
  `;
  return card;
}

// ---------- Carousel (mirrors the Gallery section) ----------
let realCount = 0; // number of real (non-clone) review cards
let currentIndex = 0; // index into the tripled [clones|real|clones] track
let isAnimating = false;
let loadedReviews = []; // kept so we can re-render on a breakpoint change
let lastPerView = 0; // how many cards fit last time we rendered

// Three cards across on desktop, one on narrow phones — matches the Gallery
// section's responsive behavior.
function perView() {
  return window.matchMedia("(max-width: 760px)").matches ? 1 : 3;
}

function itemStep() {
  if (!track.firstElementChild) return 0;
  const gap = parseFloat(getComputedStyle(track).gap) || 0;
  return track.firstElementChild.getBoundingClientRect().width + gap;
}

function setPosition(animate) {
  track.style.transition = animate ? "" : "none";
  track.style.transform = `translateX(${-currentIndex * itemStep()}px)`;
  if (!animate) {
    // Flush layout before re-enabling the transition so the next animated
    // move doesn't pick up this instant jump.
    void track.offsetHeight;
    track.style.transition = "";
  }
}

function renderCarousel(reviews) {
  if (!track) return;
  loadedReviews = reviews;
  lastPerView = perView();

  track.innerHTML = "";
  reviews.forEach((r) => track.appendChild(renderReview(r)));
  realCount = reviews.length;

  // If every review already fits in view, there's nothing to scroll past.
  // Hide the arrows and leave the cards centered.
  if (reviews.length <= lastPerView) {
    if (prevBtn) prevBtn.hidden = true;
    if (nextBtn) nextBtn.hidden = true;
    track.classList.add("is-static");
    track.style.transform = "";
    return;
  }

  track.classList.remove("is-static");
  if (prevBtn) prevBtn.hidden = false;
  if (nextBtn) nextBtn.hidden = false;

  // Clone the full set before and after the real cards so moving past either
  // end lands on a visually identical clone instead of snapping; once a move
  // lands in a clone segment we instantly re-point to the equivalent real
  // card, which is what makes it feel endless (same trick as the gallery).
  const realItems = Array.from(track.children);
  const prefixFrag = document.createDocumentFragment();
  const suffixFrag = document.createDocumentFragment();
  realItems.forEach((item) => prefixFrag.appendChild(item.cloneNode(true)));
  realItems.forEach((item) => suffixFrag.appendChild(item.cloneNode(true)));
  track.insertBefore(prefixFrag, track.firstChild);
  track.appendChild(suffixFrag);

  currentIndex = realCount; // start at the first real card
  requestAnimationFrame(() => setPosition(false));
}

function step(direction) {
  if (!track || isAnimating || realCount <= lastPerView) return;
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
  // Crossing the mobile/desktop breakpoint changes how many cards fit, which
  // can flip the carousel between static and scrolling — re-render in that case.
  if (loadedReviews.length && perView() !== lastPerView) {
    renderCarousel(loadedReviews);
  } else if (realCount > lastPerView) {
    setPosition(false);
  }
});

async function loadReviews() {
  if (!section || !track) return;
  try {
    // Public can only read published reviews; filter in the query so the rules
    // (published == true) are satisfied.
    const snap = await getDocs(
      query(collection(db, "reviews"), where("published", "==", true))
    );
    const reviews = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));

    if (reviews.length === 0) return; // leave the section (and nav link) hidden

    renderCarousel(reviews);
    section.hidden = false;
    // Only surface the nav link once there's actually a section to jump to.
    const navLink = document.getElementById("nav-reviews-link");
    if (navLink) navLink.hidden = false;
  } catch (err) {
    // Never let a reviews hiccup affect the rest of the page.
    console.warn("Couldn't load reviews", err);
  }
}

loadReviews();
