import { Helmet } from "react-helmet-async";
import SEO from "../seo/pages.json";

/**
 * Title, description, canonical and social tags of a page, from
 * src/seo/pages.json (the same file feeds scripts/prerender-seo.js, which
 * writes these tags into each page's HTML at build time for search engines).
 */
export default function Seo({ page }) {
  const p = SEO.pages[page];
  if (!p) return null;
  const url = page === "404" ? null : `${SEO.site}${page === "/" ? "/" : page}`;
  return (
    <Helmet>
      <title>{p.title}</title>
      <meta name="description" content={p.description} />
      <meta name="robots" content={p.noindex ? "noindex, follow" : "index, follow, max-image-preview:large"} />
      {url && !p.noindex && <link rel="canonical" href={url} />}
      <meta property="og:title" content={p.title} />
      <meta property="og:description" content={p.description} />
      {url && <meta property="og:url" content={url} />}
      <meta name="twitter:title" content={p.title} />
      <meta name="twitter:description" content={p.description} />
    </Helmet>
  );
}
