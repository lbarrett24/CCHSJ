// CCHSJ — small progressive enhancements. The site works fully without JavaScript.
(() => {
  const root = document.documentElement;
  root.classList.add("js");

  // Header shadow once the page is scrolled.
  const header = document.querySelector("[data-header]");
  const onScroll = () => header && header.classList.toggle("is-scrolled", window.scrollY > 8);
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });

  // Mobile navigation.
  const toggle = document.querySelector("[data-nav-toggle]");
  const setNav = (open) => {
    document.body.classList.toggle("nav-open", open);
    toggle && toggle.setAttribute("aria-expanded", String(open));
  };
  toggle && toggle.addEventListener("click", () => setNav(!document.body.classList.contains("nav-open")));
  window.matchMedia("(min-width: 961px)").addEventListener("change", (e) => e.matches && setNav(false));

  // Campaigns dropdown (click / keyboard; hover is handled in CSS on desktop).
  document.querySelectorAll("[data-menu]").forEach((menu) => {
    const btn = menu.querySelector("[data-menu-toggle]");
    const set = (open) => {
      menu.classList.toggle("is-open", open);
      btn.setAttribute("aria-expanded", String(open));
    };
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      set(!menu.classList.contains("is-open"));
    });
    document.addEventListener("click", (e) => !menu.contains(e.target) && set(false));
    menu.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { set(false); btn.focus(); }
    });
    menu.addEventListener("focusout", (e) => !menu.contains(e.relatedTarget) && set(false));
  });

  document.addEventListener("keydown", (e) => e.key === "Escape" && setNav(false));

  // Gentle reveal-on-scroll.
  const items = document.querySelectorAll("[data-reveal]");
  if (!("IntersectionObserver" in window) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    items.forEach((el) => el.classList.add("is-visible"));
    return;
  }
  const io = new IntersectionObserver(
    (entries) => entries.forEach((entry) => {
      if (entry.isIntersecting) { entry.target.classList.add("is-visible"); io.unobserve(entry.target); }
    }),
    { rootMargin: "0px 0px -8% 0px", threshold: 0.08 }
  );
  items.forEach((el) => io.observe(el));
})();
