# CCHSJ — California Coalition for Housing & Survivor Justice

The coalition's website, rebuilt from the original Google Site as a fast static site hosted on **Cloudflare Pages**.

- No frameworks, no dependencies. Plain HTML and CSS, plus a 40-line build script.
- Every push to `main` deploys automatically once Cloudflare Pages is connected (see below).
- Every pull request gets its own preview URL.

## Project layout

```
build.mjs                  Build script: turns src/ into the finished site in dist/
src/
  layout.html              Shared <head>, header/navigation and footer for every page
  pages/                   One file per page. Its path is its URL:
    index.html               →  /
    about.html               →  /about/
    contact.html             →  /contact/
    campaigns/index.html     →  /campaigns/
    campaigns/housing-first.html  →  /campaigns/housing-first/
    …
    learn-more/statistics.html    →  /learn-more/statistics/
    404.html                 →  shown for any missing page
  assets/
    css/site.css           All styling. Colours, fonts and spacing are set at the top (":root")
    js/site.js             Mobile menu, dropdown, scroll effects (the site works without it)
    img/                   Images (WebP) and favicons
    fonts/                 Self-hosted Fraunces + Inter (SIL Open Font License)
  static/                  Copied to the site root as-is
    _headers               Cloudflare security and caching headers
    _redirects             Redirects old Google Sites URLs (e.g. /home, /about-us)
    robots.txt
```

## Editing content

1. Open the page in `src/pages/` and edit the HTML.
2. The comment at the very top of each page sets its title, search description, and the
   menu item to highlight:
   ```html
   <!-- { "title": "Housing First", "description": "…", "section": "campaigns" } -->
   ```
3. **To add a page**, create a new `.html` file in `src/pages/`. Then add a link to it in
   `src/layout.html` if it belongs in the menu.
4. **To change brand colours or fonts**, edit the variables at the top of `src/assets/css/site.css`.

Reusable building blocks in `site.css` include `page-hero`, `section`, `split`, `pillars`,
`steps`, `stats-grid`, `campaign-card`, `callout`, `pullquote`, `accordion` and `cta-band`.
Copy a block from an existing page to reuse it.

## Preview locally

Requires [Node.js](https://nodejs.org) 18 or newer.

```bash
npm run build      # builds into dist/
npm run dev        # builds and serves at http://localhost:8788
```

## Hosting on Cloudflare Pages (one-time setup)

1. **Create a free Cloudflare account** at <https://dash.cloudflare.com/sign-up>.
   You can sign up with your email, or choose **Continue with GitHub** if it is offered.
2. In the dashboard, go to **Workers & Pages → Create → Pages → Connect to Git**.
3. Click **Connect GitHub**, authorise Cloudflare, and give it access to the
   `lbarrett24/CCHSJ` repository.
4. Select the repository and use these build settings:

   | Setting                 | Value            |
   |-------------------------|------------------|
   | Production branch       | `main`           |
   | Framework preset        | None             |
   | Build command           | `npm run build`  |
   | Build output directory  | `dist`           |
   | Root directory          | *(leave blank)*  |

   Optional: under **Environment variables**, add `SITE_URL` (for example
   `https://cchsj.pages.dev`, or your own domain). The build then also generates a `sitemap.xml`.
5. Click **Save and Deploy**. The site goes live at `https://<project-name>.pages.dev`.
6. *(Optional)* To use your own domain, open the project and go to
   **Custom domains → Set up a custom domain**.

From then on, every push to `main` redeploys the site within about a minute.

### Deploying from the command line instead

```bash
npx wrangler login        # opens a browser to sign in to Cloudflare
npm run deploy            # builds and uploads dist/ to the "cchsj" Pages project
```

## Content notes

- Text on every page is carried over word for word from the original Google Site.
- The original **Statistics** page was empty. It now collects the sourced figures that appear
  across the site's campaign pages.
- The **Contact** page embeds the coalition's existing Google Form, so responses still go to
  the same place.
